"""Layout-only smoke tests with fake raster input; never count as real renderer PASS."""
import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from PIL import Image, ImageDraw
from renderer.adapters import instructions, LDView, PDF_RENDER_SIZE
from renderer.core import Ref
from unittest.mock import patch
import subprocess
from renderer.core import Library, ModelError, preflight

ROOT=Path(__file__).resolve().parents[2]
LIB=Library(Path('/dummy'),frozenset({'3020.dat','3003.dat','3004.dat'}),frozenset({1,4,7,14}))
class FakeBackend:
    def __init__(self,path):
        self.path=path;self.calls=0;self.sizes=[]
        im=Image.new('RGB',(128,128),'white');ImageDraw.Draw(im).rectangle((25,35,100,90),fill='red');im.save(path)
    def render(self,*args,**kwargs):
        self.calls+=1
        self.sizes.append(kwargs.get('size', PDF_RENDER_SIZE))
        return self.path
class AdapterTest(unittest.TestCase):
    def test_layout_only(self):
        with TemporaryDirectory() as d:
            p=Path(d);backend=FakeBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes(),LIB)
            result=instructions(model,backend,p/'test.pdf')
            self.assertEqual(result['pages'],4)
            self.assertTrue(backend.sizes)
            self.assertEqual(set(backend.sizes), {(1000,800)})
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
            self.assertEqual(backend.calls,0)
    def test_optional_budget_does_not_discard_mandatory_pdf(self):
        class BudgetBackend(FakeBackend):
            library=Library(Path('/dummy'),frozenset(),frozenset({25,71,72}))
            def render_marked(self,*args,**kwargs):
                raise ModelError('RESOURCE_LIMIT','optional marking budget')
        with TemporaryDirectory() as d:
            p=Path(d);backend=BudgetBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes(),LIB)
            result=instructions(model,backend,p/'test.pdf')
            self.assertEqual(result['pages'],4)
            self.assertTrue((p/'test.pdf').exists())

    def test_pdf_draws_only_exceptional_marker_notes(self):
        # Exercise the actual PDF drawing paths with fake raster input.
        from reportlab.pdfgen.canvas import Canvas
        with TemporaryDirectory() as d:
            p=Path(d);backend=FakeBackend(p/'fake.png')
            model=preflight((ROOT/'pdf-poc/fixtures/instructions.mpd').read_bytes(),LIB)
            for status,expected in (
                ("New parts: magenta edges",None),
                ("New-part marking unavailable","Kantmarkering kunde inte visas"),
                ("New-part marking not visible in this view","Kantmarkering syns inte i denna vy"),
            ):
                with self.subTest(status=status):
                    with patch("renderer.adapters.highlighted_view",return_value=(backend.path,status)), \
                         patch.object(Canvas,"drawString",autospec=True,side_effect=Canvas.drawString) as draw:
                        result=instructions(model,backend,p/'notes.pdf')
                    self.assertEqual(result['pages'],4)
                    drawn=[str(call.args[3]) for call in draw.call_args_list if len(call.args)>=4]
                    self.assertNotIn("Alla visade delar är nya",drawn)
                    self.assertNotIn("Nya delar: magenta kantmarkering",drawn)
                    for warning in ("Kantmarkering kunde inte visas","Kantmarkering syns inte i denna vy"):
                        self.assertEqual(warning in drawn,warning==expected)

    def test_bad_snapshot_reports_actual_dimensions(self):
        with TemporaryDirectory() as d:
            engine=LDView(LIB,Path(d)/'renders')
            def fake_run(cmd,**kwargs):
                path=Path(next(a.split('=',1)[1] for a in cmd if a.startswith('-SaveSnapshot=')))
                Image.new('RGB',(512,510),'white').save(path)
                return subprocess.CompletedProcess(cmd,0,b'',b'')
            with patch('renderer.adapters.subprocess.run',side_effect=fake_run):
                with self.assertRaisesRegex(ModelError,'expected PNG 512x512, got PNG 512x510'):
                    engine.render((Ref('3003.dat',4),),size=(512,512))
            self.assertFalse(list(engine.output.glob('*.png')))
if __name__=='__main__': unittest.main()

