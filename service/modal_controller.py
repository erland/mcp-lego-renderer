"""Trusted per-job Modal control process, using the Blender Workspace transfer pattern.

The only local input/output directory is private to the dispatcher claim.
Model and artifacts never enter the control JSON or shell arguments.
"""
import json
import os
from pathlib import Path
import re
import signal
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

def execute(sdk, folder, requests, emit):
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
                    if not re.fullmatch(r"ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}", ref):
                        raise ValueError()
                    # Modal's registry import needs a Python runtime, as in Blender Workspace.
                    # Worker exec explicitly uses the existing Ubuntu Python and dependencies.
                    image = sdk.Image.from_registry(ref, add_python="3.11")
                elif op == "create" and image is not None and not attempted:
                    name = request["name"]
                    if not re.fullmatch(r"lego-[a-f0-9-]{36}", name):
                        raise ValueError()
                    # In 1.4.1 function_runtime comes from MODAL_FUNCTION_RUNTIME,
                    # not a public Sandbox.create(runtime=...) argument.
                    if os.environ.get("MODAL_FUNCTION_RUNTIME") != "gvisor":
                        raise ValueError()
                    attempted = True
                    sandbox = sdk.Sandbox.create(
                        "/bin/sleep", "480", app=app, image=image, name=name,
                        cpu=(2, 2), memory=(2048, 2048), timeout=480,
                        workdir="/app", block_network=True, secrets=[], volumes={},
                        include_oidc_identity_token=False)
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
                    from modal.stream_type import StreamType
                    proc = sandbox.exec("/usr/bin/python3", *cmd[1:],
                                        stdout=StreamType.PIPE if capture else StreamType.DEVNULL,
                                        stderr=StreamType.DEVNULL, timeout=370, workdir="/app")
                    output = proc.stdout.read() if capture else ""
                    if len(output) > 16384:
                        raise ValueError()
                    value = {"code": proc.wait(), "text": output}
                elif op == "upload" and sandbox is not None:
                    source = folder / "source.mpd"
                    if source.is_symlink() or not source.is_file() or not 1 <= source.stat().st_size <= 8*1024*1024:
                        raise ValueError()
                    sandbox.filesystem.copy_from_local(str(source), ROOT + "/in/model.mpd")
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
                emit({"ok": False, "reason": reason(exc)})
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
        from importlib.metadata import version
        if version("modal") != SDK_VERSION:
            raise ValueError()
        folder = Path(sys.argv[1])
        if not folder.is_absolute() or folder.is_symlink() or not folder.is_dir():
            raise ValueError()
        execute(modal, folder, sys.stdin, emit)
    except BaseException:
        emit({"ok": False, "reason": "sdk"})
        sys.exit(2)

if __name__ == "__main__":
    main()
