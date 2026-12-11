"""CHANGE-002E: bounded real LDView/PDF acceptance for nested and inventory gaps.

Independent literal fixture oracle. Controlled fallback injection reuses real
original LDView images, not fake raster input or extra renderer processes.
"""
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic
from unittest.mock import patch

from renderer import Library, ModelError, preflight
from renderer.adapters import instructions, PDF_RENDER_SIZE
from renderer.core import snapshot, DEFAULT_VIEW
from borg_instruction_regression import MeasuredLDView, magenta_response, same_pixels
from renderer.presentation import presentation_events
from pdf_layout_checks import read_pdf, panels, verify_header, verify_groups, verify_inventory, verify_marker_note, verify_callout, MARKER_LABELS

FIXTURE=Path(__file__).with_name("nested-acceptance.mpd")
COLOURS=(1,2,4,7,14,15,72)
ROOT_GROUPS=[(name,1,f"colour {col}") for col in COLOURS
             for name in ("3003.dat","3004.dat")]
BOM={(col,name):1 for col in COLOURS for name in ("3003.dat","3004.dat")}
BOM.update({(4,"3003.dat"):5,(1,"3003.dat"):3,(15,"3004.dat"):4})
# (instance path, local number, cumulative physical parts, added physical parts)
EVENTS=[((),1,14,14)]
for ordinal in (15,16):
    EVENTS.extend([((ordinal,1),1,1,1),((ordinal,1),2,2,1),
                   ((ordinal,),1,2,2),((ordinal,),2,3,1)])
EVENTS.append(((),2,20,6))
EVENTS.extend([((17,1),1,1,1),((17,1),2,2,1),
               ((17,),1,2,2),((17,),2,3,1),((),3,23,3)])
PRESENTED=(0,1,2,3,4,9,10,11,12,13,14)
# Each page lists (presented event index, chunk string, group ID, copies, groups).
SHEETS=[[(0,f"{i+1}/5",None,1,ROOT_GROUPS[i*3:(i+1)*3])] for i in range(5)]
# Child sequences now appear in their unique parent mounting page.
CALLOUTS={3:(1,2),8:(6,7)}
GLOBAL=(0,3,4,5,8,9,10)
SHEETS.extend([
    [(3,"1/1",2,2,[("child.ldr",1,"subassembly 1")])],
    [(4,"1/1",2,2,[("3004.dat",1,"colour 15")])],
    [(5,"1/1",None,1,[("tower.ldr",2,"subassembly 2")])],
    [(8,"1/1",6,1,[("child.ldr",1,"subassembly 5")])],
    [(9,"1/1",6,1,[("3004.dat",1,"colour 15")])],
    [(10,"1/1",None,1,[("tower.ldr",1,"subassembly 6")])],
])
PAGE_COUNT=14


def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def original_for(engine,event):
    return engine.cache[sha256(snapshot(event.cumulative)+repr((event.view,PDF_RENDER_SIZE)).encode()).hexdigest()]

def verify_pdf(pdf,selected,labels):
    info,txt,pages,counts=read_pdf(pdf,PAGE_COUNT)
    assert "23 fysiska delar | 7 steg" in pages[0] and counts[1]==1
    assert len(SHEETS)==11
    offsets=[]
    offset=counts[1]
    for page,sheet in enumerate(SHEETS,2):
        actual=panels(pages[page-1])
        assert len(actual)==len(sheet),(page,actual)
        for panel,(idx,chunk,group,copies,groups) in zip(actual,sheet):
            verify_header(panel,GLOBAL.index(idx)+1,chunk,group,copies)
            local=CALLOUTS.get(idx,())
            if local:
                mount_id,colour=(1,4) if idx==3 else (5,1)
                verify_callout(panel,mount_id,1,2)
                verify_groups(panel,groups+[("3003.dat",1,f"colour {colour}")]*2)
                # Each local panel draws icon then cumulative assembly. The
                # parent assembly follows, with no redundant mount icon.
                assert counts[page]==5
                for local_idx in local:
                    offset+=2
                    offsets.append((local_idx,offset-1))
                offset+=1
                offsets.append((idx,offset-1))
                for warning,caption in MARKER_LABELS.items():
                    assert panel.count(caption)==sum(labels[i]==warning for i in (*local,idx)),(page,warning,panel)
                assert "Alla visade delar är nya" not in panel and "Nya delar: magenta kantmarkering" not in panel
            else:
                verify_groups(panel,groups)
                verify_marker_note(panel,labels[idx])
                assert counts[page]==len(groups)+1
                offset+=len(groups)+1
                offsets.append((idx,offset-1))
    sorted_bom=sorted(BOM.items())
    for page,first,last in ((13,1,12),(14,13,14)):
        assert f"{first}-{last} av 14 del-/färgtyper" in pages[page-1]
        assert counts[page]==last-first+1
        verify_inventory(pages[page-1],dict(sorted_bom[first-1:last]),23,counts[page])
    with TemporaryDirectory() as tmp:
        subprocess.run(["pdfimages","-png",str(pdf),str(Path(tmp)/"image")],check=True)
        images=sorted(Path(tmp).glob("image-*.png"))
        assert len(images)==sum(counts.values())
        for idx,image_idx in offsets:
            assert same_pixels(images[image_idx],selected[idx]),(idx,image_idx)
    return info,txt,[counts[i] for i in range(1,PAGE_COUNT+1)],len(offsets)

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    lib=Library.load("/opt/ldraw")
    source=FIXTURE.read_bytes()
    model=preflight(source,lib)
    events=model.require_sequence()
    assert len(model.parts)==23 and len(events)==15 and dict(model.bom)==BOM
    assert [(e.instance,e.number,len(e.cumulative),sum(len(a.parts) for a in e.added))
            for e in events]==EVENTS
    before={}
    for e in events:
        prior=before.get(e.instance,())
        assert e.cumulative[:len(prior)]==prior and e.view==DEFAULT_VIEW
        if e.instance:
            col=1 if e.instance[0]==17 else 4
            expected=Counter({(col,"3003.dat"):e.number if len(e.instance)==2 else 2})
            if len(e.instance)==1 and e.number==2:
                expected[(15,"3004.dat")]=1
            assert Counter((p.color,p.name) for p in e.cumulative)==expected
        before[e.instance]=e.cumulative
    assert events[-1].cumulative==model.parts
    presented=[events[i] for i in PRESENTED]
    assert len(presented)==11
    # The red child and tower each represent two original instances, the
    # blue child/tower one each. Root events are never compressed.
    assert sum(2 if e.instance and e.instance[0]==15 else 1 for e in presented)==len(events)
    engine=MeasuredLDView(lib,out/"renders")
    try:
        instructions(model,engine,out/"over-budget.pdf",max_pages=PAGE_COUNT-1)
    except ModelError as exc:
        assert exc.code=="RESOURCE_LIMIT"
    else:
        raise AssertionError("page budget not enforced")
    assert engine.requests==0 and not (out/"over-budget.pdf").exists()

    pdf=out/"instructions.pdf"
    start=monotonic()
    cold=instructions(model,engine,pdf)
    cold_seconds=monotonic()-start
    requests,unique=engine.requests,len(engine.records)
    assert cold["pages"]==PAGE_COUNT and cold["sha256"]==digest(pdf)
    assert len(engine.mark_requests)==6
    assert requests<=56 and unique<=engine.max_images and engine.cache_bytes<=engine.max_cache_bytes
    presented=presentation_events(presented,lib)
    marks=iter(engine.mark_requests)
    chosen=[];labels=[];rows=[]
    for number,e in enumerate(presented,1):
        original=original_for(engine,e)
        n=sum(len(a.parts) for a in e.added)
        pixels=0
        if n==len(e.cumulative):
            label="All shown parts are new"
            selected=original
        else:
            parts,indices,view,marked=next(marks)
            assert (parts,indices,view)==(e.cumulative,tuple(range(len(e.cumulative)-n,len(e.cumulative))),e.view)
            pixels=magenta_response(original,marked)
            label="New parts: magenta edges" if pixels else "New-part marking not visible in this view"
            selected=marked if pixels else original
        chosen.append(selected);labels.append(label)
        rows.append({"display_number":number,"instance":e.instance,"local_step":e.number,
                     "new_physical":n,"cumulative":len(e.cumulative),"label":label,"marker_pixels":pixels})
    assert next(marks,None) is None and any(r["marker_pixels"] for r in rows)
    info,txt,placements,embedded=verify_pdf(pdf,chosen,labels)
    assert embedded==15
    with TemporaryDirectory() as tmp:
        warm=Path(tmp)/"warm.pdf"
        start=monotonic()
        result=instructions(model,engine,warm)
        warm_seconds=monotonic()-start
        assert result==cold and warm.read_bytes()==pdf.read_bytes()
        assert engine.requests==requests*2 and len(engine.records)==unique

        # Exercise both real PDF fallback paths with real original LDView
        # images. Inject a renderer failure and a zero-response image on
        # alternating partial events; no additional render processes.
        fallback=Path(tmp)/"fallback.pdf"
        fallback_labels=[]
        failed=0
        for e in presented:
            n=sum(len(a.parts) for a in e.added)
            if n==len(e.cumulative):
                fallback_labels.append("All shown parts are new")
            else:
                fallback_labels.append("New-part marking unavailable" if failed%2==0
                                       else "New-part marking not visible in this view")
                failed+=1
        calls=[]
        def controlled_mark(parts,indices,view):
            calls.append((tuple(parts),tuple(indices),view))
            if len(calls)%2:
                raise ModelError("RENDER_FAILED","controlled acceptance fallback")
            return engine.cache[sha256(snapshot(parts)+repr((view,PDF_RENDER_SIZE)).encode()).hexdigest()]
        with patch.object(engine,"render_marked",side_effect=controlled_mark):
            result=instructions(model,engine,fallback)
        assert result["pages"]==PAGE_COUNT and len(calls)==6 and len(engine.records)==unique
        _,fallback_text,fallback_placements,fallback_embedded=verify_pdf(
            fallback,[original_for(engine,e) for e in presented],fallback_labels)
        assert fallback_placements==placements and fallback_embedded==embedded
        assert fallback_text.count("Kantmarkering kunde inte visas")==3
        assert fallback_text.count("Kantmarkering syns inte i denna vy")==3
        fallback_report={"controlled_injections":6,"render_failed":3,"zero_response":3,
                         "real_original_model_images_verified":fallback_embedded,
                         "pdf_sha256":digest(fallback),"extra_unique_renders":0}
    assert FIXTURE.read_bytes()==source
    (out/"pdfinfo.txt").write_text(info)
    (out/"instructions.txt").write_text(txt)
    report={"status":"AUTOMATED_PASS","source_sha256":sha256(source).hexdigest(),
            "parts":23,"events":15,"presented_events":11,"global_steps":7,"callout_local_steps":4,"covered_events":15,
            "bom":[[c,n,q] for (c,n),q in sorted(BOM.items())],
            "groups":{"1":[[15,1],[16,1]],"2":[[15],[16]],"5":[[17,1]],"6":[[17]]},
            "pdf_pages":PAGE_COUNT,"pdf_sha256":digest(pdf),"pdf_bytes":pdf.stat().st_size,
            "inventory_pages":2,"inventory_types":14,"continuation_chunks":5,
            "pdf_image_placements":placements,"embedded_model_images_verified":embedded,
            "cold":{"seconds":round(cold_seconds,3),"requests":requests,"unique_renders":unique,"cache_bytes":engine.cache_bytes},
            "warm":{"seconds":round(warm_seconds,3),"identical_pdf":True,"unique_renders":0},
            "page_limit_no_partial":True,"fallback":fallback_report,"steps":rows,"renders":engine.records}
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("CHANGE_003_NESTED "+json.dumps({k:v for k,v in report.items() if k not in ("steps","renders")},sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
