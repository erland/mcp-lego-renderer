"""Test exact installed instances, trusted aliases and bounded fallback."""
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from PIL import Image
from renderer.core import Ref, Event, Added, Library, DEFAULT_VIEW, I, ModelError, euler
from renderer.presentation import new_indices, marked_snapshot, highlighted_view, MARKER, instruction_view, presentation_events

ROT=(-1.,0.,0.,0.,1.,0.,0.,0.,-1.)
LIB=Library(Path("/dummy"),frozenset(),frozenset({4,7,15,47,80,11000}))
DEFS={4:("VALUE #B40000 EDGE #333333",""),7:("VALUE #999999 EDGE #333333",""),
      15:("VALUE #FFFFFF EDGE #333333",""),47:("VALUE #FCFCFC EDGE #FFFFFF"," ALPHA 128"),
      80:("VALUE #767676 EDGE #333333"," METAL")}
def step(old,new):
    return Event("main.ldr",(),2,tuple(Added(p.name,p.color,(Ref(p.name,p.color),))
                 for p in new),tuple(old)+tuple(new),DEFAULT_VIEW)

class PresentationTests(unittest.TestCase):
    def test_exact_multiset(self):
        old=Ref("3001.dat",7,(10.,0.,20.),I)
        rot=replace(old,matrix=ROT)
        e=step([old],[old,rot])
        self.assertEqual(new_indices(e,[old]),(1,2))
        self.assertEqual(new_indices(e,[replace(old,color=4)]),())
        self.assertEqual(new_indices(e,[]),())
        self.assertEqual(new_indices(replace(e,added=()),[old]),())
        self.assertEqual(e.cumulative,(old,old,rot))

    def test_nested_installed_geometry(self):
        old=Ref("3020.dat",7)
        a=Ref("3003.dat",4,(-100.,-24.,0.),ROT)
        b=Ref("3004.dat",15,(-100.,-48.,0.),ROT)
        child=Added("nested.ldr",4,(Ref("3003.dat",4),Ref("3004.dat",15)))
        e=Event("main.ldr",(2,),3,(child,),(old,a,b),DEFAULT_VIEW)
        self.assertEqual(new_indices(e,[old]),(1,2))
        data=marked_snapshot(e.cumulative,(1,2),LIB,DEFS,MARKER).decode()
        self.assertIn("1 7 0 0 0",data)
        self.assertIn("1 11001 -100 -24 0 -1 0 0 0 1 0 0 0 -1 3003.dat",data)
        self.assertIn("1 11002 -100 -48 0 -1 0 0 0 1 0 0 0 -1 3004.dat",data)

    def test_materials_and_invalid_style(self):
        refs=(Ref("3003.dat",47),Ref("3003.dat",47),Ref("3003.dat",80))
        data=marked_snapshot(refs,(1,2),LIB,DEFS,MARKER).decode()
        self.assertIn("CODE 11001 VALUE #FCFCFC EDGE #FF00FF ALPHA 128",data)
        self.assertIn("CODE 11002 VALUE #767676 EDGE #FF00FF METAL",data)
        self.assertIn("1 47 ",data)
        with self.assertRaises(ModelError):
            marked_snapshot(refs,(1,1),LIB,DEFS,MARKER)
        with self.assertRaises(ModelError):
            marked_snapshot(refs,(3,),LIB,DEFS,MARKER)
        with self.assertRaises(ModelError):
            marked_snapshot(refs,(1,),LIB,DEFS,"#BADBAD")
        with self.assertRaisesRegex(ModelError,"RENDER_FAILED"):
            marked_snapshot(refs,(1,),LIB,{},MARKER)

    def test_one_optional_render_and_fallback(self):
        old=Ref("3001.dat",7); e=step([old],[replace(old,pos=(0.,-24.,0.))])
        with TemporaryDirectory() as d:
            original=Path(d)/"original.png"; marked=Path(d)/"marked.png"
            Image.new("RGB",(16,16),"gray").save(original)
            Image.new("RGB",(16,16),"magenta").save(marked)
            class Backend:
                calls=0
                mode="ok"
                def render_marked(self,parts,indices,view):
                    self.calls+=1
                    assert parts==e.cumulative and indices==(1,) and view==e.view
                    if self.mode=="failed": raise ModelError("RENDER_FAILED","test")
                    if self.mode=="budget": raise ModelError("RESOURCE_LIMIT","test")
                    return marked if self.mode=="ok" else original
            b=Backend()
            self.assertEqual(highlighted_view(e,[old],b,original),(marked,"New parts: magenta edges"))
            b.mode="hidden"
            self.assertEqual(highlighted_view(e,[old],b,original),(original,"New-part marking not visible in this view"))
            b.mode="failed"
            self.assertEqual(highlighted_view(e,[old],b,original),(original,"New-part marking unavailable"))
            b.mode="budget"
            with self.assertRaisesRegex(ModelError,"RESOURCE_LIMIT"):
                highlighted_view(e,[old],b,original)
            self.assertEqual(b.calls,4)

    def test_selected_wheel_expands_only_for_marker(self):
        with TemporaryDirectory() as d:
            root=Path(d); (root/"parts").mkdir()
            shortcut=root/"parts/4624c01.dat"
            shortcut.write_text("0 Wheel\\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 4624.dat\\n1 256 0 0 0 1 0 0 0 1 0 0 0 1 3641.dat\\n".replace("\\n","\n"))
            lib=Library(root,frozenset({"4624c01.dat","4624.dat","3641.dat"}),LIB.colors|{256})
            defs=dict(DEFS);defs[256]=("VALUE #212121 EDGE #595959"," RUBBER")
            old=Ref("4624c01.dat",7,(-30,5,0),ROT)
            new=replace(old,pos=(30,5,0))
            refs=(old,new)
            data=marked_snapshot(refs,(1,),lib,defs,MARKER).decode()
            self.assertIn("1 7 -30 5 0 -1 0 0 0 1 0 0 0 -1 4624c01.dat",data)
            self.assertIn("1 11001 30 5 0 -1 0 0 0 1 0 0 0 -1 4624.dat",data)
            self.assertIn("1 11002 30 5 0 -1 0 0 0 1 0 0 0 -1 3641.dat",data)
            self.assertIn("VALUE #212121 EDGE #FF00FF RUBBER",data)
            self.assertEqual(refs,(old,new))
            shortcut.write_text("0 Unexpected shortcut")
            with self.assertRaisesRegex(ModelError,"RENDER_FAILED"):
                marked_snapshot(refs,(1,),lib,defs,MARKER)

    def test_visibility_view_is_geometric_and_nonmutating(self):
        chosen=euler(-30,45,0)
        class Bounds:
            def choose(self,parts,indices,previous):
                self.seen=(parts,indices,previous)
                return chosen
        bounds=Bounds()
        previous=(Ref("3003.dat",0,(0,0,0)),)
        new=Ref("3020.dat",0,(0,24,0))
        event=step(previous,[new])
        self.assertEqual(instruction_view(event,previous,bounds),chosen)
        self.assertEqual(bounds.seen,(event.cumulative,(1,),DEFAULT_VIEW))
        self.assertEqual(instruction_view(event,previous,bounds,chosen),chosen)
        self.assertEqual(bounds.seen[2],chosen)
        self.assertEqual(event.view,DEFAULT_VIEW)
        for explicit in (replace(event,view=euler(20,30,0)),replace(event,explicit_view=True)):
            self.assertEqual(instruction_view(explicit,previous,bounds),explicit.view)
        self.assertEqual(instruction_view(event,(),bounds),DEFAULT_VIEW)
        self.assertEqual(instruction_view(event,previous,None),DEFAULT_VIEW)

    def test_continuity_is_local_and_rotstep_authoritative(self):
        from unittest.mock import patch
        chosen=euler(-30,135,0)
        p=Ref("3003.dat",7)
        first=replace(step([], [p]),number=1)
        second=step([p],[replace(p,pos=(0,24,0))])
        third=replace(second,number=3,explicit_view=True)
        other_first=replace(first,instance=(2,))
        other_second=replace(second,instance=(2,))
        fourth=replace(step(second.cumulative,[replace(p,pos=(0,48,0))]),number=4)
        with patch("renderer.presentation.PartBounds") as factory:
            choose=factory.return_value.choose
            choose.return_value=chosen
            events=presentation_events((first,second,other_first,other_second,third,fourth),LIB)
            self.assertEqual([e.view for e in events],[DEFAULT_VIEW,chosen,DEFAULT_VIEW,chosen,DEFAULT_VIEW,chosen])
            self.assertEqual([call.args[2] for call in choose.call_args_list],[DEFAULT_VIEW,DEFAULT_VIEW,DEFAULT_VIEW])
        self.assertEqual(second.view,DEFAULT_VIEW)
