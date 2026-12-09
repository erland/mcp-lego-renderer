"""CHANGE-002B-REV2: verify single-view PDF and actual edge styles.

Only synthetic fixtures; real installed production LDView and ReportLab.
Timing and byte metrics are observations, never release thresholds.
"""
from collections import Counter
from dataclasses import replace
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from time import monotonic

from renderer import Library, ModelError, preflight
from renderer.adapters import LDView, instructions, PDF_RENDER_SIZE
from renderer.core import DEFAULT_VIEW, euler, snapshot
from renderer.presentation import marker_response, MARKER, EDGE_THICKNESS
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "tests/core/instruction-presentation.mpd"

# Independently specified from the literal fixture, not derived from the PDF.
BOM = {(1,"3003.dat"):1, (1,"3020.dat"):1, (2,"3004.dat"):1,
       (4,"3003.dat"):2, (7,"3001.dat"):3, (7,"3003.dat"):1,
       (14,"3003.dat"):1, (15,"3004.dat"):3, (15,"3020.dat"):1}
EVENTS = [
    ((),1,3), ((),2,7),
    ((8,),1,1), ((8,),2,2), ((9,),1,1), ((9,),2,2),
    ((10,),1,1), ((10,),2,2), ((),3,13), ((),4,14),
]
# Each tuple: label, quantity, printed type. Parent installs a completed
# subassembly, not another physical part. Same-color repeated icons group.
PAGES = [
    ("Main model - step 1", "1/1", 3, [("3020.dat",1,"colour 1"),("3001.dat",2,"colour 7")]),
    ("Main model - step 2", "1/2", 7, [("3003.dat",1,"colour 14"),("3004.dat",1,"colour 2"),("3020.dat",1,"colour 15")]),
    ("Main model - step 2", "2/2", 7, [("3003.dat",1,"colour 7")]),
    ("Subassembly 1 - step 1", "1/1", 1, [("3003.dat",1,"colour 4")]),
    ("Subassembly 1 - step 2", "1/1", 2, [("3004.dat",1,"colour 15")]),
    ("Subassembly 2 - step 1", "1/1", 1, [("3003.dat",1,"colour 4")]),
    ("Subassembly 2 - step 2", "1/1", 2, [("3004.dat",1,"colour 15")]),
    ("Subassembly 3 - step 1", "1/1", 1, [("3003.dat",1,"colour 1")]),
    ("Subassembly 3 - step 2", "1/1", 2, [("3004.dat",1,"colour 15")]),
    ("Main model - step 3", "1/1", 13, [("stack.ldr",2,"subassembly"),("stack.ldr",1,"subassembly")]),
    ("Main model - step 4", "1/1", 14, [("3001.dat",1,"colour 7")]),
]

def digest(path):
    return sha256(path.read_bytes()).hexdigest()

class MeasuredLDView(LDView):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.requests = 0
        self.mark_requests = []

    def render(self, parts, *args, **kwargs):
        self.requests += 1
        parts = tuple(parts)
        return super().render(parts, *args, **kwargs)

    def render_marked(self,parts,indices,view,*args,**kwargs):
        self.requests += 1
        result = super().render_marked(parts,indices,view,*args,**kwargs)
        self.mark_requests.append((tuple(parts),tuple(indices),tuple(view),result))
        return result

def command(*args):
    return subprocess.check_output(args, text=True)

def validate_pdf(path):
    # Poppler observes the actual PDF, not the layout implementation.
    info = command("pdfinfo", "-f", "1", "-l", "14", str(path))
    assert re.search(r"^Pages:\s+14$", info, re.M), info
    sizes = re.findall(r"^Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts", info, re.M)
    assert len(sizes) == 14 and all(abs(float(w)-595.276)<0.1 and abs(float(h)-841.89)<0.1
                                   for w,h in sizes), sizes
    text = command("pdftotext","-layout",str(path),"-")
    pages = [p for p in text.split("\f") if p.strip()]
    assert len(pages) == 14
    counts = Counter()
    for line in command("pdfimages","-list",str(path)).splitlines():
        # Count image placements, not unique PDF objects; repeated icons can
        # share an XObject. The production renderer emits opaque RGB images.
        fields = line.split()
        if len(fields)>2 and fields[0].isdigit() and fields[2]=="image":
            counts[int(fields[0])] += 1
    assert "14 physical parts | 10 steps" in pages[0]
    assert counts[1] == 1
    def names(p):
        return re.findall(r"\b[a-z0-9][a-z0-9_.-]*\.(?:dat|ldr|mpd)\b",p)
    def labels(p):
        return [(int(q),kind) for q,kind in re.findall(r"(\d+)x\s*\|\s*(colour \d+|subassembly)",p)]
    for page,(title,chunk,cumulative,groups) in enumerate(PAGES,2):
        p = pages[page-1]
        assert title in p and f"{chunk} | {cumulative} cumulative physical parts" in p, (page,p)
        assert names(p)==[g[0] for g in groups], (page,names(p),groups)
        assert labels(p)==[(g[1],g[2]) for g in groups], (page,labels(p),groups)
        all_new=page in (2,5,7,9)
        assert counts[page]==len(groups)+1, (page,counts)
        assert ("All shown parts are new" if all_new else "New parts: magenta edges") in p, (page,p)
        assert "Placement guide" not in p and "Earlier parts are greyed" not in p
    rows = []
    for page,expected in [(13,6),(14,3)]:
        p=pages[page-1]
        assert "Parts inventory" in p and "14 physical parts" in p
        assert counts[page]==expected
        n=names(p); q=labels(p)
        assert len(n)==len(q)==expected
        rows.extend((int(kind.split()[1]),part,qty) for part,(qty,kind) in zip(n,q))
    assert rows==[(c,n,q) for (c,n),q in sorted(BOM.items())],rows
    return info,text,[counts[i] for i in range(1,15)]

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    lib=Library.load("/opt/ldraw")
    source=FIXTURE.read_bytes()
    model=preflight(source,lib)
    assert len(model.parts)==14 and dict(model.bom)==BOM
    assert [(e.instance,e.number,len(e.cumulative)) for e in model.require_sequence()]==EVENTS
    previous={}
    differences=[]
    for e in model.events:
        before=previous.get(e.instance,Counter())
        current=Counter(e.cumulative)
        assert not before-current
        added=current-before
        assert sum(added.values())==sum(len(a.parts) for a in e.added)
        differences.append(sum(added.values()))
        previous[e.instance]=current
        if e.instance:
            assert e.view==(euler(20,30,0) if e.number==1 else DEFAULT_VIEW)
    assert differences==[3,4,1,1,1,1,1,1,6,1]
    assert Counter(model.events[-1].cumulative)==Counter(model.parts)
    backend=MeasuredLDView(lib,out/"renders")
    start=monotonic()
    pdf=out/"instructions.pdf"
    cold=instructions(model,backend,pdf)
    cold_seconds=monotonic()-start
    requests=backend.requests
    unique=len(backend.records)
    assert cold["pages"]==14 and cold["sha256"]==digest(pdf)
    assert 0<unique<=backend.max_images and unique<=requests
    assert backend.cache_bytes<=backend.max_cache_bytes
    # The independent fixture appends physical placements in file order.
    partial=[(e,n) for e,n in zip(model.events,[3,4,1,1,1,1,1,1,6,1]) if n<len(e.cumulative)]
    assert len(backend.mark_requests)==len(partial)==6
    marker_pixels=[]
    for (event,n),(parts,indices,view,marked) in zip(partial,backend.mark_requests):
        assert (parts,indices,view)==(event.cumulative,tuple(range(len(parts)-n,len(parts))),event.view)
        original=backend.cache[sha256(snapshot(parts)+repr((view,PDF_RENDER_SIZE)).encode()).hexdigest()]
        pixels=marker_response(original,marked)
        assert pixels>0
        marker_pixels.append(pixels)
    # Same backend, identical inputs: observe actual cache hits and byte stability.
    start=monotonic()
    warm=instructions(model,backend,out/"warm.pdf")
    warm_seconds=monotonic()-start
    assert warm==cold and (out/"warm.pdf").read_bytes()==pdf.read_bytes()
    assert len(backend.records)==unique and backend.requests==requests*2
    info,text,placements=validate_pdf(pdf)
    (out/"pdfinfo.txt").write_text(info)
    (out/"instructions.txt").write_text(text)
    # Copy the actual cached cover render (not an illustration or fake backend).
    cover=backend.render(model.parts)
    assert len(backend.records)==unique
    shutil.copyfile(cover,out/"model.png")
    with Image.open(cover) as im:
        assert im.size==PDF_RENDER_SIZE
    for target,engine,limit in [
        ("page-limit.pdf",backend,1),
        ("image-limit.pdf",LDView(lib,out/"limited",max_images=0),400),
    ]:
        try:
            instructions(model,engine,out/target,max_pages=limit)
        except ModelError as e:
            assert e.code=="RESOURCE_LIMIT"
        else:
            raise AssertionError("budget was not enforced")
        assert not (out/target).exists()
    assert FIXTURE.read_bytes()==source
    subprocess.run(["pdftoppm","-r","85","-png",str(pdf),str(out/"page")],check=True)
    assert len(list(out.glob("page-*.png")))==14
    report={
        "status":"AUTOMATED_PASS_VISUAL_REVIEW_PENDING",
        "source_sha256":model.source_sha256,
        "parts":len(model.parts),"events":len(model.events),
        "event_identity":[{"instance":e.instance,"model":e.model,"number":e.number,
                           "view":e.view,"cumulative":len(e.cumulative),
                           "snapshot_sha256":sha256(snapshot(e.cumulative)).hexdigest()}
                          for e in model.events],
        "new_physical_per_event":differences,
        "bom":[[c,n,q] for (c,n),q in sorted(BOM.items())],
        "pdf_pages":cold["pages"],"pdf_sha256":cold["sha256"],"pdf_bytes":pdf.stat().st_size,
        "pdf_image_placements":placements,
        "single_model_view_per_page":True,
        "marked_step_pages":7,
        "marked_events":6,
        "marker_pixels":marker_pixels,
        "marker":MARKER,
        "edge_thickness":EDGE_THICKNESS,
        "baseline_a":{"pdf_pages":14,"unique_renders":17,"requests":35,"pdf_bytes":925757},
        "baseline_b_orange":{"run":48373063031,"pdf_pages":14,"unique_renders":25,
                             "requests":47,"pdf_bytes":1185402},
        "cold":{"seconds":round(cold_seconds,3),"requests":requests,
                "unique_renders":unique,"cache_hits":requests-unique,
                "cache_bytes":backend.cache_bytes},
        "warm":{"seconds":round(warm_seconds,3),"requests":requests,
                "unique_renders":0,"cache_hits":requests,"identical_pdf":True},
        "budgets":{"max_images":backend.max_images,"max_cache_bytes":backend.max_cache_bytes,
                   "max_pages":400,"page_limit_no_partial":True,"image_limit_no_partial":True},
        "renders":backend.records,
    }
    # Real style evaluation, separate from production measurements.
    event,n=partial[-1]
    style_backend=LDView(lib,out/"style-renders")
    original=style_backend.render(event.cumulative,event.view)
    indices=tuple(range(len(event.cumulative)-n,len(event.cumulative)))
    from PIL import ImageDraw
    sheet=Image.new("RGB",(1000,800),"white")
    draw=ImageDraw.Draw(sheet)
    styles=[]
    for i,(marker,thickness) in enumerate([(MARKER,0),(MARKER,2),("#FFD700",2),("#00C8E8",2)]):
        marked=style_backend.render_marked(event.cumulative,indices,event.view,marker=marker,thickness=thickness)
        pixels=marker_response(original,marked,marker)
        assert pixels>0,(marker,thickness)
        styles.append({"marker":marker,"thickness":thickness,"marker_pixels":pixels,"sha256":digest(marked)})
        shutil.copyfile(marked,out/f"style-{i}.png")
        with Image.open(marked) as im:
            im.thumbnail((500,370))
            x=(i%2)*500;y=(i//2)*400
            draw.text((x+10,y+5),f"{marker} | EdgeThickness={thickness} | {pixels} pixels",fill="black")
            sheet.paste(im,(x+(500-im.width)//2,y+25))
    sheet.save(out/"style-comparison.png")
    report["style_evaluation"]=styles
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("INSTRUCTION_PRESENTATION_REV2 "+json.dumps({k:v for k,v in report.items()
          if k not in ("renders","event_identity")},sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
