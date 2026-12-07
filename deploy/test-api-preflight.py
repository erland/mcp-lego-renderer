#!/usr/bin/env python3
"""Compare the actual API runtime against the already locked renderer.
No network, no Modal, no production data. Compare full reference sets to the API index.
"""
import hashlib
import json
from pathlib import Path
import subprocess as sp

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "worker/output/deployment"
IMAGES = ("lego-worker:dev004", "lego-api:dev011")
COMMON = ["docker", "run", "--rm", "-i", "--pull", "never", "--network", "none",
          "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=16m", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
          "--user", "10001:10001", "--memory", "768m", "--cpus", "2",
          "--entrypoint", "/usr/bin/python3"]
SCRIPT = r"""
import hashlib, json, os, re, stat, sys
from pathlib import Path
sys.path.insert(0,'/app')
from renderer.core import Library, NAME
root=Path('/opt/ldraw')
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
modules={n:sha(Path('/app/renderer')/n) for n in ('__init__.py','core.py')}
notices={p.name:sha(p) for p in sorted(root.iterdir()) if p.is_file() and
         (p.name=='LDConfig.ldr' or p.name.lower().startswith(
         ('license','licence','copyright','copying','notice','careadme'))
          or p.suffix.lower() in ('.txt','.pdf','.html'))}
if (root/'parts').is_dir():
    assert not (root/'validation-index.json').exists()
    lib=Library.load(root)
    # Independent exhaustive enumeration of all .dat primitives and excluded
    # top-level parts, not a call to the index generator.
    primitives=sorted(p.relative_to(root/'p').as_posix()
                      for p in (root/'p').rglob('*') if p.is_file() and p.suffix.lower()=='.dat')
    excluded=sorted(p.name for p in (root/'parts').iterdir() if p.name==p.name.lower()
                    and p.name.endswith('.dat') and NAME.fullmatch(p.name)
                    and p.is_file() and not p.is_symlink() and (root/'p'/p.name).exists())
    index=None
else:
    from renderer import ldraw_index as idx
    assert not (root/'p').exists() and not (root/'parts').exists()
    assert not any(p.is_dir() for p in root.iterdir())
    value=idx.read_index(root)
    lib=idx.load(root)
    primitives=value['primitives']; excluded=value['excludedPrimitiveNames']
    index={'sha256':sha(root/idx.INDEX_NAME),'bytes':(root/idx.INDEX_NAME).stat().st_size,
           'sourceSha256':value['sourceSha256'],'schemaVersion':value['schemaVersion'],
           'coreSha256':value['coreSha256']}
    for p in (root/idx.INDEX_NAME,idx.PIN):
        assert p.stat().st_uid==0 and not p.stat().st_mode & 0o222
        assert not p.is_symlink()
print(json.dumps({'sets':{'parts':sorted(lib.parts),'colors':sorted(lib.colors),
 'primitives':primitives,'excludedPrimitiveNames':excluded},
 'modules':modules,'notices':notices,'pythonVersion':list(sys.version_info[:3]),'index':index},
 sort_keys=True))
"""

CORRUPTION = r"""
import copy, json, subprocess, sys, tempfile
from pathlib import Path
sys.path.insert(0,'/app')
from renderer import ldraw_index as idx
root=Path('/opt/ldraw')
raw=(root/idx.INDEX_NAME).read_bytes()
value=idx.read_index(root)
def reject(name,data,pin):
    try: idx.decode(data,pin)
    except (ValueError,TypeError): return name
    raise AssertionError('Accepted malformed index: '+name)
results=[reject('truncated',raw[:-1],idx.sha(raw)),
         reject('oversize',b' '* (idx.MAX_INDEX_BYTES+1),'0'*64),
         reject('checksum',raw,'0'*64),
         reject('noncanonical',raw+b' ',idx.sha(raw+b' '))]
for name,key,change in [
    ('schema','schemaVersion',2),('bool-schema','schemaVersion',True),
    ('source','sourceSha256','0'*64),('core','coreSha256','0'*64),
    ('parts','parts',value['parts'][:-1]),
    ('colors','colors',value['colors'][:-1]),
    ('duplicate','parts',value['parts']+[value['parts'][0]]),
    ('order','primitives',list(reversed(value['primitives']))),
    ('unsafe-primitive','primitives',['../outside.dat']),
    ('overlap','excludedPrimitiveNames',[value['parts'][0]])]:
    other=copy.deepcopy(value); other[key]=change
    altered=idx.canonical(other)
    results.append(reject(name,altered,idx.sha(altered)))
# Actual production CLI must fail closed with the separately baked pin, even
# for a structurally valid but modified index. No silent full-library fallback.
with tempfile.TemporaryDirectory() as folder:
    model=b'1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n'
    p=Path(folder)/idx.INDEX_NAME
    for name,data in [('missing-file',None),('corrupt-file',raw[:-1]),
                      ('wrong-version-file',idx.canonical({**value,'schemaVersion':2}))]:
        if data is not None: p.write_bytes(data)
        r=subprocess.run(['/usr/bin/python3','-I','-B','/app/renderer/inspect_upload.py',folder],
                         input=model,capture_output=True,timeout=15)
        assert r.returncode==2 and json.loads(r.stdout)=={'code':'RENDER_FAILED'},(name,r.returncode)
        results.append(name)
print(json.dumps(results))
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
    old,new=inventories
    for key in ("sets","modules","notices","pythonVersion"):
        assert old[key]==new[key],("Index equivalence mismatch",key)
    assert old["index"] is None and new["index"]["bytes"]<2*1024*1024
    assert len(new["sets"]["parts"])==25235 and len(new["sets"]["colors"])==322
    bad=run(IMAGES[1],["-c",CORRUPTION],timeout=90)
    assert bad.returncode==0,(bad.returncode,bad.stderr[:500])
    corruption=json.loads(bad.stdout)
    assert len(corruption)==17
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
    inventory=inventories[1]
    sets={k:{"count":len(v),"sha256":hashlib.sha256(json.dumps(v).encode()).hexdigest()}
          for k,v in inventory["sets"].items()}
    report={"status":"PASS","sets":sets,"index":inventory["index"],"notices":inventory["notices"],
            "modules":inventory["modules"],"pythonVersion":inventory["pythonVersion"],
            "fixtures":results,"corruptionCases":corruption,
            "images":{i:sp.check_output(["docker","image","inspect",i,"--format","{{.Id}}"],text=True).strip() for i in IMAGES}}
    (OUT/"api-preflight-equivalence.json").write_text(json.dumps(report,indent=2,sort_keys=True)+"\n")
    print("API_INDEX_EQUIVALENCE "+json.dumps({"fixtures":len(results),"corruptionCases":len(corruption),
          "sets":sets,"index":inventory["index"],"noticeCount":len(inventory["notices"])},sort_keys=True))

if __name__=="__main__":
    main()
