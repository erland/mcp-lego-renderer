"""Explicitly opt-in, billable roundtrip against the exact renderer image.
No renderer invocation, no MCP job, no persistent output.
"""
import argparse
import hashlib
from importlib.metadata import version
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import uuid

from modal_controller import SDK_VERSION, ROOT, create_sandbox, worker_exec, upload_model

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image",required=True)
    parser.add_argument("--app",default="lego-renderer")
    parser.add_argument("--confirm-cost",action="store_true")
    args = parser.parse_args()
    if not args.confirm_cost:
        parser.error("A paid Sandbox may be created; use --confirm-cost")
    if not re.fullmatch(r"ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}", args.image):
        parser.error("Exact renderer digest required")
    if not re.fullmatch(r"[a-z0-9-]{1,63}", args.app):
        parser.error("Invalid app name")
    token_id = os.environ.get("MODAL_TOKEN_ID","")
    secret = os.environ.get("MODAL_TOKEN_SECRET","")
    if not token_id.startswith("ak-") or not secret.startswith("as-"):
        parser.error("Explicit personal Modal credentials required")
    with tempfile.TemporaryDirectory(prefix="lego-modal-smoke-") as directory:
        folder = Path(directory)
        # Match production profile isolation and runtime.
        for key in list(os.environ):
            if key.startswith("MODAL_"):
                del os.environ[key]
        os.environ.update(MODAL_TOKEN_ID=token_id,MODAL_TOKEN_SECRET=secret,
                          MODAL_CONFIG_PATH=str(folder/"empty.toml"),MODAL_FUNCTION_RUNTIME="gvisor",
                          HOME=directory,XDG_CONFIG_HOME=directory)
        import modal
        from modal.stream_type import StreamType
        if version("modal") != SDK_VERSION:
            raise RuntimeError("Unexpected SDK version")
        model = b"0 FILE smoke.mpd\r\n0 Name: smoke.mpd\r\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\r\n0 NOFILE\r\n"
        source = folder/"source.mpd"
        source.write_bytes(model)
        app = modal.App.lookup(args.app,create_if_missing=True)
        image = modal.Image.from_registry(args.image,add_python="3.11")
        sandbox = None
        stage = "create"
        passed = False
        cleaned = False
        try:
            sandbox = create_sandbox(modal,app,image,"lego-"+str(uuid.uuid4()))
            stage = "init"
            assert worker_exec(sandbox,StreamType,["python3","-m","renderer.modal_io","init"],False)["code"] == 0
            stage = "upload"
            upload_model(sandbox, source, StreamType, lambda event: print(json.dumps(event), flush=True))
            stage = "verify"
            result = worker_exec(sandbox,StreamType,["python3","-m","renderer.modal_io","input"],True)
            assert result["code"] == 0
            assert json.loads(result["text"]) == {"bytes":len(model),"sha256":hashlib.sha256(model).hexdigest()}
            stage = "download"
            target = folder/"returned.mpd"
            sandbox.filesystem.copy_to_local(ROOT+"/in/model.mpd",str(target))
            assert target.read_bytes() == model
            passed = True
        except BaseException:
            pass # no raw provider errors, paths, or tokens in output
        finally:
            if sandbox is not None:
                try:
                    sandbox.terminate(wait=True)
                    cleaned = True
                except BaseException:
                    pass
        print(json.dumps({"status":"PASS" if passed and cleaned else "FAILED",
                          "stage":stage,"cleanupConfirmed":cleaned,"sdkVersion":SDK_VERSION}))
        return 0 if passed and cleaned else 1

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status":"FAILED","stage":"setup","cleanupConfirmed":False}))
        sys.exit(1)
