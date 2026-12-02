"""Fixed trusted sandbox helper; no user-supplied paths or shell."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys

FILES={"manifest.json","model.json","model.png","step.png","instructions.pdf","bom.csv"}
def info(path,limit):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        s=os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or not 1<=s.st_size<=limit:
            raise ValueError("invalid file")
        return {"bytes":s.st_size,"sha256":hashlib.file_digest(f,"sha256").hexdigest()}

def main():
    if sys.argv[1:]==["init"]:
        root=Path("/tmp/lego-job")
        if os.geteuid() not in (0,10001):
            raise ValueError("unexpected worker UID")
        root.mkdir(mode=0o755 if os.geteuid()==0 else 0o700)
        (root/"in").mkdir(mode=0o700)
        (root/"out").mkdir(mode=0o700)
        if os.geteuid()==0:
            os.chown(root/"out",10001,10001)
        value={"ready":True}
    elif sys.argv[1:]==["input"]:
        value=info("/tmp/lego-job/in/model.mpd",8*1024*1024)
        os.chmod("/tmp/lego-job/in/model.mpd",0o444)
        os.chmod("/tmp/lego-job/in",0o555)
    elif sys.argv[1:2]==["run"]:
        from .cli import parser
        a=parser().parse_args(sys.argv[2:])
        if a.command not in ("render","step","all") or str(a.input)!="/tmp/lego-job/in/model.mpd" or str(a.output)!="/tmp/lego-job/out/result" or not 128<=a.width<=2048 or not 128<=a.height<=2048 or a.max_output_bytes!=64*1024*1024:
            raise ValueError("invalid invocation")
        if os.geteuid()==0:
            os.setgroups([])
            os.setgid(10001)
            os.setuid(10001)
        if os.geteuid()!=10001 or os.getegid()!=10001:
            raise ValueError("unexpected worker UID")
        os.execv(sys.executable,[sys.executable,"-m","renderer.worker",*sys.argv[2:]])
    elif sys.argv[1:]==["output"]:
        root=Path("/tmp/lego-job/out/result")
        if root.is_symlink() or not root.is_dir():
            raise ValueError("invalid output")
        value={}
        for path in root.iterdir():
            if path.name not in FILES:
                raise ValueError("unexpected file")
            value[path.name]=info(path,65536 if path.name=="manifest.json" else 32*1024*1024)
        if sum(x["bytes"] for x in value.values())>64*1024*1024:
            raise ValueError("quota")
    else:
        raise ValueError("invalid action")
    print(json.dumps(value,separators=(",",":")))
if __name__=="__main__":
    try: main()
    except Exception: sys.exit(2)
