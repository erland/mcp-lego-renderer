"""REV3: exact DEV-013C builder export, offline production LDView/PDF."""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
from time import monotonic
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops
from renderer import Library, ModelError, preflight
from renderer.adapters import LDView, instructions, PDF_RENDER_SIZE
from renderer.core import DEFAULT_VIEW, snapshot
from renderer.presentation import MARKER, EDGE_THICKNESS
from pdf_layout_checks import read_pdf, panels, names, labels, verify_inventory, verify_copies, MARKER_LABELS

FIXTURE=Path(__file__).with_name("borg-100.mpd")
SOURCE_SHA="9bc1810fc47f209f05236dc14aeb92eba4ce9492158118de72fa554093f08df3"
BOM={(1,"3003.dat"):28,(4,"3003.dat"):28,(7,"3001.dat"):12,
     (7,"3003.dat"):12,(7,"3020.dat"):3,(15,"3031.dat"):16,(72,"91405.dat"):1}

def digest(p):
    return sha256(p.read_bytes()).hexdigest()

def expected_steps():
    """Independent literal DEV-013C fixture oracle; never derive from preflight."""
    # (instance ordinal, local step, cumulative, physical addition, icon groups)
    result=[(0,1,1,1,[("91405.dat",1,"colour 72")]),
            (0,2,4,3,[("3020.dat",3,"colour 7")])]
    for tower,col in enumerate((4,1,1,4),1):
        for step,(total,n) in enumerate(zip((1,5,6,10,11,15,16,18),(1,4,1,4,1,4,1,2)),1):
            icon=("3031.dat",1,"colour 15") if step%2 else ("3003.dat",n,f"colour {col}")
            result.append((tower,step,total,n,[icon]))
        result.append((0,tower+2,4+18*tower,18,[("tower.ldr",1,"subassembly")]))
    total=76
    for step in range(7,16):
        n=2 if (step-7)%3==1 else 3
        total+=n
        groups=[("3001.dat",2,"colour 7")] if n==2 else [
            ("3003.dat",2,"colour 7"),("3001.dat",1,"colour 7")]
        result.append((0,step,total,n,groups))
    assert len(result)==47 and total==100
    return result

class MeasuredLDView(LDView):
    def __init__(self,*args,**kwargs):
        super().__init__(*args,**kwargs)
        self.requests=0
        self.mark_requests=[]
    def render(self,parts,*args,**kwargs):
        self.requests+=1
        return super().render(parts,*args,**kwargs)
    def render_marked(self,parts,indices,view,*args,**kwargs):
        self.requests+=1
        marked=super().render_marked(parts,indices,view,*args,**kwargs)
        self.mark_requests.append((tuple(parts),tuple(indices),tuple(view),marked))
        return marked

def command(*args):
    return subprocess.check_output(args,text=True)

def same_pixels(a,b):
    with Image.open(a) as aa, Image.open(b) as bb:
        return aa.size==bb.size and ImageChops.difference(aa.convert("RGB"),bb.convert("RGB")).getbbox() is None

def magenta_response(original,marked):
    # Independent from renderer.presentation.marker_response: count coordinates
    # where exact magenta is new; does not prove complete visible geometry.
    with Image.open(original) as a, Image.open(marked) as b:
        assert a.size==b.size==PDF_RENDER_SIZE
        return sum(y==(255,0,255) and x!=y
                   for x,y in zip(a.convert("RGB").getdata(),b.convert("RGB").getdata()))

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    source=FIXTURE.read_bytes()
    assert len(source)==2455 and sha256(source).hexdigest()==SOURCE_SHA, "DEV-013C fixture bytes differ"
    assert MARKER=="#FF00FF" and EDGE_THICKNESS==2
    lib=Library.load("/opt/ldraw")
    model=preflight(source,lib)
    events=model.require_sequence()
    oracle=expected_steps()
    assert len(model.parts)==100 and dict(model.bom)==BOM and len(events)==47
    assert model.source_sha256==SOURCE_SHA
    paths=list(dict.fromkeys(e.instance for e in events if e.instance))
    assert len(paths)==4
    ids={p:i+1 for i,p in enumerate(paths)}
    previous={}
    for event,(i,step,total,n,groups) in zip(events,oracle):
        assert (ids.get(event.instance,0),event.number,len(event.cumulative))==(i,step,total)
        assert event.view==DEFAULT_VIEW
        before=previous.get(event.instance,())
        assert event.cumulative[:len(before)]==before
        assert len(event.cumulative)-len(before)==n
        assert sum(len(a.parts) for a in event.added)==n
        # Compare actual group identity and multiplicity to independent oracle.
        actual=Counter((a.name,"subassembly" if a.name.endswith(".ldr") else f"colour {a.color}") for a in event.added)
        assert actual==Counter({(name,kind):qty for name,qty,kind in groups})
        if i:
            col=(4,1,1,4)[i-1]
            assert all(p.color==(15 if p.name=="3031.dat" else col) for p in event.cumulative)
        previous[event.instance]=event.cumulative
    assert events[-1].cumulative==model.parts
    # Independent coverage: tower 3 reuses 2, tower 4 reuses 1.
    presented=[(e,row) for e,row in zip(events,oracle) if row[0] not in (3,4)]
    assert len(presented)==31
    assert sum(2 if row[0] in (1,2) else 1 for _,row in presented)==47

    backend=MeasuredLDView(lib,out/"renders")
    pdf=out/"instructions.pdf"
    start=monotonic()
    cold=instructions(model,backend,pdf)
    cold_seconds=monotonic()-start
    requests=backend.requests
    unique=len(backend.records)
    assert cold["pages"]==24 and cold["sha256"]==digest(pdf)
    assert unique<=backend.max_images and backend.cache_bytes<=backend.max_cache_bytes
    marks=list(backend.mark_requests)
    assert len(marks)==28, "all partial events must be attempted without budget or rendering failure"
    assert backend.requests<=1+31+sum(len(row[-1]) for _,row in presented)+len(BOM)+28

    # Independent literal pagination for the fixed borg fixture.
    info,txt,pages,counts=read_pdf(pdf,24)
    assert "100 fysiska delar | 47 steg" in pages[0] and counts[1]==1
    sheets=((0,1),(2,3),(4,5),(6,7),(8,9),(10,),
            (11,12),(13,14),(15,16),(17,18),(19,),(20,),(21,),
            (22,),(23,),(24,),(25,),(26,),(27,),(28,),(29,),(30,))
    assert len(sheets)==22 and [i for sheet in sheets for i in sheet]==list(range(31))
    panel_text=[]
    # Track image placement ordinal for every panel; each panel draws its
    # local icons then exactly one model image, even on a two-panel page.
    model_image_offsets=[]
    offset=counts[1]
    for page,indices in enumerate(sheets,2):
        actual=panels(pages[page-1])
        assert len(actual)==len(indices),(page,actual)
        assert counts[page]==sum(len(presented[i][1][-1])+1 for i in indices)
        for index,p in zip(indices,actual):
            groups=presented[index][1][-1]
            offset+=len(groups)+1
            panel_text.append((page,p))
            model_image_offsets.append(offset-1)
    verify_inventory(pages[-1],BOM,100,counts[24])

    rows=[]
    mark_index=0
    selected=[]
    for (page,text),(event,(i,step,total,n,groups)) in zip(panel_text,presented):
        title=(f"Delmodell {i}" if i else "Huvudmodell")+f" - Steg {step}"
        assert title in text and f"1/1 | {total} delar hittills" in text
        assert names(text)==[g[0] for g in groups if g[2].startswith('colour ')]
        expected_labels=[(name,qty,kind if kind!='subassembly' else f'subassembly { {3:1,4:2,5:2,6:1}[step]}') for name,qty,kind in groups]
        assert labels(text)==[(g[1],g[2]) for g in expected_labels],(page,text)
        verify_copies(text,bool(i))
        assert "Placement guide" not in text
        original=backend.cache[sha256(snapshot(event.cumulative)+repr((event.view,PDF_RENDER_SIZE)).encode()).hexdigest()]
        pixels=0
        if n==total:
            label="All shown parts are new"
            chosen=original
        else:
            parts,indices,view,marked=marks[mark_index]
            mark_index+=1
            assert (parts,indices,view)==(event.cumulative,tuple(range(total-n,total)),event.view)
            pixels=magenta_response(original,marked)
            label="New parts: magenta edges" if pixels else "New-part marking not visible in this view"
            chosen=marked if pixels else original
            # All local tower steps are expected to have a visible response.
            if i:
                assert pixels>0,(page,i,step)
        assert MARKER_LABELS[label] in text,(page,label)
        selected.append(chosen)
        rows.append({"page":page,"instance":i,"step":step,"cumulative":total,
                     "new_physical":n,"marker_pixels":pixels,"label":label,
                     "selected_sha256":digest(chosen)})
    assert mark_index==len(marks)
    assert any(r["instance"]==0 and r["marker_pixels"] for r in rows)
    # Verify the actual model image embedded on each step page. Poppler emits
    # image placements in page order, and the assembly is drawn after icons.
    with TemporaryDirectory() as tmp:
        subprocess.run(["pdfimages","-png",str(pdf),str(Path(tmp)/"image")],check=True)
        images=sorted(Path(tmp).glob("image-*.png"))
        assert len(images)==sum(counts.values())
        assert len(selected)==len(model_image_offsets)==31
        for index,chosen in zip(model_image_offsets,selected):
            assert same_pixels(images[index],chosen),("embedded model image mismatch",index)

    start=monotonic()
    warm=instructions(model,backend,out/"warm.pdf")
    warm_seconds=monotonic()-start
    assert warm==cold and (out/"warm.pdf").read_bytes()==pdf.read_bytes()
    assert len(backend.records)==unique and backend.requests==requests*2
    (out/"warm.pdf").unlink()
    assert FIXTURE.read_bytes()==source
    (out/"pdfinfo.txt").write_text(info)
    (out/"instructions.txt").write_text(txt)
    report={"status":"AUTOMATED_PASS","source_sha256":SOURCE_SHA,
            "parts":100,"events":47,"bom":[[c,n,q] for (c,n),q in sorted(BOM.items())],
            "pdf_pages":24,"compact_step_pages":9,"pdf_sha256":digest(pdf),"pdf_bytes":pdf.stat().st_size,
            "pdf_image_placements":[counts[i] for i in range(1,25)],
            "embedded_model_images_verified":31,"presented_events":31,"covered_events":47,
            "groups":{"1":[1,4],"2":[2,3]},"marker":MARKER,"edge_thickness":EDGE_THICKNESS,
            "marked_steps":sum(r["marker_pixels"]>0 for r in rows),
            "all_new_steps":sum(r["label"]=="All shown parts are new" for r in rows),
            "fallback_steps":[r for r in rows if r["label"].startswith("New-part marking")],
            "cold":{"seconds":round(cold_seconds,3),"requests":requests,"unique_renders":unique,"cache_bytes":backend.cache_bytes},
            "warm":{"seconds":round(warm_seconds,3),"requests":requests,"unique_renders":0,"identical_pdf":True},
            "steps":rows,"renders":backend.records}
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("BORG_CHANGE_002D2 "+json.dumps({k:v for k,v in report.items() if k not in ("steps","renders")},sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
