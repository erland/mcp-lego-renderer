"""Host CI: exercise actual worker entrypoint with production-like restrictions."""
import csv
import hashlib
import json
from pathlib import Path
import struct
import subprocess
import sys

out=Path(sys.argv[1]).resolve();out.mkdir(parents=True,exist_ok=True)
root=Path(__file__).resolve().parents[2]
image=sys.argv[2] if len(sys.argv)==3 else "lego-worker:dev004"
assert len(sys.argv) in (2,3) and image in ("lego-worker:dev004","lego-worker-reference:imp001e")
source=root/"pdf-poc/fixtures/instructions.mpd"
jobs=[]
def run(name,cmd,src=source,opts=(),code=None):
    target=out/name;target.mkdir()
    target.chmod(0o777) # trusted CI fixture only, container runs fixed nonroot UID
    argv=["docker","run","--rm","--network","none","--read-only","--cap-drop","ALL",
          "--security-opt","no-new-privileges","--cpus","2","--memory","2g","--memory-swap","2g",
          "--pids-limit","128","--tmpfs","/tmp:rw,nosuid,nodev,size=512m,mode=1777",
          "--mount",f"type=bind,src={src},dst=/in/model.mpd,readonly",
          "--mount",f"type=bind,src={target},dst=/out",image,cmd,
          "--input","/in/model.mpd","--output","/out/result",*opts]
    original=hashlib.sha256(src.read_bytes()).hexdigest()
    p=subprocess.run(argv,capture_output=True,text=True,timeout=390)
    (out/(name+".log")).write_text(p.stdout+"\n"+p.stderr)
    print(name,p.returncode,p.stdout[-1000:],p.stderr[-1000:])
    assert original==hashlib.sha256(src.read_bytes()).hexdigest()
    if code:
        assert p.returncode!=0 and json.loads(p.stdout)["code"]==code,(name,p.stdout,p.stderr)
        assert not (target/"result").exists()
        jobs.append({"name":name,"expected_error":code});return
    assert p.returncode==0,(name,p.stdout,p.stderr)
    d=target/"result";m=json.loads((d/"manifest.json").read_text())
    assert m["source_sha256"]==original
    assert m["schema_version"]==1 and m["command"]==cmd
    assert set(p.name for p in d.iterdir())=={"manifest.json",*(a["file"] for a in m["artifacts"])}
    for a in m["artifacts"]:
        f=d/a["file"];assert f.stat().st_size==a["bytes"]
        assert hashlib.sha256(f.read_bytes()).hexdigest()==a["sha256"]
    jobs.append({"name":name,"artifacts":len(m["artifacts"])})
    return d,m
def dimensions(d,m,w,h):
    a=next(a for a in m["artifacts"] if a["media_type"]=="image/png")
    assert (a["width"],a["height"])==(w,h)
    with (d/a["file"]).open("rb") as f: data=f.read(24)
    assert data[:8]==b"\x89PNG\r\n\x1a\n" and data[12:16]==b"IHDR"
    assert struct.unpack(">II",data[16:24])==(w,h)
    x1,y1,x2,y2=a["bbox"];assert 0<x1<x2<w and 0<y1<y2<h
d,m=run("all","all")
dimensions(d,m,1000,800)
assert next(a for a in m["artifacts"] if a["media_type"]=="application/pdf")["pages"]==7
with (d/"bom.csv").open() as f:assert list(csv.reader(f))==[["part","color","quantity"],["3020.dat","1","1"],["3003.dat","4","1"],["3004.dat","14","2"]]
for w,h in [(512,512),(800,600),(1024,1024),(128,2048)]:
    d2,m2=run(f"size-{w}x{h}","render",opts=("--width",str(w),"--height",str(h)))
    dimensions(d2,m2,w,h)
for view in ("front","side","top"):
    dv,mv=run("view-"+view,"render",opts=("--view",view))
    dimensions(dv,mv,1000,800)
d2,m2=run("step","step",opts=("--step","2"))
dimensions(d2,m2,1000,800)
assert next(a for a in m2["artifacts"] if a["media_type"]=="image/png")["step_index"]==2
d3,m3=run("repeated","all",src=root/"tests/core/repeated.mpd")
assert next(a for a in m3["artifacts"] if a["media_type"]=="application/pdf")["pages"]==8
with (d3/"bom.csv").open() as f:assert list(csv.reader(f))==[["part","color","quantity"],["3020.dat","1","1"],["3004.dat","4","2"],["3004.dat","14","2"]]
no=root/"pdf-poc/fixtures/no-steps.mpd"
run("no-steps-png","render",src=no)
run("no-steps-pdf","pdf",src=no,code="BUILD_SEQUENCE_REQUIRED")
run("quota","all",opts=("--max-output-bytes","1"),code="RESOURCE_LIMIT")
run("missing","render",src=root/"poc/fixtures/missing.mpd",code="MISSING_PARTS")
run("invalid-step","step",opts=("--step","999"),code="INVALID_MODEL")
run("inspect","inspect")
for name in ["all","repeated"]:
    d=out/name/"result"
    # Use the same pinned Poppler, not optional host packages.
    base=["docker","run","--rm","--network","none","--read-only","--cap-drop","ALL",
          "--security-opt","no-new-privileges","--user",str(__import__("os").getuid())+":"+str(__import__("os").getgid()),
          "--tmpfs","/tmp:rw,nosuid,nodev,size=64m,mode=1777","-v",str(out/name)+":/review"]
    subprocess.run([*base,"--entrypoint","pdftoppm",image,"-r","85","-png","/review/result/instructions.pdf","/review/page"],check=True)
    subprocess.run([*base,"--entrypoint","pdftotext",image,"-layout","/review/result/instructions.pdf","/review/instructions.txt"],check=True)
    assert len(list((out/name).glob("page-*.png")))==(7 if name=="all" else 8)
    assert "subassembly" in (out/name/"instructions.txt").read_text().lower()
(out/"report.json").write_text(json.dumps({"status":"AUTOMATED_PASS_VISUAL_REVIEW_PENDING","jobs":jobs,"pdf_pages":[7,8]},indent=2))
