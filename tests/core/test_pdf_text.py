"""PDF catalogue, palette fallback, variants and bounded item geometry."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from reportlab.pdfbase.pdfmetrics import stringWidth
from renderer.core import Library
from renderer.pdf_text import translator, colour_names, colour_label, part_identifier, item_lines, marker_note, SV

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
            self.assertEqual(colour_label(4,names),"Red")
            self.assertEqual(colour_label(72,names),"Dark Bluish Grey")
            self.assertEqual(colour_label(123,names),"Pearl Custom")
            self.assertEqual(colour_label(7,names),"Färg 7")
            self.assertEqual(colour_label(4,names,"en"),"Red")
        self.assertEqual(colour_names(None),{})
        self.assertEqual(colour_label(4,{4:"Red",5:"Red"}),"Red (4)")
        self.assertEqual(colour_label(5,{4:"Red",5:"Red"}),"Red (5)")
        self.assertEqual(translator()("Subassembly {id}",id=3),"Delmodell 3")
        self.assertEqual(translator("en")("Subassembly {id}",id=3),"Subassembly 3")
        self.assertEqual(translator("en")("Parts inventory"),"Parts inventory")
        self.assertTrue(all(v.encode("cp1252") for v in SV.values()))
        with self.assertRaises(ValueError):
            translator("xx")

    def test_marker_note_only_for_fallback(self):
        for language in ("sv","en"):
            for status in ("All shown parts are new","New parts: magenta edges"):
                self.assertIsNone(marker_note(status,language))
        self.assertEqual(marker_note("New-part marking unavailable"),"Kantmarkering kunde inte visas")
        self.assertEqual(marker_note("New-part marking not visible in this view"),"Kantmarkering syns inte i denna vy")
        self.assertEqual(marker_note("New-part marking unavailable","en"),"New-part marking unavailable")
        self.assertEqual(marker_note("New-part marking not visible in this view","en"),"New-part marking not visible in this view")

    def test_identifiers_and_mount(self):
        for name,expected in (("3010.dat","3010"),("3001a.dat","3001a"),
                              ("3001b.dat","3001b"),("u1234p01.dat","u1234p01"),
                              ("tower.ldr","tower.ldr")):
            self.assertEqual(part_identifier(name),expected)
        self.assertEqual(item_lines("3010.dat",4,2,None,{4:"Red"},"sv",145),
                         ["2x 3010 Red"])
        self.assertEqual(item_lines("tower.ldr",4,2,1,{4:"Red"},"sv",145),
                         ["2x Delmodell 1"])
        self.assertEqual(item_lines("3010.dat",4,2,None,{4:"Red"},"en",145),
                         ["2x 3010 Red"])
        self.assertEqual(item_lines("3001a.dat",7,1,None,{7:"Light_Grey"},"sv",140),
                         ["1x 3001a Light Grey"])
        self.assertEqual(item_lines("3001.dat",7,1,None,{},"sv",140),["1x 3001 Färg 7"])

    def test_maximum_label_rows_and_widths(self):
        # Widest normalized valid names, combined with long official names.
        for language in ("sv","en"):
            for width,max_rows in ((145,10),(177.638,9)):
                for palette in ({4:"m"*60},{4:"m"*200},{4:"Dark_Bluish_Grey"},{}):
                    part="m"*120
                    lines=item_lines(part+".dat",4,10000,None,palette,language,width)
                    self.assertLessEqual(len(lines),max_rows)
                    prefix="10000x "
                    extra=stringWidth(prefix,"Helvetica-Bold",9)-stringWidth(prefix,"Helvetica",9)
                    self.assertTrue(all(stringWidth(line,"Helvetica",9)+(extra if i==0 else 0)<=width for i,line in enumerate(lines)))
                    self.assertIn(part,"".join(lines))
                    self.assertTrue(lines[0].startswith(prefix))
                    if not palette or len(palette[4])==200:
                        self.assertIn("4","".join(lines))
