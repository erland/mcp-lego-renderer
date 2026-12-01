"""Linux worker entrypoint: whole-job timeout and inherited per-process limits."""
import json
import os
import resource
import signal
import subprocess
import sys

def main():
    for key,value in ((resource.RLIMIT_CPU,180),(resource.RLIMIT_FSIZE,32*1024*1024),
                      (resource.RLIMIT_NOFILE,256),(resource.RLIMIT_CORE,0)):
        _,hard=resource.getrlimit(key)
        cap=min(value,hard) if hard!=resource.RLIM_INFINITY else value
        resource.setrlimit(key,(cap,cap))
    env={k:v for k,v in os.environ.items() if k in ("PATH","LANG","LC_ALL","HOME","TMPDIR","LIBGL_ALWAYS_SOFTWARE","LDRAWDIR")}
    env.update(HOME="/tmp",TMPDIR="/tmp",LC_ALL="C.UTF-8",LIBGL_ALWAYS_SOFTWARE="1",PYTHONDONTWRITEBYTECODE="1")
    child=subprocess.Popen([sys.executable,"-m","renderer.cli",*sys.argv[1:]],env=env,start_new_session=True)
    def kill():
        try: os.killpg(child.pid,signal.SIGKILL)
        except ProcessLookupError: pass
        child.wait()
    def stop(signum,frame):
        kill()
        raise SystemExit(128+signum)
    signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
    try:
        rc=child.wait(timeout=360)
    except subprocess.TimeoutExpired:
        kill()
        print(json.dumps({"status":"failed","code":"RESOURCE_LIMIT","reason":"wall_time"}))
        return 3
    if rc<0:
        print(json.dumps({"status":"failed","code":"RESOURCE_LIMIT","reason":"child_signal"}))
        return 3
    return rc
if __name__=="__main__":
    sys.exit(main())
