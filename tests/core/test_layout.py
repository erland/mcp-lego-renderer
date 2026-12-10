"""Page planning, safe fallbacks and bounded label wrapping (no renderer)."""
import unittest
from dataclasses import replace
from reportlab.pdfbase.pdfmetrics import stringWidth
from renderer.core import Event, Ref, Added, DEFAULT_VIEW
from renderer.layout import plan_pages, compact_candidate, wrap_label

def entry(number,instance=(),total=2,qty=1,name="3003.dat",mount=None):
    ref=Ref(name,4)
    e=Event("test.ldr",instance,number,(Added(name,4,(ref,)),),(ref,)*total,DEFAULT_VIEW)
    return e,[[((name,4,(ref,),mount),qty)]]

class LayoutTests(unittest.TestCase):
    def test_pairing_order_and_boundaries(self):
        items=[entry(1),entry(2),entry(1,(3,)),entry(2,(3,)),entry(3),
               entry(4,total=19),entry(5),entry(6,mount=1),entry(7),entry(8)]
        self.assertEqual(plan_pages(items),(((0,0),(1,0)),((2,0),(3,0)),
                         ((4,0),),((5,0),),((6,0),),((7,0),),((8,0),(9,0))))
    def test_complex_and_chunked_fallback(self):
        for e,chunks in (entry(1,total=19),entry(1,qty=5),entry(1,mount=2),
                         entry(1,name="w"*120+".dat")):
            self.assertFalse(compact_candidate(e,chunks))
        e,chunks=entry(1)
        self.assertFalse(compact_candidate(e,chunks*2))
        self.assertFalse(compact_candidate(e,[chunks[0]*2]))
        self.assertEqual(plan_pages([(e,chunks*2),entry(2)]),(((0,0),),((0,1),),((1,0),)))
    def test_maximum_names_fit_full_and_inventory_rows(self):
        # Longest wide permitted names, preserve all characters at 9 pt.
        for name in ("W"*120+".dat","W"*119+" .ldr"):
            for width,max_lines in ((145,8),(177,7)):
                lines=wrap_label(name,width)
                self.assertEqual("".join(lines),name)
                self.assertLessEqual(len(lines),max_lines)
                self.assertTrue(all(stringWidth(line,"Helvetica",9)<=width for line in lines))
