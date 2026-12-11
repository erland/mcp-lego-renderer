"""Actual LDView/PDF regression for CHANGE-004, no paid jobs."""
from collections import Counter
from dataclasses import replace
from hashlib import sha256
import json
from pathlib import Path
import sys
import subprocess
from tempfile import TemporaryDirectory
from PIL import Image, ImageChops
from renderer import Library, preflight
from renderer.adapters import LDView, instructions, PDF_RENDER_SIZE
from renderer.core import DEFAULT_VIEW, snapshot, Ref, euler
from renderer.presentation import MARKER, marker_response, marked_snapshot, colour_definitions, instruction_view, presentation_events
from renderer.part_bounds import PartBounds, CAMERA_VIEWS, visibility_score

class Measured(LDView):
    def __init__(self,*a,**kw):
        super().__init__(*a,**kw)
        self.marked=[]; self.requests=0
    def render(self,*a,**kw):
        self.requests+=1
        return super().render(*a,**kw)
    def render_marked(self,parts,indices,view,*a,**kw):
        self.requests+=1
        path=super().render_marked(parts,indices,view,*a,**kw)
        self.marked.append((tuple(parts),tuple(indices),view,path))
        return path

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    lib=Library.load("/opt/ldraw")
    fixture=Path(__file__).with_name("racer-presentation.ldr")
    source=fixture.read_bytes()
    model=preflight(source,lib)
    assert len(model.parts)==9 and len(model.events)==7
    assert dict(model.bom)=={(0,"4600.dat"):2,(1,"3034.dat"):1,(7,"4624c01.dat"):4,(14,"3022.dat"):1,(1,"3003.dat"):1}
    assert all(e.view==DEFAULT_VIEW for e in model.events)
    # Independent direction expectations with official geometry: several
    # large blockers and small new parts, not just the wheel-holder case.
    scenarios=[
        ("plate-below",(Ref("3001.dat",4),),Ref("3022.dat",7,(0,24,0)),1,1),
        ("brick-below",(Ref("3031.dat",4),),Ref("3003.dat",7,(0,8,0)),1,1),
        ("rotated-plate-below",(Ref("3001.dat",4),),Ref("3022.dat",7,(0,24,0),euler(0,90,0)),1,1),
        ("plate-above",(Ref("3031.dat",4),),Ref("3022.dat",7,(0,-8,0)),1,-1),
        ("rear",(Ref("3001.dat",4,(0,-48,0)),Ref("3001.dat",4,(0,-24,0)),
                 Ref("3001.dat",4)),Ref("3003.dat",7,(0,0,40)),2,1),
        ("left",(Ref("3001.dat",4,(0,-48,0)),Ref("3001.dat",4,(0,-24,0)),
                 Ref("3001.dat",4)),Ref("3003.dat",7,(-60,0,0)),0,-1),
    ]
    tested=[]
    for label,old,new,axis,sign in scenarios:
        fixture_bytes=snapshot(old)+b"0 STEP\n"+snapshot((new,))
        m=preflight(fixture_bytes,lib)
        bounds=PartBounds(lib)
        view=instruction_view(m.events[1],m.events[0].cumulative,bounds)
        assert view in CAMERA_VIEWS
        assert -view[6+axis]*sign>0,(label,view)
        boxes=tuple(bounds.box(p) for p in m.parts)
        idx=(len(old),)
        before=visibility_score(boxes,idx,DEFAULT_VIEW)
        after=visibility_score(boxes,idx,view)
        assert after>=before,(label,before,after)
        for rotstep in (b"0 ROTSTEP 30 45 0 ABS\n",b"0 ROTSTEP END\n",b"0 ROTSTEP 0 0 0 ABS\n"):
            explicit=preflight(fixture_bytes+rotstep,lib)
            e=explicit.events[1]
            assert e.explicit_view and instruction_view(e,explicit.events[0].cumulative,bounds)==e.view
        engine=Measured(lib,out/"renders"/label)
        target=out/(label+".pdf")
        assert instructions(m,engine,target)["pages"]==3
        assert len(engine.marked)==1 and engine.marked[0][2]==view
        # Cover + two cumulative images + two icon groups + two inventory
        # groups + one marked image; no per-candidate production renders.
        assert engine.requests==8,(label,engine.requests)
        marked=engine.marked[0][3]
        assert marker_response(engine.render(m.parts,view),marked)>0
        (out/(label+"-selected.png")).write_bytes(marked.read_bytes())
        # Test-only rendering of original camera for visual comparison.
        default_mark=engine.render_marked(m.parts,idx,DEFAULT_VIEW)
        (out/(label+"-default.png")).write_bytes(default_mark.read_bytes())
        tested.append({"scenario":label,"view":view,"default_score":before,"chosen_score":after})
    b=Measured(lib,out/"renders")
    pdf=out/"instructions.pdf"
    result=instructions(model,b,pdf)
    assert result["pages"]==6 and len(b.marked)==6
    selected=presentation_events(model.events,lib)
    assert [r[2] for r in b.marked]==[e.view for e in selected[1:]]
    assert selected[2].view[7]<0,("racer step 3",selected[2].view)
    # Every automatic view is oblique, including steep top/bottom views.
    # No flattening into an exactly vertical image at the cockpit step.
    assert len(CAMERA_VIEWS)==16
    assert all(e.view in CAMERA_VIEWS and 0<abs(e.view[7])<1 for e in selected)
    assert b.requests==1+7+7+5+6
    assert [r[1] for r in b.marked]==[(1,),(2,),(3,4),(5,6),(7,),(8,)]
    # For each wheel step, compare against the old inherited-rim-only method:
    # split into the same actual child geometry but mark only the rim.
    # This proves new visible marker pixels attributable to the tyre, not
    # merely a change in the parent alias or camera.
    reports=[]
    for number in (4,5):
        parts,indices,view,marked=b.marked[number-2]
        split=[]; rim_indices=[]
        for i,p in enumerate(parts):
            if i in indices:
                rim_indices.append(len(split))
                split.extend((replace(p,name="4624.dat"),replace(p,name="3641.dat",color=256)))
            else:
                split.append(p)
        rim_only=b.render_marked(tuple(split),tuple(rim_indices),view)
        pixels=marker_response(rim_only,marked)
        assert pixels>0,(number,pixels)
        original=b.render(parts,view)
        assert marker_response(original,marked)>0
        data=marked_snapshot(parts,indices,lib,colour_definitions(lib),MARKER)
        assert data.count(b" 3641.dat\n")==2 and data.count(b" 4624.dat\n")==2
        (out/f"step-{number}-rim-only.png").write_bytes(rim_only.read_bytes())
        (out/f"step-{number}-whole-wheel.png").write_bytes(marked.read_bytes())
        reports.append({"step":number,"additional_marker_pixels":pixels})
    parts,indices,view,marked=b.marked[1]
    normal=b.render_marked(parts,indices,DEFAULT_VIEW)
    underneath=marked
    assert marker_response(b.render(parts,view),underneath)>0
    assert underneath.read_bytes()!=normal.read_bytes()
    (out/"step-3-above.png").write_bytes(normal.read_bytes())
    (out/"step-3-underneath.png").write_bytes(underneath.read_bytes())
    # PDF contains the actual new images, not merely unused render outputs.
    with TemporaryDirectory() as tmp:
        subprocess.run(["pdfimages","-png",str(pdf),str(Path(tmp)/"page")],check=True)
        images=sorted(Path(tmp).glob("page-*.png"))
        def included(path):
            with Image.open(path) as a:
                for p in images:
                    with Image.open(p) as c:
                        if a.size==c.size and ImageChops.difference(a.convert("RGB"),c.convert("RGB")).getbbox() is None:
                            return True
            return False
        for p in (underneath,b.marked[2][3],b.marked[3][3]):
            assert included(p),p
    text=subprocess.check_output(["pdftotext","-layout",str(pdf),"-"],text=True)
    assert "9 fysiska delar | 7 steg" in text and "4624c01" in text
    assert fixture.read_bytes()==source and len(model.parts)==9
    assert all(e.view==DEFAULT_VIEW for e in model.events)
    (out/"report.json").write_text(json.dumps({"status":"AUTOMATED_PASS","parts":9,"steps":7,"pages":6,
        "source_sha256":sha256(source).hexdigest(),"pdf_sha256":sha256(pdf.read_bytes()).hexdigest(),
        "wheel_steps":reports,"geometry_camera_cases":tested,"camera_candidates":len(CAMERA_VIEWS),"camera_step":3,"view":selected[2].view,"selected_views":[e.view for e in selected],"embedded_images_verified":3},indent=2)+"\n")
    print("CHANGE-004 racer presentation PASS",reports)
if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
