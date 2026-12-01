import sys
import tempfile
import unittest
from pathlib import Path
from PIL import Image
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from run import check_fixture, inspect_png

class TestPoC(unittest.TestCase):
    def test_reference_gate(self):
        with tempfile.TemporaryDirectory() as d:
            lib=Path(d); (lib/'parts').mkdir()
            for name in ['3020.dat','3003.dat','3004.dat']:
                (lib/'parts'/name).touch()
            fixtures=Path(__file__).resolve().parents[1]/'fixtures'
            check_fixture(fixtures/'model.mpd',lib)
            with self.assertRaisesRegex(ValueError,'MISSING_PART'):
                check_fixture(fixtures/'missing.mpd',lib)
    def test_blank_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'blank.png'; Image.new('RGB',(800,600),'white').save(path)
            with self.assertRaisesRegex(AssertionError,'blank'):
                inspect_png(path)
    def test_wrong_size_rejected(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/'tiny.png'; Image.new('RGB',(10,10)).save(path)
            with self.assertRaises(AssertionError): inspect_png(path)
