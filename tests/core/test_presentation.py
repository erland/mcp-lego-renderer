"""Placement guide: real new-part colours, geometry, bounded fallback."""
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from PIL import Image
from renderer.core import Ref, Event, Added, Library, DEFAULT_VIEW, I, ModelError, mul
from renderer.presentation import (placement_variants, placement_guide,
                                   GUIDE_LIGHT, GUIDE_DARK, GUIDE_ORANGE, OPPOSITE)

COLORS = {1,4,7,15,25,71,72}

def step(old, new, instance=()):
    return Event("main.ldr",instance,2,tuple(Added(p.name,p.color,(Ref(p.name,p.color),))
                 for p in new),tuple(old)+tuple(new),DEFAULT_VIEW)

class Backend:
    def __init__(self,path,mode="same",colors=COLORS):
        self.path=path; self.mode=mode; self.calls=[]
        self.library=Library(Path("/dummy"),frozenset(),frozenset(colors))
    def render(self,parts,view):
        self.calls.append((parts,view))
        if self.mode=="budget": raise ModelError("RESOURCE_LIMIT","test")
        if self.mode=="failed": raise ModelError("RENDER_FAILED","test")
        # Simulated response only, not a real occlusion or contrast proof.
        orange=any(p.color==GUIDE_ORANGE for p in parts)
        actual=any(p.color not in (GUIDE_LIGHT,GUIDE_DARK,GUIDE_ORANGE) for p in parts)
        visible=(actual and (self.mode=="same" or
                 (self.mode=="reverse" and view!=DEFAULT_VIEW))) or (
                 orange and (self.mode=="orange" or
                 (self.mode=="orange_reverse" and view!=DEFAULT_VIEW)))
        p=self.path/str(len(self.calls))
        Image.new("RGB",(16,16),"orange" if orange and visible else "red" if visible else "gray").save(p,format="PNG")
        return p

class PresentationTests(unittest.TestCase):
    def test_exact_multiset_and_rotation(self):
        old=Ref("3001.dat",7,(10.,0.,20.),I)
        rotated=Ref("3001.dat",7,(10.,0.,20.),OPPOSITE)
        e=step([old],[old,rotated],(2,3))
        neutral,actual,orange=placement_variants(e,[old],COLORS)
        self.assertEqual(actual,(replace(old,color=GUIDE_DARK),old,rotated))
        self.assertEqual([p.color for p in neutral],[GUIDE_DARK]*3)
        self.assertEqual([p.color for p in orange],[GUIDE_DARK,GUIDE_ORANGE,GUIDE_ORANGE])
        self.assertEqual([replace(p,color=7) for p in orange],list(e.cumulative))
        self.assertEqual(e.cumulative,(old,old,rotated))
        self.assertIsNone(placement_variants(e,[Ref("3001.dat",4)],COLORS))
        self.assertIsNone(placement_variants(step([], [old]),[],COLORS))
        self.assertIsNone(placement_variants(replace(e,added=()),[old],COLORS))
        self.assertIsNone(placement_variants(e,[old],{7,25}))

    def test_nested_installed_geometry_not_icon_origin(self):
        old=Ref("3020.dat",7)
        a=Ref("3003.dat",4,(-100.,-24.,0.),OPPOSITE)
        b=Ref("3004.dat",15,(-100.,-48.,0.),OPPOSITE)
        child=Added("nested.ldr",4,(Ref("3003.dat",4),Ref("3004.dat",15,(0.,-24.,0.))))
        e=Event("main.ldr",(2,),3,(child,),(old,a,b),DEFAULT_VIEW)
        _,actual,_=placement_variants(e,[old],COLORS)
        self.assertEqual(actual,(replace(old,color=GUIDE_DARK),a,b))

    def test_neutral_choice_and_all_original_new_colours(self):
        old=Ref("3001.dat",4)
        for colors,expected in [([1,4],GUIDE_LIGHT),([7],GUIDE_DARK),([15],GUIDE_DARK),
                                ([71],GUIDE_DARK),([72],GUIDE_LIGHT),([7,72],GUIDE_LIGHT),
                                ([71,72],GUIDE_DARK),([25],GUIDE_LIGHT)]:
            new=[Ref("3003.dat",c,(0.,-24.,float(i)*40)) for i,c in enumerate(colors)]
            neutral,actual,orange=placement_variants(step([old],new),[old],COLORS)
            self.assertEqual(actual,(replace(old,color=expected),*new))
            self.assertEqual([p.color for p in neutral],[expected]*(len(new)+1))
            self.assertEqual([p.color for p in orange],[expected]+[GUIDE_ORANGE]*len(new))
        new=Ref("3003.dat",71)
        _,actual,orange=placement_variants(step([old],[new]),[old],{71,72})
        self.assertEqual(actual,(replace(old,color=72),new))
        self.assertIsNone(orange)

    def test_view_selection_and_fallback(self):
        p=Ref("3001.dat",7); e=step([p],[replace(p,pos=(0.,-24.,0.))])
        with TemporaryDirectory() as d:
            for mode,count,label,result in [
                ("same",2,"Same view","actual"),("reverse",4,"Opposite view","actual"),
                ("orange",5,"Same view","orange"),("orange_reverse",6,"Opposite view","orange"),
                ("hidden",6,"New placement may be hidden",None),
                ("failed",1,"Placement guide unavailable",None),
            ]:
                b=Backend(Path(d),mode)
                image,camera,kind=placement_guide(e,[p],b)
                self.assertEqual(len(b.calls),count)
                self.assertEqual((camera,kind),(label,result))
                self.assertEqual(b.calls[0][1],e.view)
                if count>=4: self.assertEqual(b.calls[2][1],mul(e.view,OPPOSITE))
                self.assertEqual(image is not None,kind is not None)
                if kind=="actual":
                    self.assertFalse(any(q.color==25 for parts,_ in b.calls for q in parts))
                if kind=="orange":
                    self.assertEqual([q.color for q in b.calls[-1][0]],[GUIDE_DARK,25])
            with self.assertRaisesRegex(ModelError,"RESOURCE_LIMIT"):
                placement_guide(e,[p],Backend(Path(d),"budget"))
            b=Backend(Path(d),"hidden",COLORS-{25})
            self.assertEqual(placement_guide(e,[p],b),(None,"New placement may be hidden",None))
            self.assertEqual(len(b.calls),4)

if __name__=="__main__":
    unittest.main()
