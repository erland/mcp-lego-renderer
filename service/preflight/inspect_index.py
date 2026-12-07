"""Fixed local preflight: no rendering, no untrusted paths or renderer flags."""
import json
import resource
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from renderer.core import Limits, ModelError, preflight
from renderer.ldraw_index import load

def main():
    for key,value in ((resource.RLIMIT_CPU,10),(resource.RLIMIT_AS,512*1024*1024),
                      (resource.RLIMIT_NOFILE,64),(resource.RLIMIT_CORE,0)):
        _,hard=resource.getrlimit(key)
        cap=min(value,hard) if hard!=resource.RLIM_INFINITY else value
        resource.setrlimit(key,(cap,cap))
    try:
        data=sys.stdin.buffer.read(Limits().bytes+1)
        if len(data)>Limits().bytes: raise ModelError("RESOURCE_LIMIT","input bytes")
        model=preflight(data,load(sys.argv[1]))
        print(json.dumps({"sha256":model.source_sha256,"parts":len(model.parts),"steps":len(model.events),"hasSequence":model.has_sequence}))
        return 0
    except ModelError as e:
        print(json.dumps({"code":e.code}))
        return 2
    except MemoryError:
        print(json.dumps({"code":"RESOURCE_LIMIT"}))
        return 2
    except Exception:
        print(json.dumps({"code":"RENDER_FAILED"}))
        return 2
if __name__=="__main__":
    sys.exit(main())
