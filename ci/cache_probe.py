#!/usr/bin/env python3
"""Measure a real, isolated BuildKit dependency-stage cache, not production CI.
No remote cache, registry writes, deployment, secrets or Modal compute.
"""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import tarfile
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "worker/output/cache-experiment"
PLATFORM = "linux/amd64"
TARGET = "runtime"
# Resolve the builder image once and use its actual digest for every builder.
# This is an experiment, not approval of a mutable toolchain for releases.
BUILDKIT_TAG = "moby/buildkit:buildx-stable-1"
KEY_FILES = (
    "service/Dockerfile", "service/Dockerfile.dockerignore",
    "service/package.json", "service/package-lock.json", "service/tsconfig.json",
    "service/modal-requirements.txt", "worker/Dockerfile",
    "worker/Dockerfile.dockerignore", "worker/deps.Dockerfile",
    "worker/deps.Dockerfile.dockerignore", "deploy/build-renderer.sh",
    "deploy/build-services.sh", ".github/workflows/dev004-worker.yml",
    ".github/workflows/imp002d-cache-probe.yml", "ci/cache_probe.py",
)


def capture(*args):
    return sp.check_output(args, cwd=ROOT, text=True, timeout=180).strip()


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def key_for(context, toolchain):
    inputs = {name: digest(ROOT/name) for name in KEY_FILES}
    inputs["poc/inputs/ca-certificates.crt"] = digest(context/"poc/inputs/ca-certificates.crt")
    data = {"schema": 1, "platform": PLATFORM, "target": TARGET,
            "toolchain": toolchain, "inputs": inputs}
    raw = json.dumps(data, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest(), data


def verified_archive(path, record, key, scope):
    # Integrity check for an archive produced in this same job only.
    # A digest supplied by an untrusted cache writer is NOT authentication.
    return (record["scope"] == scope and record["key"] == key
            and record["bytes"] == path.stat().st_size
            and hmac.compare_digest(record["sha256"], digest(path)))


def timed(fn):
    start = time.monotonic()
    value = fn()
    return value, round(time.monotonic()-start, 3)


def run_log(name, *args):
    path = OUT/(name+".log")
    with path.open("w", encoding="utf-8") as log:
        proc = sp.Popen(args, cwd=ROOT, stdout=sp.PIPE, stderr=sp.STDOUT,
                        text=True, errors="replace")
        try:
            for line in proc.stdout:
                print(line, end="", flush=True)
                log.write(line)
            if proc.wait() != 0:
                raise RuntimeError(f"{name} failed: {proc.returncode}")
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    return path


def runtime_run_cached(path):
    log = path.read_text()
    steps = re.findall(r"(?m)^(#\d+) \[runtime \d+/\d+\] RUN ", log)
    if not steps:
        raise RuntimeError("Missing real runtime RUN step in BuildKit log")
    return any(re.search(r"(?m)^"+re.escape(step)+r" CACHED\s*$", log) for step in steps)


def image_evidence(tag):
    img = json.loads(capture("docker", "image", "inspect", tag))[0]
    packages = capture("docker", "run", "--rm", "--network", "none", "--read-only",
                       "--entrypoint", "dpkg-query", tag, "-W",
                       "-f=${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n")
    tls = capture("docker", "run", "--rm", "--network", "none", "--read-only",
                  "--entrypoint", "python3", tag, "-I", "-B", "-c",
                  "import ssl; assert ssl.create_default_context().cert_store_stats()['x509_ca']>0; print('PASS')")
    assert tls == "PASS"
    return {"id": img["Id"], "architecture": img["Architecture"],
            "layers": img["RootFS"]["Layers"], "bytes": img["Size"],
            "packageSha256": hashlib.sha256(packages.encode()).hexdigest(),
            "config": {k: img["Config"].get(k) for k in ("User","Env","Entrypoint","Cmd","WorkingDir")}, "tls": tls}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    scope = f"{os.environ['GITHUB_RUN_ID']}-{os.environ['GITHUB_RUN_ATTEMPT']}"
    if not re.fullmatch(r"[0-9]+-[0-9]+", scope):
        raise ValueError("Invalid run scope")
    prefix = "lego-cache-probe-"+scope
    builders, images = [], []
    results = {"status": "IN_PROGRESS", "scope": scope, "revision": capture("git","rev-parse","HEAD"),
               "note": "Isolated dependency stage only; not full image/CI or remote transfer measurement"}
    def report():
        (OUT/"report.json").write_text(json.dumps(results,indent=2,sort_keys=True)+"\n")
    report()
    try:
        # No worker/reference image or external cache needed by the runtime stage.
        _, results["builderImagePullSeconds"] = timed(lambda:run_log("builder-pull","docker","pull",BUILDKIT_TAG))
        image_digest = capture("docker","image","inspect",BUILDKIT_TAG,"--format","{{index .RepoDigests 0}}")
        if not re.fullmatch(r"(?:docker.io/)?moby/buildkit@sha256:[a-f0-9]{64}", image_digest):
            raise RuntimeError("Unresolved BuildKit image digest")
        toolchain = {"builderImage":image_digest,
                     "buildx":capture("docker","buildx","version"),
                     "docker":capture("docker","version","--format","{{.Server.Version}}"),
                     "runnerImage":os.environ.get("ImageVersion","unknown")}
        results["toolchain"] = toolchain
        with tempfile.TemporaryDirectory(prefix=prefix,dir=os.environ["RUNNER_TEMP"]) as temporary:
            tmp=Path(temporary)
            context=tmp/"context"
            shutil.copytree(ROOT/"service",context/"service")
            ca=context/"poc/inputs/ca-certificates.crt"
            ca.parent.mkdir(parents=True)
            shutil.copyfile("/etc/ssl/certs/ca-certificates.crt",ca)
            key, inputs=key_for(context,toolchain)
            results["cacheKey"]=key
            results["keyInputs"]=inputs
            cache=tmp/"export"
            archive=tmp/"cache.tar"
            restored=tmp/"restored"

            def build(label, cache_args=()):
                builder=prefix+"-"+label
                tag="lego-cache-probe:"+scope+"-"+label
                builders.append(builder)
                images.append(tag)
                def bootstrap():
                    capture("docker","buildx","create","--name",builder,
                            "--driver","docker-container","--driver-opt","image="+image_digest)
                    run_log(label+"-bootstrap","docker","buildx","inspect","--bootstrap",builder)
                _, setup=timed(bootstrap)
                def execute():
                    return run_log(label,"docker","buildx","build","--builder",builder,
                                   "--platform",PLATFORM,"--target",TARGET,
                                   "--progress=plain","--provenance=false","--sbom=false","--load",
                                   "-f",str(context/"service/Dockerfile"),"-t",tag,*cache_args,str(context))
                log,elapsed=timed(execute)
                evidence,check=timed(lambda:image_evidence(tag))
                results[label]={"bootstrapSeconds":setup,"buildSeconds":elapsed,"imageCheckSeconds":check,
                                "runtimeRunCached":runtime_run_cached(log),"image":evidence}
                report()
                return evidence

            cold=build("cold",("--cache-to","type=local,dest="+str(cache)+",mode=max"))
            assert not results["cold"]["runtimeRunCached"], "Cold builder unexpectedly cached runtime RUN"
            def save():
                with tarfile.open(archive,"w") as tar:
                    tar.add(cache,arcname="cache")
                return {"key":key,"scope":scope,"bytes":archive.stat().st_size,"sha256":digest(archive)}
            record,results["archiveSaveSeconds"]=timed(save)
            results["archive"]=record
            # Deliberately wrong key/scope and actual tampered bytes must be rejected.
            assert not verified_archive(archive,record,"0"*64,scope)
            assert not verified_archive(archive,record,key,scope+"-wrong")
            with archive.open("r+b") as stream:
                stream.seek(0)
                original=stream.read(1)
                stream.seek(0)
                stream.write(bytes([original[0]^1]))
            assert not verified_archive(archive,record,key,scope)
            with archive.open("r+b") as stream:
                stream.write(original)
            assert verified_archive(archive,record,key,scope)
            results["tamperAndScopeRejection"]="PASS"

            def restore():
                if not verified_archive(archive,record,key,scope):
                    raise RuntimeError("Cache archive rejected")
                restored.mkdir()
                with tarfile.open(archive,"r") as tar:
                    tar.extractall(restored,filter="data")
            _,results["archiveRestoreSeconds"]=timed(restore)
            warm=build("warm",("--cache-from","type=local,src="+str(restored/"cache")))
            assert results["warm"]["runtimeRunCached"], "Restored cache did not reuse runtime RUN"
            for field in ("architecture","layers","bytes","packageSha256","config","tls"):
                assert cold[field]==warm[field], ("cold/warm mismatch",field)
            assert warm["architecture"]=="amd64"
            results["coldWarmEquivalence"]="PASS"

            # Change a real runtime-stage input, without modifying tracked files.
            with ca.open("ab") as stream:
                stream.write(b"\n# disposable IMP-002D cache invalidation fixture\n")
            changed_key,_=key_for(context,toolchain)
            assert changed_key!=key
            assert not verified_archive(archive,record,changed_key,scope)
            # Even an accidental import of this same-job cache must miss the
            # altered COPY/RUN. This is diagnostic only; not a permitted import.
            invalidated=build("invalidated",("--cache-from","type=local,src="+str(restored/"cache")))
            assert not results["invalidated"]["runtimeRunCached"], "Changed CA unexpectedly reused runtime RUN"
            assert invalidated["layers"]!=cold["layers"], "Changed input did not alter filesystem layers"
            assert invalidated["packageSha256"]==cold["packageSha256"], "Unexpected dependency drift"
            results["invalidation"]="PASS"
            results["changedCacheKey"]=changed_key

            # Restore the original input and rebuild in a fresh builder with
            # no import. This is the rollback path, not cached test evidence.
            shutil.copyfile("/etc/ssl/certs/ca-certificates.crt",ca)
            assert key_for(context,toolchain)[0]==key
            rollback=build("rollback")
            assert not results["rollback"]["runtimeRunCached"]
            for field in ("architecture","packageSha256","config","tls"):
                assert rollback[field]==cold[field], ("rollback mismatch",field)
            results["rollbackCheck"]="PASS"
            results["warmIncludingLocalSaveRestoreSeconds"]=round(
                results["warm"]["buildSeconds"]+results["archiveSaveSeconds"]+
                results["archiveRestoreSeconds"],3)
            results["status"]="PASS"
    finally:
        for builder in reversed(builders):
            sp.run(["docker","buildx","rm",builder],check=False,timeout=120)
        for tag in images:
            sp.run(["docker","image","rm",tag],check=False,timeout=120)
        report()
        print("CACHE_PROBE_RESULT "+json.dumps(results,sort_keys=True),flush=True)


if __name__=="__main__":
    main()
