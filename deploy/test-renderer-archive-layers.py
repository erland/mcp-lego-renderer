#!/usr/bin/env python3
"""Compare actual old/new offline builds from the same locked inputs and base.
The reference is CI-local only; never tagged for publication or Modal.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import sys

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/"worker/output"
NEW="lego-worker:dev004"
OLD="lego-worker-reference:imp001e"
BASE="lego-worker-deps:dev004"
# IMP-003A: same reference recipe, only the APT provenance field changed.
REFERENCE_BLOB="14fd07c8089425e4c6c592a1c207b06f1c871087"
COMMON=["docker","run","--rm","-i","--pull","never","--network","none",
        "--read-only","--cap-drop","ALL","--security-opt","no-new-privileges",
        "--user","10001:10001","--memory","768m","--cpus","2","--pids-limit","128"]

INVENTORY=r"""
import hashlib,json,os,stat,subprocess
from pathlib import Path
def digest(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
def entry(p):
    s=p.lstat()
    row=[str(p),stat.S_IMODE(s.st_mode),s.st_uid,s.st_gid]
    if p.is_symlink(): return row+['link',os.readlink(p)]
    if p.is_dir(): return row+['dir']
    if p.is_file(): return row+['file',s.st_size,digest(p)]
    raise ValueError('Unexpected installed entry')
def inventory(paths):
    rows=[entry(p) for p in sorted(set(paths))]
    return {'entries':len(rows),'files':sum(r[4]=='file' for r in rows),
            'fileBytes':sum(r[5] for r in rows if r[4]=='file'),
            'sha256':hashlib.sha256(json.dumps(rows,ensure_ascii=True,separators=(',',':')).encode()).hexdigest()}
lib=Path('/opt/ldraw')
code=Path('/app/renderer')
package_paths=[Path(s) for s in subprocess.check_output(['dpkg-query','-L','ldview-qt5'],text=True).splitlines()]
assert package_paths and all(p.is_absolute() for p in package_paths)
# dpkg's registered list may contain absent paths (e.g. filtered docs).
# Compare the complete registration and missing-path set, never silently skip.
missing=sorted(str(p) for p in package_paths if not (p.exists() or p.is_symlink()))
present=[p for p in package_paths if p.exists() or p.is_symlink()]
assert present and any(p.name.lower()=='ldview' and p.is_file() and os.access(p,os.X_OK) for p in present)
assert not Path('/tmp/complete.zip').exists() and not Path('/tmp/ldview.deb').exists(), 'Archive path remains in runtime'
print(json.dumps({
 'library':inventory([lib,*lib.rglob('*')]),
 'ldview':inventory(present),
 'ldviewRegisteredPaths':sorted(str(p) for p in package_paths),
 'ldviewMissingPaths':missing,
 'rendererCode':inventory([code,*code.rglob('*')]),
 'provenance':digest(Path('/opt/renderer-provenance.json')),
 'packages':subprocess.check_output(['dpkg-query','-W','-f=${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\n'],text=True).splitlines()
},sort_keys=True))
"""

COMPARE=r"""
import hashlib,json
from pathlib import Path
from PIL import Image
a,b=Path('/candidate'),Path('/reference')
def pixels(p):
    with Image.open(p) as im:
        im=im.convert('RGBA')
        return [list(im.size),hashlib.sha256(im.tobytes()).hexdigest()]
def normalized(m):
    # Per-artifact UUIDs are intentionally random. PDF/PNG serialization may
    # differ; actual file hashes are checked by both original regression runs.
    for x in m['artifacts']:
        x.pop('id')
        if x['media_type'] in ('application/pdf','image/png'):
            x.pop('bytes');x.pop('sha256')
    return m
report=json.loads((a/'report.json').read_text())
assert report==json.loads((b/'report.json').read_text())
counts={'jobs':0,'negativeJobs':0,'png':0,'pdf':0,'pdfPages':0,'csv':0,'json':0,'manifests':0}
for j in report['jobs']:
    n=j['name']
    counts['jobs']+=1
    if 'expected_error' in j:
        assert not (a/n/'result').exists() and not (b/n/'result').exists()
        counts['negativeJobs']+=1
        continue
    aa,bb=a/n/'result',b/n/'result'
    ma,mb=(json.loads((p/'manifest.json').read_text()) for p in (aa,bb))
    assert normalized(ma)==normalized(mb),(n,'manifest')
    counts['manifests']+=1
    assert {p.name for p in aa.iterdir()}=={p.name for p in bb.iterdir()}
    for p in sorted(aa.iterdir()):
        q=bb/p.name
        if p.name=='manifest.json': continue
        if p.suffix=='.png':
            assert pixels(p)==pixels(q),(n,p.name,'pixels')
            counts['png']+=1
        elif p.suffix=='.pdf':
            assert p.name=='instructions.pdf'
            pages=sorted((a/n).glob('page-*.png'))
            assert pages and [x.name for x in pages]==[x.name for x in sorted((b/n).glob('page-*.png'))]
            for page in pages:
                assert pixels(page)==pixels(b/n/page.name),(n,page.name,'PDF page pixels')
                counts['pdfPages']+=1
            assert (a/n/'instructions.txt').read_bytes()==(b/n/'instructions.txt').read_bytes(),(n,'PDF text')
            counts['pdf']+=1
        elif p.suffix in ('.csv','.json'):
            assert p.read_bytes()==q.read_bytes(),(n,p.name)
            counts[p.suffix[1:]]+=1
        else: raise AssertionError('Unknown artifact')
assert counts['pdf']==2 and counts['pdfPages']==15 and counts['csv']==2
assert counts['negativeJobs']==4 and counts['png']>=10 and counts['json']>=10
print(json.dumps(counts,sort_keys=True))
"""

def capture(*args,timeout=180):
    return sp.check_output(args,text=True,timeout=timeout)

def inspect(tag):
    return json.loads(capture("docker","image","inspect",tag))[0]

def inventory(tag):
    return json.loads(capture(*COMMON,"--entrypoint","python3",tag,"-I","-B","-c",INVENTORY))

def main():
    reference=ROOT/"tests/worker/archive-reference.Dockerfile"
    assert capture("git","hash-object",str(reference)).strip()==REFERENCE_BLOB
    candidate=inspect(NEW)
    base=inspect(BASE)
    try:
        # Same base, locked inputs, no network in RUN, same source and ignore.
        sp.run(["docker","build","--network","none","--platform","linux/amd64",
                "-f",str(reference),"-t",OLD,str(ROOT)],check=True,
               env={**os.environ,"DOCKER_BUILDKIT":"1"},timeout=600)
        legacy=inspect(OLD)
        layers=candidate["RootFS"]["Layers"]
        prior=legacy["RootFS"]["Layers"]
        prefix=base["RootFS"]["Layers"]
        assert layers[:len(prefix)]==prior[:len(prefix)]==prefix
        archives=prior[len(prefix):len(prefix)+2]
        assert len(archives)==2 and not set(archives).intersection(layers)
        assert len(prior)-len(layers)==2
        for key in ("User","Entrypoint","Cmd","Env","WorkingDir"):
            assert candidate["Config"][key]==legacy["Config"][key],key
        inputs=[ROOT/"poc/inputs/complete.zip",ROOT/"poc/inputs/ldview-qt5_4.7-ubuntu-24.04.amd64.deb"]
        archive_bytes=sum(p.stat().st_size for p in inputs)
        saved=legacy["Size"]-candidate["Size"]
        assert abs(saved-archive_bytes)<=1024*1024,(saved,archive_bytes)
        a,b=inventory(NEW),inventory(OLD)
        differences=[k for k in a if a[k]!=b.get(k)]
        assert not differences,("Installed content mismatch",differences,
                                a["ldviewMissingPaths"],b["ldviewMissingPaths"])
        print("LDVIEW_REGISTERED_PATHS "+json.dumps({"registered":len(a["ldviewRegisteredPaths"]),
             "missing":a["ldviewMissingPaths"],"installed":a["ldview"]["entries"]},sort_keys=True))
        assert a["library"]["files"]==37815 and a["library"]["fileBytes"]==548392648
        sp.run([sys.executable,str(ROOT/"tests/worker/linux_regression.py"),
                str(OUT/"archive-reference-cli"),OLD],check=True,timeout=900)
        result=json.loads(capture(*COMMON,
            "--mount",f"type=bind,src={OUT/'cli'},dst=/candidate,readonly",
            "--mount",f"type=bind,src={OUT/'archive-reference-cli'},dst=/reference,readonly",
            "--entrypoint","python3",NEW,"-I","-B","-c",COMPARE))
        report={"status":"PASS","revision":capture("git","rev-parse","HEAD").strip(),
                "candidateId":candidate["Id"],"referenceId":legacy["Id"],
                "baseId":base["Id"],"referenceDockerfileBlob":REFERENCE_BLOB,
                "candidateBytes":candidate["Size"],"referenceBytes":legacy["Size"],
                "archiveInputBytes":archive_bytes,"savedBytes":saved,
                "candidateLayers":len(layers),"referenceLayers":len(prior),
                "removedArchiveDiffIds":archives,"inventory":a,"regression":result}
        (OUT/"renderer-archive-equivalence.json").write_text(json.dumps(report,indent=2,sort_keys=True)+"\n")
        print("RENDERER_ARCHIVE_EQUIVALENCE "+json.dumps({k:v for k,v in report.items() if k!="inventory"},sort_keys=True))
    finally:
        sp.run(["docker","image","rm",OLD],check=False)

if __name__=="__main__":
    main()
