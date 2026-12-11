"""Synthetic geometry cases; actual LDraw fixtures tested separately."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from renderer.core import Library, Ref, euler
from renderer.part_bounds import PartBounds

def box_text(lo,hi):
    # Two planar rectangles include all eight extrema.
    return "\n".join("4 16 "+" ".join(map(str,(lo[0],y,lo[2],hi[0],y,lo[2],
        hi[0],y,hi[2],lo[0],y,hi[2]))) for y in (lo[1],hi[1]))

class GeometryCamera(unittest.TestCase):
    def test_bounds_and_selection(self):
        with TemporaryDirectory() as d:
            root=Path(d); (root/"parts").mkdir(); (root/"p").mkdir()
            (root/"p/body.dat").write_text(box_text((-20,-4,-20),(20,24,20)))
            (root/"parts/brick.dat").write_text("1 16 0 0 0 1 0 0 0 1 0 0 0 1 body.dat\n")
            (root/"parts/plate.dat").write_text(box_text((-30,-4,-20),(30,8,20)))
            (root/"parts/inverted.dat").write_text(box_text((-20,-24,-20),(20,4,20)))
            lib=Library(root,frozenset({"brick.dat","plate.dat","inverted.dat","missing.dat"}),frozenset({4}))
            b=PartBounds(lib)
            old=Ref("brick.dat",4)
            self.assertEqual(b.box(old),((-20,-4,-20),(20,24,20)))
            for new in (Ref("plate.dat",4,(0,24,0)),Ref("plate.dat",4,(0,24,0),euler(0,90,0)),
                        Ref("inverted.dat",4,(0,48,0))):
                self.assertTrue(b.under((new,),(old,)),new)
            below=Ref("plate.dat",4,(0,24,0))
            above=Ref("plate.dat",4,(0,-8,0))
            for new in (above,Ref("plate.dat",4,(50,0,0)),Ref("plate.dat",4,(0,80,0)),
                        Ref("missing.dat",4,(0,24,0))):
                self.assertFalse(b.under((new,),(old,)),new)
            self.assertFalse(b.under((below,above),(old,)))
            self.assertFalse(b.under((below,),(old,Ref("brick.dat",4,(0,32,0)))))
            self.assertFalse(b.under((below,),(old,Ref("missing.dat",4))))
            b.pairs=0
            self.assertFalse(b.under((below,),(old,)))

    def test_unsafe_or_cyclic_geometry_is_optional(self):
        with TemporaryDirectory() as d:
            root=Path(d); (root/"parts").mkdir(); (root/"p").mkdir()
            for name,child in (("bad.dat","../outside.dat"),("cycle.dat","cycle.dat")):
                (root/"parts"/name).write_text("1 16 0 0 0 1 0 0 0 1 0 0 0 1 "+child+"\n")
            b=PartBounds(Library(root,frozenset({"bad.dat","cycle.dat"}),frozenset({4})))
            self.assertFalse(b.under((Ref("bad.dat",4),),(Ref("cycle.dat",4),)))
            self.assertFalse(b.under((Ref("cycle.dat",4),),(Ref("cycle.dat",4),)))
