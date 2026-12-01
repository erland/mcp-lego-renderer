import argparse
import csv
import json
from pathlib import Path
import tempfile
import unittest
from PIL import Image, ImageDraw
from renderer.core import Library, ModelError
from renderer.cli import execute, digest, MAX_OUTPUT

ROOT=Path(__file__).resolve().parents[2]
LIB=Library(Path("/dummy"),frozenset({"3020.dat","3003.dat","3004.dat"}),frozenset({1,4,7,14}))
class Fake:
    def __init__(self,lib,path):
        self.path=path;path.mkdir();self.records=[]
    def render(self,*args,**kw):
        p=self.path/"fake.png"
        if not p.exists():
            im=Image.new("RGB",(1000,800),"white");ImageDraw.Draw(im).rectangle((200,200,800,600),fill="red");im.save(p)
            self.records.append({})
        return p
class CLI(unittest.TestCase):
    def setUp(self):
        self.t=tempfile.TemporaryDirectory();self.addCleanup(self.t.cleanup)
        self.root=Path(self.t.name)
        self.source=ROOT/"pdf-poc/fixtures/instructions.mpd"
    def args(self,cmd,**kw):
        d=dict(command=cmd,input=self.source,output=self.root/"result",width=512,height=512,view="iso",step=None,max_output_bytes=MAX_OUTPUT)
        d.update(kw);return argparse.Namespace(**d)
    def run_job(self,cmd,**kw):
        return execute(self.args(cmd,**kw),LIB,Fake,{"test":True})
    def test_render_exact_and_hash(self):
        result=self.run_job("render")
        p=self.root/"result/model.png"
        with Image.open(p) as im:self.assertEqual(im.size,(512,512))
        self.assertEqual(result["artifacts"][0]["sha256"],digest(p))
        self.assertEqual(result["source_sha256"],digest(self.source))
        self.assertEqual(result["render_count"],1)
    def test_bom(self):
        result=self.run_job("bom")
        self.assertEqual(result["render_count"],0)
        with (self.root/"result/bom.csv").open() as f:
            self.assertEqual(list(csv.reader(f)),[["part","color","quantity"],["3020.dat","1","1"],["3003.dat","4","1"],["3004.dat","14","2"]])
    def test_quota_atomic(self):
        with self.assertRaisesRegex(ModelError,"RESOURCE_LIMIT"):self.run_job("render",max_output_bytes=1)
        self.assertFalse((self.root/"result").exists())
        self.assertEqual(list(self.root.iterdir()),[])
    def test_existing_output(self):
        (self.root/"result").mkdir()
        with self.assertRaisesRegex(ModelError,"INVALID_MODEL"):self.run_job("inspect")
    def test_no_sequence(self):
        with self.assertRaisesRegex(ModelError,"BUILD_SEQUENCE_REQUIRED"):
            self.run_job("pdf",input=ROOT/"pdf-poc/fixtures/no-steps.mpd")
        self.assertFalse((self.root/"result").exists())
    def test_invalid_step(self):
        with self.assertRaisesRegex(ModelError,"INVALID_MODEL"):self.run_job("step",step=999)
    def test_step(self):
        r=self.run_job("step",step=3)
        self.assertEqual(r["artifacts"][0]["step_index"],3)
    def test_inspect_no_render(self):
        r=self.run_job("inspect")
        self.assertEqual(r["render_count"],0)
        self.assertEqual(json.loads((self.root/"result/model.json").read_text())["parts"],4)
    def test_symlink_input(self):
        p=self.root/"input.mpd";p.symlink_to(self.source)
        with self.assertRaisesRegex(ModelError,"INVALID_MODEL"):self.run_job("inspect",input=p)
    def test_invalid_size(self):
        with self.assertRaisesRegex(ModelError,"INVALID_MODEL"):self.run_job("render",width=2049)
if __name__=="__main__":unittest.main()
