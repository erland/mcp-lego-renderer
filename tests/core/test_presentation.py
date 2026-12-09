"""Placement guide: exact geometry/multiplicity, visibility fallback and budget."""
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from collections import Counter
from PIL import Image
from renderer.core import Ref, Event, Added, Library, DEFAULT_VIEW, I, ModelError, mul
from renderer.presentation import placement_variants, placement_guide, GUIDE_NEW, GUIDE_OLD, OPPOSITE

def step(old, new, instance=()):
    return Event("main.ldr",instance,2,tuple(Added(p.name,p.color,(Ref(p.name,p.color),))
                 for p in new),tuple(old)+tuple(new),DEFAULT_VIEW)

class Backend:
    def __init__(self,path,mode="same"):
        self.path=path; self.mode=mode; self.calls=[]
        self.library=Library(Path("/dummy"),frozenset(),frozenset({71,25}))
    def render(self,parts,view):
        self.calls.append((parts,view))
        if self.mode=="budget": raise ModelError("RESOURCE_LIMIT","test")
        if self.mode=="failed": raise ModelError("RENDER_FAILED","test")
        changed=any(p.color==GUIDE_NEW for p in parts)
        visible=self.mode=="same" or (self.mode=="reverse" and view!=DEFAULT_VIEW)
        p=self.path/str(len(self.calls))
        Image.new("RGB",(16,16),"orange" if changed and visible else "gray").save(p,format="PNG")
        return p

class PresentationTests(unittest.TestCase):
    def test_exact_multiset_and_rotation(self):
        old=Ref("3001.dat",7,(10.,0.,20.),I)
        rotated=Ref("3001.dat",7,(10.,0.,20.),OPPOSITE)
        e=step([old],[old,rotated],(2,3))
        neutral,highlight=placement_variants(e,[old])
        self.assertEqual([p.color for p in highlight],[GUIDE_OLD,GUIDE_NEW,GUIDE_NEW])
        self.assertEqual([p.color for p in neutral],[GUIDE_OLD]*3)
        self.assertEqual([replace(p,color=7) for p in highlight],list(e.cumulative))
        self.assertEqual(e.cumulative,(old,old,rotated))
        self.assertIsNone(placement_variants(e,[Ref("3001.dat",4)]))
        self.assertIsNone(placement_variants(step([], [old]),[]))
        self.assertIsNone(placement_variants(replace(e,added=()),[old]))

    def test_nested_installed_geometry_not_icon_origin(self):
        old=Ref("3020.dat",7)
        a=Ref("3003.dat",4,(-100.,-24.,0.),OPPOSITE)
        b=Ref("3004.dat",15,(-100.,-48.,0.),OPPOSITE)
        child=Added("nested.ldr",4,(Ref("3003.dat",4),Ref("3004.dat",15,(0.,-24.,0.))))
        e=Event("main.ldr",(2,),3,(child,),(old,a,b),DEFAULT_VIEW)
        _,hi=placement_variants(e,[old])
        self.assertEqual(hi,(replace(old,color=GUIDE_OLD),replace(a,color=GUIDE_NEW),replace(b,color=GUIDE_NEW)))

    def test_view_selection_and_fallback(self):
        p=Ref("3001.dat",7); e=step([p],[replace(p,pos=(0.,-24.,0.))])
        with TemporaryDirectory() as d:
            for mode,count,label in [("same",2,"Same view"),("reverse",4,"Opposite view"),
                                      ("hidden",4,"New placement may be hidden"),
                                      ("failed",1,"Placement guide unavailable")]:
                b=Backend(Path(d),mode)
                image,result=placement_guide(e,[p],b)
                self.assertEqual(len(b.calls),count)
                self.assertEqual(result,label)
                self.assertEqual(b.calls[0][1],e.view)
                if mode=="reverse": self.assertEqual(b.calls[2][1],mul(e.view,OPPOSITE))
                self.assertEqual(image is not None,mode in ("same","reverse"))
            with self.assertRaisesRegex(ModelError,"RESOURCE_LIMIT"):
                placement_guide(e,[p],Backend(Path(d),"budget"))
