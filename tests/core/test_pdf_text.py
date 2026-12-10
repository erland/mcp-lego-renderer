"""PDF catalogue, palette fallback, variants and bounded item geometry."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from reportlab.pdfbase.pdfmetrics import stringWidth
from renderer.core import Library
from renderer.pdf_text import translator, colour_names, colour_label, part_identifier, item_lines, SV

class PdfTextTests(unittest.TestCase):
    def test_trusted_palette_and_languages(self):
        with TemporaryDirectory() as d:
            root=Path(d)
            (root/"LDConfig.ldr").write_text(
                "0 !COLOUR Red CODE 4 VALUE #C91A09 EDGE #333333\n"
                "0 !COLOUR Dark_Bluish_Grey CODE 72 VALUE #646464 EDGE #333333\n"
                "0 !COLOUR Pearl_Custom CODE 123 VALUE #123456 EDGE #333333\n"
                "0 !COLOUR Ignored CODE 999 VALUE #000000 EDGE #333333\n")
            names=colour_names(Library(root,frozenset(),frozenset({4,72,123})))
            self.assertEqual(names,{4:"Red",72:"Dark_Bluish_Grey",123:"Pearl_Custom"})
            self.assertEqual(colour_label(4,names),"Red (4)")
            self.assertEqual(colour_label(72,names),"Dark Bluish Grey (72)")
            self.assertEqual(colour_label(123,names),"Pearl Custom (123)")
            self.assertEqual(colour_label(7,names),"Färg 7")
            self.assertEqual(colour_label(4,names,"en"),"Red (4)")
        self.assertEqual(colour_names(None),{})
        self.assertEqual(translator()("Step {number}",number=3),"Steg 3")
        self.assertEqual(translator("en")("Step {number}",number=3),"Step 3")
        self.assertEqual(translator("en")("Parts inventory"),"Parts inventory")
        self.assertTrue(all(v.encode("cp1252") for v in SV.values()))
        with self.assertRaises(ValueError):
            translator("xx")

    def test_identifiers_and_mount(self):
        for name,expected in (("3010.dat","3010"),("3001a.dat","3001a"),
                              ("3001b.dat","3001b"),("u1234p01.dat","u1234p01"),
                              ("tower.ldr","tower.ldr")):
            self.assertEqual(part_identifier(name),expected)
        self.assertEqual(item_lines("3010.dat",4,2,None,{4:"Red"},"sv",145),
                         ["2x | Red (4)","Del 3010"])
        self.assertEqual(item_lines("tower.ldr",4,2,1,{4:"Red"},"sv",145),
                         ["2x | Delmodell 1"])
        self.assertEqual(item_lines("3010.dat",4,2,None,{4:"Red"},"en",145),
                         ["2x | Red (4)","Part 3010"])

    def test_maximum_label_rows_and_widths(self):
        # Widest normalized valid names, combined with long official names.
        for language in ("sv","en"):
            for width,max_rows in ((145,10),(177.638,9)):
                for palette in ({4:"m"*60},{4:"m"*200},{4:"Dark_Bluish_Grey"},{}):
                    part="m"*120
                    lines=item_lines(part+".dat",4,10000,None,palette,language,width)
                    self.assertLessEqual(len(lines),max_rows)
                    self.assertTrue(all(stringWidth(line,"Helvetica",9)<=width for line in lines))
                    self.assertIn(part,"".join(lines))
                    self.assertIn("4","".join(lines))
