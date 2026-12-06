import hashlib
import io
import os
from pathlib import Path
import tempfile
import unittest
from renderer.modal_io import receive,read_result,info,MAX_MODEL

class ModalIO(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.path=self.root/"model.mpd"

    def test_exact_binary_input_exclusive_private(self):
        data=b"0 UTF-8 \xc3\xa5\r\n"+b"0 test\r\n"*40000
        receive(self.path,io.BytesIO(data))
        self.assertEqual(self.path.read_bytes(),data)
        self.assertEqual(self.path.stat().st_mode&0o777,0o600)
        self.assertEqual(info(self.path,MAX_MODEL),{"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()})
        with self.assertRaises(FileExistsError):
            receive(self.path,io.BytesIO(b"overwrite"))
        self.assertEqual(self.path.read_bytes(),data)

    def test_empty_oversize_and_symlink(self):
        for data in (b"",b"x"*(MAX_MODEL+1)):
            with self.assertRaises(ValueError):
                receive(self.path,io.BytesIO(data))
            self.assertFalse(self.path.exists())
        target=self.root/"target"
        target.write_bytes(b"unchanged")
        self.path.symlink_to(target)
        with self.assertRaises(OSError):
            receive(self.path,io.BytesIO(b"overwrite"))
        self.assertEqual(target.read_bytes(),b"unchanged")

    def test_binary_output_and_limits(self):
        data=bytes(range(256))*2048
        path=self.root/"model.png"
        path.write_bytes(data)
        out=io.BytesIO()
        read_result(self.root,"model.png",out)
        self.assertEqual(out.getvalue(),data)
        for name in ("../model.png","unknown.png",""):
            with self.assertRaises(ValueError):
                read_result(self.root,name,io.BytesIO())
        manifest=self.root/"manifest.json"
        manifest.write_bytes(b"x"*65537)
        with self.assertRaises(ValueError):
            read_result(self.root,"manifest.json",io.BytesIO())
        path.unlink()
        path.symlink_to(manifest)
        with self.assertRaises(OSError):
            read_result(self.root,"model.png",io.BytesIO())
        path.unlink()
        os.mkfifo(path)
        with self.assertRaises(ValueError):
            read_result(self.root,"model.png",io.BytesIO())
