"""Trusted per-job Modal control process, using the Blender Workspace transfer pattern.

The only local input/output directory is private to the dispatcher claim.
Model and artifacts never enter the control JSON or shell arguments.
"""
import json
import os
from pathlib import Path
import re
import signal
import stat
import sys

ROOT = "/tmp/lego-job"
FILES = {"manifest.json", "model.json", "model.png", "step.png", "instructions.pdf", "bom.csv"}
SDK_VERSION = "1.4.1"

class Cancelled(BaseException):
    pass

def cancelled(_signum, _frame):
    raise Cancelled()

def reason(exc):
    kind = type(exc).__name__.lower()
    if "permission" in kind or "auth" in kind:
        return "permission"
    if "notfound" in kind or isinstance(exc, FileNotFoundError):
        return "not_found"
    if "timeout" in kind:
        return "timeout"
    if "large" in kind or "quota" in kind:
        return "quota"
    if isinstance(exc, (ValueError, TypeError)):
        return "invalid"
    return "sdk"

# Only literal class names cross the diagnostics boundary. Modal can suppress
# the original exception using "from None"; its context still exists.
ERROR_TYPES = set(["FileNotFoundError","PermissionError","NotADirectoryError","IsADirectoryError","OSError","ValueError","TypeError","RuntimeError","TimeoutError","ConnectionError","NotFoundError","ServiceError","SandboxFilesystemError","SandboxFilesystemNotFoundError","SandboxFilesystemPermissionError","SandboxFilesystemNotADirectoryError","SandboxFilesystemIsADirectoryError","SandboxFilesystemFileTooLargeError","SandboxTerminatedError","SandboxTimeoutError","ExecTimeoutError","PermissionDeniedError","AuthError","InvalidError","ResourceExhaustedError","ExecutionError","InternalError","InternalFailure","ClientClosed","UnimplementedError","FilesystemExecutionError","GRPCError"])

def exception_types(exc):
    chain = []
    seen = set()
    while exc is not None and id(exc) not in seen and len(chain) < 4:
        seen.add(id(exc))
        name = type(exc).__name__
        chain.append(name if name in ERROR_TYPES else "OtherError")
        exc = exc.__cause__ or exc.__context__
    return chain

def diagnostic(emit, kind, **fields):
    emit({"diagnostic": {"kind": kind, **fields}})

def poll_diagnostic(sandbox, emit, when):
    try:
        code = sandbox.poll()
        if code is None:
            diagnostic(emit, "sandbox_poll", when=when, state="running")
        elif type(code) is int and -255 <= code <= 255:
            diagnostic(emit, "sandbox_poll", when=when, state="terminated", exitCode=code)
        else:
            raise ValueError()
    except Exception as exc:
        diagnostic(emit, "probe_error", probe=when, reason=reason(exc), exceptionTypes=exception_types(exc))

# Fixed data-free command. No directory listing, arbitrary path or raw output.
REMOTE_PROBE = r"""
import json, os, tempfile
from pathlib import Path
root = Path('/tmp/lego-job/in')
helper = Path('/__modal/.bin/modal-sandbox-fs-tools')
result = {
    'uid': os.geteuid(), 'gid': os.getegid(),
    'targetDirectory': root.is_dir(), 'targetSymlink': root.is_symlink(),
    'targetWritable': os.access(root, os.W_OK | os.X_OK),
    'targetFileExists': os.path.lexists(root / 'model.mpd'),
    'helperExists': helper.exists(), 'helperRegular': helper.is_file(),
    'helperExecutable': os.access(helper, os.X_OK),
    'writeProbe': False,
}
fd = None
path = None
try:
    if result['targetDirectory'] and not result['targetSymlink']:
        fd, path = tempfile.mkstemp(prefix='.lego-probe-', dir=root)
        result['writeProbe'] = os.write(fd, b'x') == 1
except OSError:
    pass
finally:
    if fd is not None:
        os.close(fd)
    if path is not None:
        os.unlink(path)
print(json.dumps(result, separators=(',', ':')))
"""
REMOTE_FLAGS = ("targetDirectory", "targetSymlink", "targetWritable",
                "targetFileExists", "helperExists", "helperRegular",
                "helperExecutable", "writeProbe")

def remote_diagnostic(sandbox, stream_type, emit):
    try:
        proc = sandbox.exec("/usr/bin/python3", "-c", REMOTE_PROBE,
                            stdout=stream_type.PIPE, stderr=stream_type.DEVNULL,
                            timeout=10, workdir="/app")
        output = proc.stdout.read()
        code = proc.wait()
        if code != 0:
            diagnostic(emit, "probe_exit", exitCode=code if type(code) is int and -255 <= code <= 255 else -1)
            return
        if len(output) > 2048:
            raise ValueError()
        report = json.loads(output)
        if not isinstance(report, dict):
            raise ValueError()
        fields = {}
        for key in ("uid", "gid"):
            if type(report.get(key)) is not int or not 0 <= report[key] <= 4294967295:
                raise ValueError()
            fields[key] = report[key]
        for key in REMOTE_FLAGS:
            if type(report.get(key)) is not bool:
                raise ValueError()
            fields[key] = report[key]
        diagnostic(emit, "remote_probe", **fields)
    except Exception as exc:
        diagnostic(emit, "probe_error", probe="remote", reason=reason(exc), exceptionTypes=exception_types(exc))

def upload_model(sandbox, source, stream_type, emit):
    step = "local_source"
    try:
        fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            s = os.fstat(f.fileno())
            if not stat.S_ISREG(s.st_mode) or not 1 <= s.st_size <= 8*1024*1024 or not f.read(1):
                raise ValueError()
            diagnostic(emit, "local_source", readable=True, regular=True, bytes=s.st_size,
                       uid=os.geteuid(), gid=os.getegid())
        step = "sdk_copy"
        poll_diagnostic(sandbox, emit, "before_upload")
        remote_diagnostic(sandbox, stream_type, emit)
        sandbox.filesystem.copy_from_local(str(source), ROOT + "/in/model.mpd")
    except Exception as exc:
        diagnostic(emit, "upload_error", step=step, reason=reason(exc), exceptionTypes=exception_types(exc))
        if step == "sdk_copy":
            poll_diagnostic(sandbox, emit, "after_upload_error")
        raise

def sandbox_image(sdk, ref):
    if not re.fullmatch(r"ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}", ref):
        raise ValueError()
    # Sandbox.create replaces CMD, not inherited Docker ENTRYPOINT. The
    # published renderer entrypoint interpreted /bin/sleep as a CLI command
    # and exited 2. Clear it only in the derived Modal image.
    return sdk.Image.from_registry(ref, add_python="3.11").entrypoint([])

def create_sandbox(sdk, app, image, name):
    if not re.fullmatch(r"lego-[a-f0-9-]{36}", name):
        raise ValueError()
    # In 1.4.1 function_runtime is configured by MODAL_FUNCTION_RUNTIME,
    # not a public Sandbox.create(runtime=...) argument.
    if os.environ.get("MODAL_FUNCTION_RUNTIME") != "gvisor":
        raise ValueError()
    return sdk.Sandbox.create(
        "/bin/sleep", "480", app=app, image=image, name=name,
        cpu=(2, 2), memory=(2048, 2048), timeout=480,
        workdir="/app", block_network=True, secrets=[], volumes={},
        include_oidc_identity_token=False)

def worker_exec(sandbox, stream_type, cmd, capture):
    proc = sandbox.exec("/usr/bin/python3", *cmd[1:],
                        stdout=stream_type.PIPE if capture else stream_type.DEVNULL,
                        stderr=stream_type.DEVNULL, timeout=370, workdir="/app")
    output = proc.stdout.read() if capture else ""
    if len(output) > 16384:
        raise ValueError()
    return {"code": proc.wait(), "text": output}

def execute(sdk, folder, requests, emit, stream_type):
    app = image = sandbox = None
    attempted = False
    original = signal.signal(signal.SIGTERM, cancelled)
    try:
        for line in requests:
            try:
                if len(line) > 32768:
                    raise ValueError()
                request = json.loads(line)
                op = request["op"]
                value = None
                if op == "app" and app is None:
                    name = request["name"]
                    if not re.fullmatch(r"[a-z0-9-]{1,63}", name):
                        raise ValueError()
                    app = sdk.App.lookup(name, create_if_missing=True)
                elif op == "image" and app is not None and image is None:
                    ref = request["image"]
                    image = sandbox_image(sdk, ref)
                elif op == "create" and image is not None and not attempted:
                    attempted = True
                    sandbox = create_sandbox(sdk, app, image, request["name"])
                    value = sandbox.object_id
                elif op == "exec" and sandbox is not None:
                    cmd = request["cmd"]
                    capture = request["capture"]
                    if (not isinstance(cmd, list) or cmd[:3] != ["python3", "-m", "renderer.modal_io"]
                            or len(cmd) < 4 or cmd[3] not in ("init", "input", "run", "output")
                            or any(not isinstance(s, str) or len(s) > 128 for s in cmd)
                            or (cmd[3] != "run" and len(cmd) != 4)
                            or type(capture) is not bool
                            or capture != (cmd[3] in ("input", "output"))):
                        raise ValueError()
                    value = worker_exec(sandbox, stream_type, cmd, capture)
                elif op == "upload" and sandbox is not None:
                    source = folder / "source.mpd"
                    upload_model(sandbox, source, stream_type, emit)
                elif op == "download" and sandbox is not None:
                    name = request["name"]
                    if name not in FILES or (folder / name).exists():
                        raise ValueError()
                    sandbox.filesystem.copy_to_local(ROOT + "/out/result/" + name, str(folder / name))
                else:
                    raise ValueError()
                emit({"ok": True, "value": value})
            except Exception as exc:
                # The provider message, traceback and user data never leave the process.
                emit({"ok": False, "reason": reason(exc), "exceptionTypes": exception_types(exc)})
                break
    except Cancelled:
        pass
    finally:
        # Never acknowledge ambiguous creation or unconfirmed termination.
        stopped = not attempted
        if sandbox is not None:
            try:
                sandbox.terminate(wait=True)
                stopped = True
            except BaseException:
                stopped = False
        signal.signal(signal.SIGTERM, original)
        emit({"cleanup": stopped})

def main():
    # Keep SDK output off the trusted protocol stream; Node discards stderr.
    protocol = sys.stdout
    sys.stdout = sys.stderr
    def emit(value):
        protocol.write(json.dumps(value, separators=(",", ":")) + "\n")
        protocol.flush()
    try:
        os.umask(0o077)
        import modal
        from modal.stream_type import StreamType
        from importlib.metadata import version
        if version("modal") != SDK_VERSION:
            raise ValueError()
        folder = Path(sys.argv[1])
        if not folder.is_absolute() or folder.is_symlink() or not folder.is_dir():
            raise ValueError()
        execute(modal, folder, sys.stdin, emit, StreamType)
    except BaseException:
        emit({"ok": False, "reason": "sdk"})
        sys.exit(2)

if __name__ == "__main__":
    main()
