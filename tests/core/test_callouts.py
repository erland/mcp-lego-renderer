"""Pure planner tests: conservative eligibility and exact event ownership."""
import unittest
from dataclasses import replace
from pathlib import Path
from renderer.core import Library, preflight
from renderer.grouping import group_subassemblies
from renderer.callouts import plan_callouts,visible_indices,callout_warning_lines
from renderer.pdf_text import marker_note
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.lib.pagesizes import A4

LIB=Library(Path("/dummy"),frozenset({"3003.dat","3004.dat","3020.dat","3001.dat"}),
            frozenset({1,2,4,7,14,15,72}))
ROOT=Path(__file__).resolve().parents[2]

def plan(source):
    events=preflight(source,LIB).events
    shown,ids,totals,mounts=group_subassemblies(events)
    planned=[]
    for e in shown:
        groups={}
        for a,g in zip(e.added,mounts[e.instance,e.number]):
            key=(a.name,a.color,a.parts,g)
            groups[key]=groups.get(key,0)+1
        groups=list(groups.items())
        planned.append((e,[groups[i:i+3] for i in range(0,len(groups),3)]))
    return planned,ids,totals

class CalloutTests(unittest.TestCase):
    def test_exact_repeated_three_steps(self):
        p,ids,totals=plan((ROOT/"tests/core/callouts.mpd").read_bytes())
        result=plan_callouts(p,ids,totals,lambda *_:True)
        self.assertEqual(result,{4:(1,2,3)})
        self.assertEqual(visible_indices(p,result),(0,4))
        self.assertEqual(plan_callouts(p,ids,totals,lambda *_:False),{})
        self.assertEqual(plan_callouts(p,ids,{**totals,1:3},lambda *_:True),{})
    def test_nested_parent_repeated(self):
        p,ids,totals=plan((ROOT/"tests/core/nested-acceptance.mpd").read_bytes())
        self.assertEqual(plan_callouts(p,ids,totals,lambda *_:True),{3:(1,2),8:(6,7)})
    def test_mixed_mounts_stay_separate(self):
        for file in ("repeated.mpd","instruction-presentation.mpd"):
            p,ids,totals=plan((ROOT/"tests/core"/file).read_bytes())
            self.assertEqual(plan_callouts(p,ids,totals,lambda *_:True),{})
    def test_large_or_reused_group_stays_separate(self):
        source=(ROOT/"tests/core/callouts.mpd").read_bytes()
        # Insert a step between the two identical installs: no single mount
        # owns the complete group.
        p,ids,totals=plan(source.replace(b"1 4 60 -24",b"0 STEP\n1 4 60 -24"))
        self.assertEqual(plan_callouts(p,ids,totals,lambda *_:True),{})
        # Four-step local sequence (and a seven-part variant) are rejected.
        p,ids,totals=plan(source.replace(b"0 ROTSTEP END",b"0 STEP\n1 15 0 -72 0 1 0 0 0 1 0 0 0 1 3004.dat\n0 ROTSTEP END"))
        self.assertEqual(plan_callouts(p,ids,totals,lambda *_:True),{})
        p,ids,totals=plan(source)
        e,chunks=p[3]
        p[3]=(replace(e,cumulative=e.cumulative+(e.cumulative[0],)*4),chunks)
        self.assertEqual(plan_callouts(p,ids,totals,lambda *_:True),{})

    def test_warning_wrap_preserves_words_and_font(self):
        for language in ("sv","en"):
            for status in ("New-part marking unavailable","New-part marking not visible in this view"):
                note=marker_note(status,language)
                for columns in (1,2,3):
                    width=(A4[0]-60)/columns-16
                    lines=callout_warning_lines(note,width)
                    self.assertLessEqual(len(lines),2)
                    self.assertEqual(" ".join(lines),note)
                    self.assertTrue(all(stringWidth(line,"Helvetica-Bold",9)<=width for line in lines))
        self.assertEqual(callout_warning_lines(None,145),())
