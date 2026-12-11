"""CHANGE-003 actual repeated three-step callout, local/parent image identity."""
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
from renderer.core import snapshot, euler, DEFAULT_VIEW
from borg_instruction_regression import MeasuredLDView, magenta_response, same_pixels
from renderer.presentation import presentation_events
from pdf_layout_checks import read_pdf, panels, verify_header, verify_groups, verify_inventory, verify_callout, MARKER_LABELS

def main(out):
    out.mkdir(parents=True,exist_ok=True)
    lib=Library.load("/opt/ldraw")
    fixture=Path(__file__).with_name("callouts.mpd")
    source=fixture.read_bytes()
    model=preflight(source,lib)
    bom={(1,"3020.dat"):1,(4,"3003.dat"):4,(15,"3004.dat"):2}
    assert len(model.parts)==7 and dict(model.bom)==bom
    assert [(e.instance,e.number,len(e.cumulative)) for e in model.events]==[
        ((),1,1),((2,),1,1),((2,),2,2),((2,),3,3),
        ((3,),1,1),((3,),2,2),((3,),3,3),((),2,7)]
    presented=[model.events[i] for i in (0,1,2,3,7)]
    assert presented[2].view==euler(20,30,0) and presented[3].view==DEFAULT_VIEW
    engine=MeasuredLDView(lib,out/"renders")
    try:
        instructions(model,engine,out/"over-budget.pdf",max_pages=3)
    except ModelError as exc:
        assert exc.code=="RESOURCE_LIMIT"
    else:
        raise AssertionError("page budget not enforced")
    assert engine.requests==0 and not (out/"over-budget.pdf").exists()

    def verify(pdf,expected,labels):
        info,txt,pages,counts=read_pdf(pdf,4)
        assert "7 fysiska delar | 2 steg" in pages[0]
        assert list(counts.values())==[1,2,7,3],counts
        first=panels(pages[1]);mount=panels(pages[2])
        assert len(first)==len(mount)==1
        verify_header(first[0],1,"1/1")
        verify_header(mount[0],2,"1/1")
        verify_callout(mount[0],1,2,3)
        verify_groups(first[0],[("3020.dat",1,"colour 1")])
        verify_groups(mount[0],[("stack.ldr",2,"subassembly 1"),
                                ("3003.dat",1,"colour 4"),("3003.dat",1,"colour 4"),
                                ("3004.dat",1,"colour 15")])
        verify_inventory(pages[3],bom,7,3)
        for warning,caption in MARKER_LABELS.items():
            assert mount[0].count(caption)==sum(label==warning for label in labels)
        assert "Alla visade delar är nya" not in txt and "Nya delar: magenta kantmarkering" not in txt
        with TemporaryDirectory() as temp:
            subprocess.run(["pdfimages","-png",str(pdf),str(Path(temp)/"image")],check=True)
            images=sorted(Path(temp).glob("image-*.png"))
            assert len(images)==13
            for index,path in zip((2,4,6,8,9),expected):
                assert same_pixels(images[index],path),(index,path)
        return info,txt

    pdf=out/"instructions.pdf"
    start=monotonic()
    cold=instructions(model,engine,pdf)
    cold_seconds=monotonic()-start
    requests,unique=engine.requests,len(engine.records)
    assert cold["pages"]==4
    presented=presentation_events(presented,lib)
    def original(e):
        return engine.cache[sha256(snapshot(e.cumulative)+repr((e.view,PDF_RENDER_SIZE)).encode()).hexdigest()]
    marked=iter(engine.mark_requests)
    chosen=[];labels=[];responses=[]
    for e in presented:
        n=sum(len(a.parts) for a in e.added)
        orig=original(e)
        if n==len(e.cumulative):
            chosen.append(orig);labels.append("All shown parts are new")
        else:
            parts,indices,view,im=next(marked)
            assert (parts,indices,view)==(e.cumulative,tuple(range(len(e.cumulative)-n,len(e.cumulative))),e.view)
            pixels=magenta_response(orig,im)
            responses.append(pixels)
            chosen.append(im if pixels else orig)
            labels.append("New parts: magenta edges" if pixels else "New-part marking not visible in this view")
    assert len(responses)==3 and next(marked,None) is None
    info,txt=verify(pdf,chosen,labels)
    with TemporaryDirectory() as temp:
        warm=Path(temp)/"warm.pdf"
        start=monotonic()
        result=instructions(model,engine,warm)
        warm_seconds=monotonic()-start
        assert result==cold and warm.read_bytes()==pdf.read_bytes()
        assert len(engine.records)==unique and engine.requests==requests*2
        # Controlled failures in local steps and parent; real cached original images.
        calls=[]
        def controlled(parts,indices,view):
            calls.append(1)
            if len(calls)!=2:
                raise ModelError("RENDER_FAILED","controlled callout fallback")
            return engine.cache[sha256(snapshot(parts)+repr((view,PDF_RENDER_SIZE)).encode()).hexdigest()]
        fallback=Path(temp)/"fallback.pdf"
        with patch.object(engine,"render_marked",side_effect=controlled):
            instructions(model,engine,fallback)
        fallback_labels=["All shown parts are new"]*2+[
            "New-part marking unavailable","New-part marking not visible in this view",
            "New-part marking unavailable"]
        verify(fallback,[original(e) for e in presented],fallback_labels)
        assert len(calls)==3 and len(engine.records)==unique
        # Same exact original model through the previous separate presentation:
        # only disable the planner in the test, not a public runtime option.
        separate=Path(temp)/"separate.pdf"
        start=monotonic()
        with patch("renderer.adapters.plan_callouts",return_value={}):
            result=instructions(model,engine,separate)
        separate_seconds=monotonic()-start
        assert result["pages"]==6 and len(engine.records)==unique
        assert engine.requests==requests*4-3 # controlled_mark bypasses three measured calls
        baseline={"pages":result["pages"],"bytes":separate.stat().st_size,"warm_seconds":round(separate_seconds,3)}
    assert fixture.read_bytes()==source
    (out/"instructions.txt").write_text(txt)
    (out/"pdfinfo.txt").write_text(info)
    report={"status":"AUTOMATED_PASS","source_sha256":sha256(source).hexdigest(),
            "parts":7,"original_events":8,"represented_events":5,"global_steps":2,
            "callout_local_steps":3,"callout_copies":2,"pdf_pages":4,
            "pdf_bytes":pdf.stat().st_size,"pdf_sha256":sha256(pdf.read_bytes()).hexdigest(),
            "model_images_verified":5,"marker_pixels":responses,
            "controlled_fallbacks":3,"fallback_images_verified":5,"page_limit_no_partial":True,
            "cold":{"seconds":round(cold_seconds,3),"requests":requests,"unique_renders":unique,"cache_bytes":engine.cache_bytes},
            "warm":{"seconds":round(warm_seconds,3),"identical_pdf":True},
            "separate_baseline":baseline,"bom":[[c,n,q] for (c,n),q in sorted(bom.items())]}
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("CHANGE_003_CALLOUT "+json.dumps(report,sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
