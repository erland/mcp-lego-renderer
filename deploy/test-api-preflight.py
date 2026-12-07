#!/usr/bin/env python3
"""Compare the actual API runtime against the already locked renderer.
No network, no Modal, no production data. Full library equality includes notices.
"""
import hashlib
import json
from pathlib import Path
import subprocess as sp

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "worker/output/deployment"
IMAGES = ("lego-worker:dev004", "lego-api:dev011")
COMMON = ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none",
          "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
          "--user", "10001:10001", "--memory", "768m", "--cpus", "2",
          "--entrypoint", "/usr/bin/python3"]
SCRIPT = r"""
import hashlib, json, os, stat
from pathlib import Path
root=Path('/opt/ldraw')
digest=hashlib.sha256()
counts={'files':0,'directories':0,'symlinks':0,'bytes':0}
for p in sorted(root.rglob('*')):
    st=p.lstat()
    row=[p.relative_to(root).as_posix(),stat.S_IMODE(st.st_mode)]
    if p.is_symlink():
        counts['symlinks']+=1
        row+=['link',os.readlink(p)]
    elif p.is_dir():
        counts['directories']+=1
        row+=['dir']
    elif p.is_file():
        counts['files']+=1
        counts['bytes']+=st.st_size
        with p.open('rb') as f:
            row+=['file',st.st_size,hashlib.file_digest(f,'sha256').hexdigest()]
    else: raise ValueError('Unexpected library entry')
    digest.update((json.dumps(row,ensure_ascii=True,separators=(',',':'))+'\n').encode())
modules={}
for n in ('__init__.py','core.py','inspect_upload.py'):
    modules[n]=hashlib.sha256((Path('/app/renderer')/n).read_bytes()).hexdigest()
import sys
sys.path.insert(0,'/app')
from renderer.core import Library
lib=Library.load(root)
print(json.dumps({'treeSha256':digest.hexdigest(),'counts':counts,'modules':modules,
 'parts':len(lib.parts),'colors':len(lib.colors),
 'partsSha256':hashlib.sha256(json.dumps(sorted(lib.parts)).encode()).hexdigest(),
 'colorsSha256':hashlib.sha256(json.dumps(sorted(lib.colors)).encode()).hexdigest(),
 'pythonVersion':list(sys.version_info[:3])},sort_keys=True))
"""

def run(image,args,data=b"",timeout=90):
    return sp.run(COMMON+[image,"-I","-B"]+args,input=data,stdout=sp.PIPE,
                  stderr=sp.PIPE,timeout=timeout,check=False)

def inspect(image,data):
    r=run(image,["/app/renderer/inspect_upload.py","/opt/ldraw"],data,30)
    assert r.returncode in (0,2), (image,r.returncode)
    assert not r.stderr, (image,"unexpected stderr")
    return r.returncode,json.loads(r.stdout)

def placement(part="3001.dat",color=4,x=0):
    return f"1 {color} {x} 0 0 1 0 0 0 1 0 0 0 1 {part}\n".encode()

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    inventories=[]
    for image in IMAGES:
        r=run(image,["-c",SCRIPT],timeout=180)
        assert r.returncode==0,(image,r.returncode,r.stderr[:300])
        inventories.append(json.loads(r.stdout))
    assert inventories[0]==inventories[1],"Full library/module or Python version differs"
    assert inventories[0]["counts"]["files"]>10000
    assert inventories[0]["counts"]["bytes"]>400_000_000
    fixtures={
        "simple":(b"0 test\n"+placement(),None),
        "multi-step":(placement()+b"0 STEP\n"+placement(color=1,x=80),None),
        "instructions":((ROOT/"pdf-poc/fixtures/instructions.mpd").read_bytes(),None),
        "no-steps":((ROOT/"pdf-poc/fixtures/no-steps.mpd").read_bytes(),None),
        "model":((ROOT/"poc/fixtures/model.mpd").read_bytes(),None),
        "bom-crlf":(b"\xef\xbb\xbf"+placement().replace(b"\n",b"\r\n"),None),
        "missing-part":(placement("zzzz-nonexistent.dat"),"MISSING_PARTS"),
        "missing-fixture":((ROOT/"poc/fixtures/missing.mpd").read_bytes(),"MISSING_PARTS"),
        "primitive":(placement("1-4cyli.dat"),"MISSING_PARTS"),
        "external":(placement("../3001.dat"),"INVALID_MODEL"),
        "utf8":(b"0 \xff\n"+placement(),"INVALID_MODEL"),
        "invalid-color":(placement(color=24),"INVALID_MODEL"),
        "unsafe-meta":(b"0 !TEXMAP START\n"+placement(),"UNSUPPORTED_META"),
        "rotation":(placement().replace(b"1 0 0 0 1 0 0 0 1",b"2 0 0 0 1 0 0 0 1"),"INVALID_MODEL"),
        "coordinate-limit":(placement(x=1000001),"RESOURCE_LIMIT"),
        "cycle":(b"0 FILE main.ldr\n"+placement("main.ldr"),"INVALID_MODEL"),
        "step-limit":((placement()+b"0 STEP\n")*201,"RESOURCE_LIMIT"),
        "part-limit":(placement()*10001,"RESOURCE_LIMIT"),
        "line-limit":(b"0 "+b"x"*4096+b"\n"+placement(),"RESOURCE_LIMIT"),
        "byte-limit":(b"0 "*(4*1024*1024+1),"RESOURCE_LIMIT"),
        "reused-submodel":(b"0 FILE main.ldr\n"+placement("child.ldr",4)+placement("child.ldr",1,80)+b"0 STEP\n"+placement(color=15,x=160)+b"0 NOFILE\n0 FILE child.ldr\n"+placement(color=16)+b"0 STEP\n"+placement(color=16,x=80)+b"0 NOFILE\n",None),
    }
    results={}
    for name,(data,error) in fixtures.items():
        old,new=(inspect(i,data) for i in IMAGES)
        assert old==new,(name,old,new)
        if error is None:
            assert new[0]==0 and new[1]["sha256"]==hashlib.sha256(data).hexdigest(),(name,new)
        else:
            assert new==(2,{"code":error}),(name,new)
        results[name]={"exitCode":new[0],"response":new[1]}
    assert results["reused-submodel"]["response"]["parts"]==5
    assert results["reused-submodel"]["response"]["steps"]==6
    report={"status":"PASS","library":inventories[0],"fixtures":results,
            "images":{i:sp.check_output(["docker","image","inspect",i,"--format","{{.Id}}"],text=True).strip() for i in IMAGES}}
    (OUT/"api-preflight-equivalence.json").write_text(json.dumps(report,indent=2,sort_keys=True)+"\n")
    print("API_PREFLIGHT_EQUIVALENCE "+json.dumps({"fixtures":len(results),**inventories[0]},sort_keys=True))

if __name__=="__main__":
    main()
