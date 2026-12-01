"""DEV-002 proof of concept: trusted repository fixtures only.
Not an untrusted MPD parser, general ROTSTEP implementation or build planner.
"""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

FIXTURES = Path(__file__).parent / "fixtures"
LIB = Path("/opt/ldraw")
IDENTITY = "1 0 0 0 1 0 0 0 1"
Y90 = "0 0 1 0 1 0 -1 0 0"

def parse(text):
    models = {}
    current = None
    pending = []
    view = IDENTITY
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("0 FILE "):
            if current is not None:
                raise ValueError("unclosed model")
            current = line[7:].lower()
            if current in models or not re.fullmatch(r"[a-z0-9_-]+\.ldr",current):
                raise ValueError("invalid submodel")
            models[current] = []
            pending = []
            view = IDENTITY
        elif line == "0 NOFILE":
            if current is None:
                raise ValueError("unexpected NOFILE")
            if pending:
                models[current].append((pending,view))
            current = None
        elif current is not None and line.startswith("1 "):
            f = line.split()
            if len(f)!=15 or not re.fullmatch(r"[a-z0-9_-]+\.(dat|ldr)",f[14].lower()):
                raise ValueError("invalid part")
            pending.append(" ".join(f))
        elif current is not None and (line == "0 STEP" or line.startswith("0 ROTSTEP ")):
            if line.startswith("0 ROTSTEP "):
                # Only the exact fixture's Y-axis relative rotation and END are supported.
                if line == "0 ROTSTEP 0 90 0 REL":
                    view = Y90
                elif line == "0 ROTSTEP END":
                    view = IDENTITY
                else:
                    raise ValueError("UNSUPPORTED_ROTSTEP")
            if pending:
                models[current].append((pending,view))
                pending = []
        elif line and not line.startswith("0 "):
            raise ValueError("unsupported geometry")
    if current is not None or not models:
        raise ValueError("invalid MPD")
    root = next(iter(models))
    if len(models[root])<2:
        raise ValueError("BUILD_SEQUENCE_REQUIRED")
    return models, root

def rows(models,name):
    return [line for step,_ in models[name] for line in step]

def part(line):
    f=line.split()
    return int(f[1]), f[14].lower()

def bom(models,lines,inherited=None,active=()):
    counts=Counter()
    for line in lines:
        color,name=part(line)
        if color==16:
            color=inherited
        if name in models:
            if name in active:
                raise ValueError("cycle")
            counts.update(bom(models,rows(models,name),color,active+(name,)))
        else:
            if color is None:
                raise ValueError("unresolved color")
            counts[(color,name)]+=1
    return counts

def sequence(models,root):
    # Fixture has exactly one use of a submodel with explicit child colors.
    # Emit its steps before the parent step that installs it.
    events=[]
    seen=set()
    def visit(name,active=()):
        if name in active or name in seen:
            raise ValueError("unsupported repeated/cyclic subassembly in PoC")
        seen.add(name)
        cumulative=[]
        for i,(add,view) in enumerate(models[name],1):
            for line in add:
                _,child=part(line)
                if child in models:
                    visit(child,active+(name,))
            cumulative.extend(add)
            events.append(dict(model=name,step=i,added=add,cumulative=list(cumulative),view=view))
    visit(root)
    return events

def fixture():
    models,root=parse((FIXTURES/"instructions.mpd").read_text())
    events=sequence(models,root)
    expected=Counter({(1,"3020.dat"):1,(4,"3003.dat"):1,(14,"3004.dat"):2})
    assert bom(models,rows(models,root))==expected
    assert [(e["model"],e["step"]) for e in events]==[(root,1),(root,2),("stack.ldr",1),("stack.ldr",2),(root,3)]
    assert [sum(bom(models,e["cumulative"]).values()) for e in events]==[1,2,1,2,4]
    assert [e["view"] for e in events]==[IDENTITY,Y90,IDENTITY,IDENTITY,Y90]
    try:
        parse((FIXTURES/"no-steps.mpd").read_text())
    except ValueError as exc:
        assert str(exc)=="BUILD_SEQUENCE_REQUIRED"
    else:
        raise AssertionError("no-step fixture accepted")
    return models,root,events,expected

def snapshot_text(models,lines,view=IDENTITY):
    # Rotate only a derived presentation wrapper. Original part transforms and MPD are untouched.
    return "\n".join(["0 FILE view.ldr","1 16 0 0 0 "+view+" assembly.ldr","0 NOFILE",
        "0 FILE assembly.ldr",*lines,"0 NOFILE",
        *[line for name in models for line in ["0 FILE "+name,*rows(models,name),"0 NOFILE"]]])+"\n"

def main():
    from PIL import Image, ImageChops
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.utils import ImageReader
    from reportlab.lib.colors import HexColor
    p=argparse.ArgumentParser()
    p.add_argument("--output",type=Path,required=True)
    out=p.parse_args().output.resolve()
    out.mkdir(parents=True,exist_ok=True)
    models,root,events,expected=fixture()
    for _,name in expected:
        if not (LIB/"parts"/name).is_file():
            raise ValueError("MISSING_PART: "+name)
    renders=out/"renders"
    renders.mkdir(exist_ok=True)
    manifest=[]
    start=time.monotonic()
    def render(key,lines,view=IDENTITY):
        mpd=renders/(key+".mpd")
        png=renders/(key+".png")
        mpd.write_text(snapshot_text(models,lines,view))
        png.unlink(missing_ok=True)
        cmd=["xvfb-run","-a","/usr/bin/LDView",str(mpd),"-LDrawDir="+str(LIB),
             "-SaveSnapshot="+str(png),"-SaveWidth=1000","-SaveHeight=800",
             "-SaveZoomToFit=1","-DefaultZoom=0.8","-AutoCrop=0","-SaveAlpha=0"]
        t=time.monotonic()
        result=subprocess.run(cmd,capture_output=True,text=True,timeout=60)
        (renders/(key+".log")).write_text(result.stdout+"\n"+result.stderr)
        result.check_returncode()
        assert png.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
        with Image.open(png) as im:
            rgb=im.convert("RGB")
            assert rgb.size==(1000,800)
            box=ImageChops.difference(rgb,Image.new("RGB",rgb.size,rgb.getpixel((0,0)))).getbbox()
            assert box and (box[2]-box[0])>20 and (box[3]-box[1])>20, key
            assert box[0]>0 and box[1]>0 and box[2]<1000 and box[3]<800, f"clipped {key}: {box}"
            # Keep raw PNG evidence; crop background only for the PDF.
            cropped=rgb.crop(box)
        manifest.append(dict(key=key,command=cmd,seconds=time.monotonic()-t,bbox=box,
                             sha256=hashlib.sha256(png.read_bytes()).hexdigest(),view=view))
        return cropped
    pics={}
    for color,name in sorted(expected):
        pics[(color,name)]=render(f"part-{color}-{name}",["1 "+str(color)+" 0 0 0 "+IDENTITY+" "+name])
    assembly=render("subassembly",rows(models,"stack.ldr"))
    final=render("cover",rows(models,root),events[-1]["view"])
    images=[render("step-"+str(i),e["cumulative"],e["view"]) for i,e in enumerate(events,1)]
    # Independently render the same cumulative geometry without rotation to check the ROTSTEP effect.
    render("rotation-control",events[1]["cumulative"],IDENTITY)
    by_key={r["key"]:r for r in manifest}
    assert by_key["step-2"]["sha256"] != by_key["rotation-control"]["sha256"]
    pdf=out/"instructions.pdf"
    c=canvas.Canvas(str(pdf),pagesize=A4,invariant=1)
    c.setTitle("DEV-002 | Brick assembly")
    W,H=A4
    def text(x,y,s,size=12,bold=False,color="#182A3A"):
        c.setFillColor(HexColor(color))
        c.setFont("Helvetica-Bold" if bold else "Helvetica",size)
        c.drawString(x,y,s)
    def image(im,x,y,w,h):
        scale=min(w/im.width,h/im.height)
        iw,ih=im.width*scale,im.height*scale
        c.drawImage(ImageReader(im),x+(w-iw)/2,y+(h-ih)/2,iw,ih)
    def page(title,subtitle,number):
        text(36,H-40,"MCP LEGO RENDERER  /  DEV-002",10,True,"#52708A")
        text(36,H-83,title,26,True)
        text(36,H-104,subtitle,11)
        c.setStrokeColor(HexColor("#D4DEE5"));c.line(36,38,W-36,38)
        text(36,23,"Proof of concept | LDView 4.7 | Official LDraw parts",9)
        text(W-55,23,str(number),10,True)
    page("Brick assembly","Building instructions  |  4 parts  |  5 illustrated steps",1)
    image(final,55,120,W-110,H-300)
    c.showPage()
    labels={1:"Blue",4:"Red",14:"Yellow"}
    for i,(event,im) in enumerate(zip(events,images),1):
        is_sub=event["model"]!=root
        page(("Subassembly" if is_sub else "Main model")+" - step "+str(event["step"]),
             "Build the yellow stack" if is_sub else "Build the base assembly",i+1)
        text(36,H-146,"Add in this step",12,True)
        for j,((color,name),qty) in enumerate(sorted(Counter(part(l) for l in event["added"]).items())):
            x=36+j*155
            img=assembly if name in models else pics[(color,name)]
            image(img,x,H-258,100,95)
            text(x,H-272,f"{qty}x "+("assembled stack" if name in models else name),11,True)
            if name not in models:
                text(x,H-286,labels[color],10)
        image(im,48,100,W-96,H-420)
        if event["view"]==Y90:
            text(36,62,"View rotated 90 degrees about Y (ROTSTEP REL).",10)
        c.showPage()
    page("Parts inventory","Complete model | 3 part/color types | 4 physical parts",7)
    for i,((color,name),qty) in enumerate(sorted(expected.items())):
        y=H-230-i*165
        image(pics[(color,name)],38,y,135,125)
        text(195,y+75,name,16,True)
        text(195,y+49,labels[color],12)
        text(430,y+62,f"{qty}x",18,True)
        c.setStrokeColor(HexColor("#D4DEE5"));c.line(36,y-15,W-36,y-15)
    c.showPage();c.save()
    assert pdf.read_bytes().startswith(b"%PDF-")
    info=subprocess.check_output(["pdfinfo",str(pdf)],text=True)
    (out/"pdfinfo.txt").write_text(info)
    assert re.search(r"^Pages:\s+7$",info,re.M)
    subprocess.run(["pdftotext","-layout",str(pdf),str(out/"instructions.txt")],check=True)
    doc=(out/"instructions.txt").read_text()
    for token in ["Parts inventory","3020.dat","3003.dat","3004.dat","2x","Subassembly","Main model"]:
        assert token in doc,token
    subprocess.run(["pdftoppm","-r","85","-png",str(pdf),str(out/"page")],check=True)
    assert len(list(out.glob("page-*.png")))==7
    report=dict(status="AUTOMATED_PASS_VISUAL_REVIEW_PENDING",engine="LDView 4.7 + ReportLab",
        pages=7,seconds=time.monotonic()-start,sha256=hashlib.sha256(pdf.read_bytes()).hexdigest(),
        source_sha256=hashlib.sha256((FIXTURES/"instructions.mpd").read_bytes()).hexdigest(),
        bom=[dict(color=c,part=n,count=q) for (c,n),q in sorted(expected.items())],
        events=[dict(model=e["model"],step=e["step"],view=e["view"],
                     added=[part(l) for l in e["added"]],cumulative_physical=sum(bom(models,e["cumulative"]).values())) for e in events],
        negative="BUILD_SEQUENCE_REQUIRED",renders=manifest)
    (out/"report.json").write_text(json.dumps(report,indent=2))
    print(json.dumps({k:v for k,v in report.items() if k!="renders"},indent=2))

if __name__=="__main__":
    main()
