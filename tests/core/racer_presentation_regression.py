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
from renderer.presentation import MARKER, UNDERSIDE_VIEW, marker_response, marked_snapshot, colour_definitions, instruction_view
from renderer.part_bounds import PartBounds

class Measured(LDView):
    def __init__(self,*a,**kw):
        super().__init__(*a,**kw)
        self.marked=[]
    def render_marked(self,parts,indices,view,*a,**kw):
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
    # Actual official geometry, independent literal placement expectations.
    # No wheel-holder-specific code path; include rotated plate, brick,
    # different dimensions, side, gap, mixed and explicit default ROTSTEP.
    bounds=PartBounds(lib,seconds=15)
    scenarios=[
        ("plate-below","3020.dat","3003.dat",(0,24,0),0,True),
        ("brick-below","3003.dat","3020.dat",(0,8,0),0,True),
        ("rotated-plate-below","3034.dat","3001.dat",(0,24,0),90,True),
        ("holder-below","4600.dat","3020.dat",(0,8,0),0,True),
        ("plate-above","3020.dat","3003.dat",(0,-8,0),0,False),
        ("brick-side","3003.dat","3003.dat",(40,0,0),0,False),
        ("gap","3020.dat","3003.dat",(0,40,0),0,False),
    ]
    tested=[]
    for label,added,old,pos,yaw,expected in scenarios:
        first=Ref(old,4)
        second=Ref(added,7,pos,euler(0,yaw,0))
        fixture_bytes=snapshot((first,))+b"0 STEP\n"+snapshot((second,))
        m=preflight(fixture_bytes,lib)
        view=instruction_view(m.events[1],m.events[0].cumulative,bounds)
        assert (view==UNDERSIDE_VIEW)==expected,(label,view,bounds.box(first),bounds.box(second))
        for rotstep in (b"0 ROTSTEP 30 45 0 ABS\n",b"0 ROTSTEP END\n",b"0 ROTSTEP 0 0 0 ABS\n"):
            explicit=preflight(fixture_bytes+rotstep,lib)
            e=explicit.events[1]
            assert e.explicit_view and instruction_view(e,explicit.events[0].cumulative,bounds)==e.view
        tested.append({"scenario":label,"underside":expected})
        if expected and label!="holder-below":
            engine=LDView(lib,out/"renders"/label)
            target=out/(label+".pdf")
            assert instructions(m,engine,target)["pages"]==3
            # Actual render record: ordinary and marked use the selected view.
            assert sum(r["view"]==UNDERSIDE_VIEW for r in engine.records)==2
    b=Measured(lib,out/"renders")
    pdf=out/"instructions.pdf"
    result=instructions(model,b,pdf)
    assert result["pages"]==6 and len(b.marked)==6
    assert [r[2] for r in b.marked]==[DEFAULT_VIEW,UNDERSIDE_VIEW,DEFAULT_VIEW,DEFAULT_VIEW,DEFAULT_VIEW,DEFAULT_VIEW]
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
        "wheel_steps":reports,"geometry_camera_cases":tested,"camera_step":3,"view":UNDERSIDE_VIEW,"embedded_images_verified":3},indent=2)+"\n")
    print("CHANGE-004 racer presentation PASS",reports)
if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
