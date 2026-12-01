"""Layout-only smoke tests with fake raster input; never count as real renderer PASS."""
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from PIL import Image, ImageDraw
from renderer.adapters import instructions
from renderer.core import Library, ModelError, preflight

ROOT=Path(__file__).resolve().parents[2]
LIB=Library(Path('/dummy'),frozenset({'3020.dat','3003.dat','3004.dat'}),frozenset({1,4,7,14}))
class FakeBackend:
    def __init__(self,path):
        self.path=path;self.calls=0
        im=Image.new('RGB',(128,128),'white');ImageDraw.Draw(im).rectangle((25,35,100,90),fill='red');im.save(path)
    def render(self,*args,**kwargs):
        self.calls+=1
        return self.path
class AdapterTest(unittest.TestCase):
    def test_layout_only(self):
        with TemporaryDirectory() as d:
            p=Path(d);backend=FakeBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes(),LIB)
            result=instructions(model,backend,p/'test.pdf')
            self.assertEqual(result['pages'],7)
            self.assertTrue((p/'test.pdf').read_bytes().startswith(b'%PDF-'))
    def test_no_sequence_never_calls_backend(self):
        with TemporaryDirectory() as d:
            p=Path(d);backend=FakeBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/no-steps.mpd').read_bytes(),LIB)
            with self.assertRaisesRegex(ModelError,'BUILD_SEQUENCE_REQUIRED'): instructions(model,backend,p/'test.pdf')
            self.assertEqual(backend.calls,0);self.assertFalse((p/'test.pdf').exists())
    def test_page_limit_no_partial_output(self):
        with TemporaryDirectory() as d:
            p=Path(d);backend=FakeBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes(),LIB)
            with self.assertRaisesRegex(ModelError,'RESOURCE_LIMIT'): instructions(model,backend,p/'test.pdf',max_pages=1)
            self.assertFalse((p/'test.pdf').exists())
if __name__=='__main__': unittest.main()
