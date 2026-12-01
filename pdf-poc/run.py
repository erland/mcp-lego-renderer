"""DEV-002 fixture-only proof of concept, not a production MPD parser."""
import argparse
from collections import Counter
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time

FIXTURES = Path(__file__).parent / "fixtures"

def parse_fixture(text):
    models = {}
    current = None
    pending = []
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("0 FILE "):
            if current is not None:
                raise ValueError("unclosed model")
            current = line[7:].lower()
            models[current] = []
            pending = []
        elif line == "0 NOFILE":
            if pending:
                models[current].append(pending)
            current = None
        elif current is not None and line.startswith("1 "):
            fields = line.split(maxsplit=14)
            pending.append((int(fields[1]), fields[14].lower()))
        elif current is not None and (line == "0 STEP" or line.startswith("0 ROTSTEP ")):
            if pending:
                models[current].append(pending)
                pending = []
    if not models:
        raise ValueError("invalid fixture")
    root = next(iter(models))
    if len(models[root]) < 2:
        raise ValueError("BUILD_SEQUENCE_REQUIRED")
    def expand(entries, active=()):
        result = Counter()
        for color, name in entries:
            if name in models:
                if name in active:
                    raise ValueError("cycle")
                result.update(expand([p for step in models[name] for p in step], active+(name,)))
            else:
                result[(color,name)] += 1
        return result
    return models, root, expand([p for step in models[root] for p in step])

def manifest():
    source = (FIXTURES / "instructions.mpd").read_text()
    models, root, bom = parse_fixture(source)
    expected = Counter({(1,"3020.dat"):1,(4,"3003.dat"):1,(14,"3004.dat"):2})
    assert bom == expected, bom
    assert [len(x) for x in models[root]] == [1,1,1]
    assert [len(x) for x in models["stack.ldr"]] == [1,1]
    assert "0 ROTSTEP 0 90 0 REL" in source
    try:
        parse_fixture((FIXTURES / "no-steps.mpd").read_text())
    except ValueError as exc:
        assert str(exc) == "BUILD_SEQUENCE_REQUIRED"
    else:
        raise AssertionError("no-step fixture accepted")
    return {"root_steps":3,"submodel_steps":2,"physical_parts":4,
            "bom":[{"color":c,"part":p,"count":n} for (c,p),n in sorted(bom.items())],
            "negative":"BUILD_SEQUENCE_REQUIRED"}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--renderer", choices=["native", "ldview"], required=True)
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    expected = manifest()
    (out/"expected.json").write_text(json.dumps(expected,indent=2))
    with tempfile.TemporaryDirectory(prefix="lpub-") as tmp:
        work = Path(tmp)
        home = work/"home"
        home.mkdir()
        libraries = home / ".local/share/LPub3D Software/lpub3d24/libraries"
        libraries.mkdir(parents=True)
        shutil.copyfile("/opt/official-complete.zip", libraries / "complete.zip")
        runtime = work/"runtime"
        runtime.mkdir(mode=0o700)
        model = work/"instructions.mpd"
        shutil.copyfile(FIXTURES/"instructions.mpd", model)
        env = dict(os.environ, HOME=str(home), XDG_CONFIG_HOME=str(home/".config"),
                   XDG_DATA_HOME=str(home/".local/share"), XDG_RUNTIME_DIR=str(runtime),
                   LDRAWDIR="/opt/ldraw", LPUB3D_DISABLE_UPDATE_CHECK="1",
                   QT_XCB_GL_INTEGRATION="xcb_glx", LANG="C.UTF-8")
        pdf = out/"instructions.pdf"
        pdf.unlink(missing_ok=True)
        cmd = ["xvfb-run","-a","-s","-screen 0 1280x1024x24","/opt/lpub3d/AppRun",
               "--process-export","--export-option","pdf","--preferred-renderer",args.renderer,
               "--output-file",str(pdf),str(model)]
        (out/"command.json").write_text(json.dumps(cmd,indent=2))
        start=time.monotonic()
        with (out/"lpub.log").open("w") as log:
            result = subprocess.run(cmd,cwd=work,env=env,stdout=log,stderr=subprocess.STDOUT,timeout=240)
        print((out/"lpub.log").read_text(errors="replace")[-5000:])
        result.check_returncode()
        elapsed=time.monotonic()-start
        assert pdf.is_file() and pdf.read_bytes().startswith(b"%PDF-"), "No real PDF"
        info=subprocess.check_output(["pdfinfo",str(pdf)],text=True)
        (out/"pdfinfo.txt").write_text(info)
        pages=int(re.search(r"^Pages:\s+(\d+)",info,re.M).group(1))
        assert 5 <= pages <= 12, f"Unexpected pages: {pages}"
        subprocess.run(["pdftotext","-layout",str(pdf),str(out/"instructions.txt")],check=True)
        subprocess.run(["pdfimages","-list",str(pdf)],stdout=(out/"pdfimages.txt").open("w"),check=True)
        subprocess.run(["pdftoppm","-r","85","-png",str(pdf),str(out/"page")],check=True)
        from PIL import Image, ImageChops
        for path in sorted(out.glob("page-*.png")):
            with Image.open(path) as im:
                rgb=im.convert("RGB")
                assert ImageChops.difference(rgb,Image.new("RGB",rgb.size,"white")).getbbox(), path
        report={"status":"AUTOMATED_PASS_VISUAL_REVIEW_PENDING","pages":pages,"renderer":args.renderer,
                "seconds":elapsed,"sha256":hashlib.sha256(pdf.read_bytes()).hexdigest(),"expected":expected}
        (out/"report.json").write_text(json.dumps(report,indent=2))
        print(json.dumps(report,indent=2))

if __name__=="__main__":
    main()
