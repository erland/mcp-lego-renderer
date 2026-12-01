"""Versioned offline renderer CLI; only trusted controllers choose local paths."""
import argparse
import csv
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import uuid
from .core import Library, Limits, ModelError, DEFAULT_VIEW, euler, preflight
from .adapters import LDView, PDF_RENDER_SIZE, instructions

SCHEMA_VERSION = 1
MAX_OUTPUT = 64 * 1024 * 1024
MAX_FILE = 32 * 1024 * 1024
VIEWS = {"iso": DEFAULT_VIEW, "front": euler(0,0,0), "side": euler(0,90,0), "top": euler(90,0,0)}
TYPES = {"png":"image/png","pdf":"application/pdf","csv":"text/csv","json":"application/json"}

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=True, indent=2, sort_keys=True)+"\n", encoding="utf-8")

def read_input(path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as e:
        raise ModelError("INVALID_MODEL","input unavailable or not a regular file") from e
    with os.fdopen(fd,"rb") as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode):
            raise ModelError("INVALID_MODEL","regular input required")
        if s.st_size>Limits().bytes:
            raise ModelError("RESOURCE_LIMIT","input bytes")
        data=f.read(Limits().bytes+1)
        if len(data)>Limits().bytes:
            raise ModelError("RESOURCE_LIMIT","input bytes")
        return data

def fit_png(source, target, size):
    """Exact white canvas, native 1000x800 source, no stretching or upscaling."""
    from PIL import Image, ImageChops
    with Image.open(source) as im:
        if im.format!="PNG" or im.size!=PDF_RENDER_SIZE:
            raise ModelError("RENDER_FAILED","invalid source PNG")
        rgb=im.convert("RGB")
        if rgb.getpixel((0,0))!=(255,255,255):
            raise ModelError("RENDER_FAILED","expected white background")
        rgb.thumbnail(size, Image.Resampling.LANCZOS)
        canvas=Image.new("RGB",size,"white")
        canvas.paste(rgb,((size[0]-rgb.width)//2,(size[1]-rgb.height)//2))
        box=ImageChops.difference(canvas,Image.new("RGB",size,"white")).getbbox()
        if not box or box[0]==0 or box[1]==0 or box[2]==size[0] or box[3]==size[1]:
            raise ModelError("RENDER_FAILED","blank or clipped output")
        canvas.save(target,format="PNG")
    return {"width":size[0],"height":size[1],"native_width":PDF_RENDER_SIZE[0],"native_height":PDF_RENDER_SIZE[1],"bbox":list(box)}

def check_pdf(path, expected):
    if path.stat().st_size>MAX_FILE:
        raise ModelError("RESOURCE_LIMIT","PDF bytes")
    with path.open("rb") as f:
        if not f.read(8).startswith(b"%PDF-"):
            raise ModelError("PDF_FAILED","invalid signature")
    def poppler(args):
        return subprocess.check_output(args, timeout=30, text=True, stderr=subprocess.DEVNULL, env=dict(os.environ,LC_ALL="C"))
    info=poppler(["pdfinfo",str(path)])
    m=re.search(r"^Pages:\s+(\d+)$",info,re.M)
    if not m or int(m.group(1))!=expected or not 1<=expected<=400:
        raise ModelError("PDF_FAILED","page count")
    if not re.search(r"^Form:\s+none$",info,re.M|re.I) or not re.search(r"^JavaScript:\s+no$",info,re.M|re.I):
        raise ModelError("PDF_FAILED","unexpected active content")
    images=poppler(["pdfimages","-list",str(path)])
    pages={int(m.group(1)) for m in re.finditer(r"^\s*(\d+)\s+\d+\s+image\s",images,re.M)}
    if pages!=set(range(1,expected+1)):
        raise ModelError("PDF_FAILED","missing page image")
    return {"pages":expected}

def metadata(model):
    return {"source_sha256":model.source_sha256,"root":model.root,"parts":len(model.parts),
            "events":len(model.events),"has_sequence":model.has_sequence,
            "bom":[{"color":c,"part":n,"quantity":q} for (c,n),q in model.bom],
            "steps":[{"index":i,"model":e.model,"instance":list(e.instance),"step":e.number,
                      "view":list(e.view),"cumulative_parts":len(e.cumulative),
                      "added":[{"name":a.name,"placement_color":a.color,"physical_parts":len(a.parts)} for a in e.added]}
                     for i,e in enumerate(model.events,1)]}

def provenance():
    value=json.loads(Path("/opt/renderer-provenance.json").read_text(encoding="utf-8"))
    h=hashlib.sha256()
    for p in sorted(Path(__file__).parent.glob("*.py")):
        h.update(p.name.encode()+b"\0"+p.read_bytes()+b"\0")
    value["renderer_source_sha256"]=h.hexdigest()
    return value

def enforce_output(stage, max_bytes):
    total=0
    for p in stage.iterdir():
        if p.is_symlink() or not p.is_file():
            raise ModelError("RESOURCE_LIMIT","unexpected output entry")
        n=p.stat().st_size
        if n>MAX_FILE:
            raise ModelError("RESOURCE_LIMIT","individual artifact bytes")
        total+=n
    if total>max_bytes:
        raise ModelError("RESOURCE_LIMIT","output bytes")
    return total

def execute(args, lib, engine_factory=LDView, build_provenance=None):
    if not 1<=args.max_output_bytes<=MAX_OUTPUT:
        raise ModelError("RESOURCE_LIMIT","output quota")
    if not 128<=args.width<=2048 or not 128<=args.height<=2048:
        raise ModelError("INVALID_MODEL","resolution")
    if (args.command=="step")!=(args.step is not None):
        raise ModelError("INVALID_MODEL","step required only for step command")
    if args.command not in ("render","all") and args.view!="iso":
        raise ModelError("INVALID_MODEL","view only for render/all")
    dest=Path(args.output)
    if dest.exists() or dest.is_symlink() or not dest.parent.is_dir():
        raise ModelError("INVALID_MODEL","output must be a new directory in existing parent")
    model=preflight(read_input(args.input),lib)
    if args.command in ("step","pdf","all"):
        model.require_sequence()
    event=None
    if args.command=="step":
        if not 1<=args.step<=len(model.events):
            raise ModelError("INVALID_MODEL","step index")
        event=model.events[args.step-1]
    result={"schema_version":SCHEMA_VERSION,"source_sha256":model.source_sha256,
            "command":args.command,"options":{"width":args.width,"height":args.height,"view":args.view,"step":args.step},
            "model":{"parts":len(model.parts),"events":len(model.events),"has_sequence":model.has_sequence},
            "provenance":build_provenance if build_provenance is not None else provenance(),"artifacts":[]}
    with tempfile.TemporaryDirectory(prefix=".staging-",dir=dest.parent) as temp, tempfile.TemporaryDirectory(prefix="render-cache-") as work:
        stage=Path(temp)/"result";stage.mkdir()
        engine=None
        def add(name,kind,details=None):
            path=stage/name
            enforce_output(stage,args.max_output_bytes)
            result["artifacts"].append(dict(id=str(uuid.uuid4()),file=name,media_type=TYPES[kind],
                bytes=path.stat().st_size,sha256=digest(path),**(details or {})))
        def backend():
            nonlocal engine
            if engine is None:
                engine=engine_factory(lib,Path(work)/"renders")
            return engine
        if args.command in ("render","step","all"):
            view=event.view if event else VIEWS[args.view]
            parts=event.cumulative if event else model.parts
            source=backend().render(parts,view,size=PDF_RENDER_SIZE)
            name="step.png" if event else "model.png"
            detail=fit_png(source,stage/name,(args.width,args.height))
            detail["view_matrix"]=list(view)
            if event: detail["step_index"]=args.step
            add(name,"png",detail)
        if args.command in ("pdf","all"):
            try:
                info=instructions(model,backend(),stage/"instructions.pdf")
                add("instructions.pdf","pdf",check_pdf(stage/"instructions.pdf",info["pages"]))
            except ModelError: raise
            except (OSError,ValueError,subprocess.SubprocessError) as exc:
                raise ModelError("PDF_FAILED","PDF generation or validation failed") from exc
        if args.command in ("bom","all"):
            with (stage/"bom.csv").open("w",encoding="utf-8",newline="") as f:
                w=csv.writer(f,lineterminator="\n");w.writerow(("part","color","quantity"))
                for (col,name),qty in model.bom: w.writerow((name,col,qty))
            add("bom.csv","csv",{"rows":len(model.bom),"quantity":len(model.parts)})
        write_json(stage/"model.json",metadata(model));add("model.json","json")
        result["render_count"]=len(engine.records) if engine else 0
        write_json(stage/"manifest.json",result)
        enforce_output(stage,args.max_output_bytes)
        # Controller supplies private parent; publish only after every gate passes.
        if dest.exists() or dest.is_symlink():
            raise ModelError("INVALID_MODEL","output already exists")
        stage.rename(dest)
    return result

def parser():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("command",choices=("inspect","render","step","pdf","bom","all"))
    p.add_argument("--input",required=True,type=Path)
    p.add_argument("--output",required=True,type=Path)
    p.add_argument("--width",type=int,default=1000)
    p.add_argument("--height",type=int,default=800)
    p.add_argument("--view",choices=tuple(VIEWS),default="iso")
    p.add_argument("--step",type=int)
    p.add_argument("--max-output-bytes",type=int,default=MAX_OUTPUT)
    return p

def main():
    args=parser().parse_args()
    try:
        result=execute(args,Library.load("/opt/ldraw"))
        print(json.dumps({"status":"completed","schema_version":SCHEMA_VERSION,"artifacts":len(result["artifacts"])}))
        return 0
    except ModelError as e:
        print(json.dumps({"status":"failed","code":e.code}))
        return 3 if e.code=="RESOURCE_LIMIT" else 2
    except (OSError,ValueError,MemoryError,subprocess.SubprocessError) as e:
        print(json.dumps({"status":"failed","code":"RESOURCE_LIMIT" if isinstance(e,MemoryError) else "RENDER_FAILED"}))
        return 3
if __name__=="__main__":
    sys.exit(main())
