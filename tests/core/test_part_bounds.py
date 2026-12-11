"""Synthetic geometry and independent direction/occlusion cases."""
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from renderer.core import Library, Ref, euler, DEFAULT_VIEW
from renderer.part_bounds import (PartBounds, blocked, part_visibility,
    visibility_score, prefer_view, CAMERA_VIEWS)

def box_text(lo,hi):
    return "\n".join("4 16 "+" ".join(map(str,(lo[0],y,lo[2],hi[0],y,hi[2],
        hi[0],y,hi[2],lo[0],y,hi[2]))) for y in (lo[1],hi[1]))

class GeometryCamera(unittest.TestCase):
    def test_ray_and_visibility(self):
        target=((-10,-10,-10),(10,10,10))
        front=((-20,-20,-40),(20,20,-20))
        side=((30,-20,-40),(50,20,-20))
        self.assertTrue(blocked((0,0,-10),(0,0,-1),front))
        self.assertFalse(blocked((0,0,-10),(0,0,1),front))
        self.assertFalse(blocked((0,0,-10),(0,0,-1),side))
        self.assertEqual(part_visibility(target,(front,),(0,0,-1)),0.)
        self.assertEqual(part_visibility(target,(side,),(0,0,-1)),1.)
        self.assertEqual(part_visibility(target,(front,),(0,0,1)),1.)

    def test_worst_part_and_continuity(self):
        first,second,third=CAMERA_VIEWS[:3]
        # Large or easy-to-see parts cannot outweigh a hidden new part.
        self.assertEqual(prefer_view({first:(0.,.9),second:(.6,.65),third:(.5,.9)},first),second)
        self.assertEqual(prefer_view({first:(.7,.8),second:(.75,.85)},first),first)
        self.assertEqual(prefer_view({first:(.7,.8),second:(.9,.95)},first),second)
        self.assertEqual(prefer_view({first:(.8,.8),second:(.8,.8)},second),second)
        # Another new part can occlude the first, and must be included.
        boxes=(((-10,-10,-10),(10,10,10)),((-20,-20,-40),(20,20,-20)))
        self.assertEqual(visibility_score(boxes,(0,1),euler(0,0,0)),(0.,.5))

    def test_vertical_only_for_material_visibility_gain(self):
        diagonal,other=CAMERA_VIEWS[:2]
        vertical=CAMERA_VIEWS[-2]
        # Do not stay in a straight top view after its visibility advantage
        # disappears. Retain it when the worst part genuinely benefits.
        self.assertEqual(prefer_view({diagonal:(.95,.96),vertical:(1.,1.)},vertical),diagonal)
        self.assertEqual(prefer_view({diagonal:(.6,.9),vertical:(1.,1.)},diagonal),vertical)
        self.assertEqual(prefer_view({diagonal:(.91,.92),other:(.85,.85),vertical:(1.,1.)},other),diagonal)
        self.assertEqual(prefer_view({diagonal:(.95,.96),other:(.98,.99),vertical:(1.,1.)},diagonal),diagonal)

    def test_bounds_and_selection(self):
        with TemporaryDirectory() as d:
            root=Path(d); (root/"parts").mkdir(); (root/"p").mkdir()
            (root/"p/body.dat").write_text(box_text((-40,-4,-40),(40,24,40)))
            (root/"parts/brick.dat").write_text("1 16 0 0 0 1 0 0 0 1 0 0 0 1 body.dat\n")
            (root/"parts/plate.dat").write_text(box_text((-10,-4,-10),(10,8,10)))
            lib=Library(root,frozenset({"brick.dat","plate.dat","missing.dat"}),frozenset({4}))
            b=PartBounds(lib)
            old=Ref("brick.dat",4)
            self.assertEqual(b.box(old),((-40,-4,-40),(40,24,40)))
            self.assertEqual(b.box(Ref("plate.dat",4,(0,24,0),euler(0,90,0))),
                             ((-10.,20.,-10.),(10.,32.,10.)))
            for pos,axis,sign in (((0,24,0),1,1),((0,-8,0),1,-1),
                                 ((0,8,50),2,1),((-50,8,0),0,-1)):
                new=Ref("plate.dat",4,pos)
                parts=(old,new)
                view=b.choose(parts,(1,))
                self.assertIn(view,CAMERA_VIEWS)
                self.assertGreater(-view[6+axis]*sign,0,pos)
                boxes=tuple(b.box(p) for p in parts)
                self.assertGreaterEqual(visibility_score(boxes,(1,),view),
                                        visibility_score(boxes,(1,),DEFAULT_VIEW))
                self.assertEqual(b.choose(parts,(1,),view),view)
            # Unknown geometry and exhausted budget do not change the default.
            self.assertEqual(b.choose((old,Ref("missing.dat",4)),(1,)),DEFAULT_VIEW)
            b.pairs=0
            self.assertEqual(b.choose((old,Ref("plate.dat",4,(0,24,0))),(1,)),DEFAULT_VIEW)

    def test_unsafe_or_cyclic_geometry_is_optional(self):
        with TemporaryDirectory() as d:
            root=Path(d); (root/"parts").mkdir(); (root/"p").mkdir()
            for name,child in (("bad.dat","../outside.dat"),("cycle.dat","cycle.dat")):
                (root/"parts"/name).write_text("1 16 0 0 0 1 0 0 0 1 0 0 0 1 "+child+"\n")
            b=PartBounds(Library(root,frozenset({"bad.dat","cycle.dat"}),frozenset({4})))
            self.assertEqual(b.choose((Ref("bad.dat",4),Ref("cycle.dat",4)),(1,)),DEFAULT_VIEW)
            self.assertEqual(b.choose((Ref("cycle.dat",4),Ref("cycle.dat",4)),(1,)),DEFAULT_VIEW)
