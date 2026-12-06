"""Offline tests of the real Python controller; no import of Modal or compute."""
import importlib.util
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("modal_controller", Path(__file__).resolve().parents[1] / "modal_controller.py")
controller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)

class Streams:
    PIPE = "pipe"
    DEVNULL = "ignore"

class FakeSDK:
    def __init__(self, mode):
        self.mode = mode
        self.files = {}
        self.App = self.Image = self.Sandbox = self.filesystem = self
        self.object_id = "sb-fixture"
        self.created = 0
        self.terminated = 0

    def lookup(self, name, **opts):
        assert name == "lego-renderer" and opts == {"create_if_missing": True}
        return self

    def from_registry(self, ref, **opts):
        assert ref == "ghcr.io/example/worker@sha256:" + "a"*64
        assert opts == {"add_python": "3.11"}
        return self

    def create(self, *args, **opts):
        self.created += 1
        assert args == ("/bin/sleep", "480")
        assert opts["block_network"] and opts["cpu"] == (2, 2) and opts["memory"] == (2048, 2048)
        assert opts["timeout"] == 480 and not opts["secrets"] and not opts["volumes"]
        assert opts["include_oidc_identity_token"] is False
        if self.mode == "create":
            raise RuntimeError("private provider details")
        return self

    def exec(self, *cmd, **opts):
        assert cmd[:3] == ("/usr/bin/python3", "-m", "renderer.modal_io")
        assert opts["stderr"] == Streams.DEVNULL and opts["workdir"] == "/app"
        self.stdout = io.StringIO("{}")
        return self

    def wait(self):
        return 0

    def copy_from_local(self, local, remote):
        if self.mode == "upload":
            raise PermissionError("private provider details")
        self.files[remote] = Path(local).read_bytes()

    def copy_to_local(self, remote, local):
        assert remote == controller.ROOT + "/out/result/model.png"
        Path(local).write_bytes(self.files[controller.ROOT + "/in/model.mpd"])

    def terminate(self, **opts):
        self.terminated += 1
        assert opts == {"wait": True}
        if self.mode == "cleanup":
            raise RuntimeError("private provider details")

class Tests(unittest.TestCase):
    def invoke(self, mode, tail=None):
        sdk = FakeSDK(mode)
        source = b"0 test\r\n" + bytes(range(256))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/"source.mpd").write_bytes(source)
            calls = [
                {"op":"app","name":"lego-renderer"},
                {"op":"image","image":"ghcr.io/example/worker@sha256:"+"a"*64},
                {"op":"create","name":"lego-00000000-0000-0000-0000-000000000001"},
                {"op":"exec","cmd":["python3","-m","renderer.modal_io","init"],"capture":False},
                {"op":"upload"},
                {"op":"exec","cmd":["python3","-m","renderer.modal_io","input"],"capture":True},
                {"op":"download","name":"model.png"},
            ]
            if tail is not None:
                calls = calls[:5] + [tail]
            replies = []
            with patch.dict(os.environ, {"MODAL_FUNCTION_RUNTIME":"gvisor"}):
                controller.execute(sdk,root,map(json.dumps,calls),replies.append,Streams)
            result = (root/"model.png").read_bytes() if (root/"model.png").exists() else None
        self.assertNotIn("private provider details", json.dumps(replies))
        return sdk,replies,source,result

    def test_roundtrip(self):
        sdk,replies,source,result = self.invoke("ok")
        self.assertEqual(sdk.created,1)
        self.assertEqual(sdk.terminated,1)
        self.assertEqual(result,source)
        self.assertTrue(all(r["ok"] for r in replies[:-1]))
        self.assertEqual(replies[-1],{"cleanup":True})

    def test_upload_and_ambiguous_cleanup(self):
        for mode,reason,cleanup in [("upload","permission",True),("create","sdk",False)]:
            sdk,replies,_,result=self.invoke(mode)
            self.assertIsNone(result)
            self.assertEqual(replies[-2],{"ok":False,"reason":reason})
            self.assertEqual(replies[-1],{"cleanup":cleanup})
            self.assertEqual(sdk.terminated,int(cleanup))
        _,replies,_,_=self.invoke("cleanup")
        self.assertEqual(replies[-1],{"cleanup":False})

    def test_allowlist(self):
        for req in ({"op":"download","name":"../source.mpd"},
                    {"op":"exec","cmd":["sh","-c","id"],"capture":False}):
            _,replies,_,result=self.invoke("ok",req)
            self.assertIsNone(result)
            self.assertEqual(replies[-2],{"ok":False,"reason":"invalid"})
            self.assertEqual(replies[-1],{"cleanup":True})

if __name__ == "__main__":
    unittest.main()
