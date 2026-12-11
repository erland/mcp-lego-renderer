"""Exact sequence equivalence, installation references and recursive coverage."""
import unittest
from dataclasses import replace
from pathlib import Path
from renderer.core import Library, preflight, DEFAULT_VIEW, euler, Ref
from renderer.grouping import group_subassemblies

LIB=Library(Path("/dummy"),frozenset({"3003.dat","3004.dat","3020.dat","3001.dat"}),
            frozenset({1,2,4,7,14,15}))
ROOT=Path(__file__).resolve().parents[2]

class GroupingTests(unittest.TestCase):
    def test_exact_repeated_and_inherited_colour(self):
        model=preflight((ROOT/"tests/core/instruction-presentation.mpd").read_bytes(),LIB)
        events=model.events
        shown,ids,totals,mounts=group_subassemblies(events)
        self.assertEqual(ids,{(8,):1,(9,):1,(10,):3})
        self.assertEqual(totals,{1:2,3:1})
        self.assertEqual(mounts[(),3],(1,1,3))
        self.assertEqual(shown,tuple(e for e in events if e.instance!=(9,)))
        self.assertEqual(len(events),10)
        self.assertEqual(sum(totals[ids[e.instance]] if e.instance else 1 for e in shown),10)

    def test_mismatch_view_geometry_sequence(self):
        events=preflight((ROOT/"tests/core/instruction-presentation.mpd").read_bytes(),LIB).events
        for kind in ("view","explicit","geometry","rotation","addition"):
            altered=[]
            for e in events:
                if e.instance==(9,) and e.number==1:
                    if kind=="view":
                        e=replace(e,view=euler(0,0,0))
                    elif kind=="explicit":
                        e=replace(e,explicit_view=not e.explicit_view)
                    elif kind=="geometry":
                        e=replace(e,cumulative=(replace(e.cumulative[0],pos=(1.,0.,0.)),))
                    elif kind=="rotation":
                        e=replace(e,cumulative=(replace(e.cumulative[0],matrix=euler(0,90,0)),))
                    else:
                        e=replace(e,added=(replace(e.added[0],color=7),))
                altered.append(e)
            shown,ids,totals,mounts=group_subassemblies(altered)
            self.assertNotEqual(ids[(8,)],ids[(9,)],kind)
            self.assertEqual(len(shown),10)
            self.assertEqual(mounts[(),3],(1,2,3))

    def test_nested_exact_groups_and_child_difference(self):
        data=b"""0 FILE main.ldr
1 4 0 0 0 1 0 0 0 1 0 0 0 1 tower.ldr
0 STEP
1 4 100 0 0 1 0 0 0 1 0 0 0 1 tower.ldr
0 NOFILE
0 FILE tower.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 child.ldr
0 STEP
1 15 0 -24 0 1 0 0 0 1 0 0 0 1 3004.dat
0 NOFILE
0 FILE child.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 3003.dat
0 STEP
1 16 0 -24 0 1 0 0 0 1 0 0 0 1 3003.dat
0 NOFILE
"""
        model=preflight(data,LIB)
        shown,ids,totals,mounts=group_subassemblies(model.events)
        self.assertEqual(ids,{(1,1):1,(1,):2,(2,1):1,(2,):2})
        self.assertEqual(totals,{1:2,2:2})
        self.assertEqual(mounts[(),1],(2,))
        self.assertEqual(mounts[(),2],(2,))
        self.assertEqual(mounts[(1,),1],(1,))
        self.assertEqual(mounts[(2,),1],(1,))
        self.assertEqual(sum(totals[ids[e.instance]] if e.instance else 1 for e in shown),len(model.events))
        # Equal final parent geometry is insufficient if a child view differs.
        changed=tuple(replace(e,view=euler(0,0,0)) if e.instance==(2,1) and e.number==1 else e
                      for e in model.events)
        shown,ids,totals,mounts=group_subassemblies(changed)
        self.assertNotEqual(ids[(1,1)],ids[(2,1)])
        self.assertNotEqual(ids[(1,)],ids[(2,)])
        self.assertEqual(len(shown),len(changed))
