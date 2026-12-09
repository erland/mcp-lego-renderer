"""REV1: test-only experiment with real production LDView, no user input."""
from collections import Counter
from dataclasses import replace
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
from unittest.mock import patch

from PIL import Image, ImageChops, ImageDraw
from renderer import Library, preflight
from renderer.adapters import LDView
from renderer.core import Ref, DEFAULT_VIEW, snapshot, euler

ROOT = Path(__file__).resolve().parents[2]
SIZE = (1000, 800)
MARKER = "#FF00FF"

def definitions(lib):
    result = {}
    for line in (lib.root / "LDConfig.ldr").read_text(encoding="utf-8-sig").splitlines():
        m = re.match(r"^0\s+!COLOUR\s+\S+\s+CODE\s+(\d+)\s+(VALUE\s+#[0-9A-Fa-f]{6}\s+EDGE\s+(?:#[0-9A-Fa-f]{6}|\d+))(.*)$", line, re.I)
        if m:
            result[int(m[1])] = (m[2], m[3])
    return result

def variants(parts, before, lib, defs):
    remaining = Counter(before)
    assert not remaining - Counter(parts)
    colours = sorted({p.color for p in (Counter(parts)-remaining)})
    # Avoid official codes and the direct-colour range.
    available = (i for i in range(11000, 12000) if i not in lib.colors)
    aliases = {c: next(available) for c in colours}
    normal, marked = [], []
    for c, alias in aliases.items():
        value_edge, suffix = defs[c]
        prefix = f"0 !COLOUR Rev1_{c} CODE {alias} "
        normal.append(prefix + value_edge + suffix)
        marked.append(prefix + re.sub(r"(EDGE\s+)(?:#[0-9A-Fa-f]{6}|\d+)", lambda m: m[1]+MARKER, value_edge, flags=re.I) + suffix)
    cloned = []
    for p in parts:
        if remaining[p]:
            remaining[p] -= 1
            cloned.append(p)
        else:
            cloned.append(replace(p, color=aliases[p.color]))
    return tuple(cloned), normal, marked

def render(backend, parts, view, header, mode, target):
    # Reuse the production adapter, including PNG validation, framing,
    # resource bounds and private temp dirs. Only this test injects trusted
    # generated !COLOUR and explicit edge settings; production code unchanged.
    real_run = subprocess.run
    def run(cmd, *args, **kwargs):
        assert cmd[:3] == ["xvfb-run", "-a", "/usr/bin/LDView"]
        flags = [] if mode == "default" else [
            "-ShowHighlightLines="+("1" if mode == "on" else "0"),
            "-BlackHighlights=0", "-ConditionalHighlights=1",
        ]
        return real_run(cmd + flags, *args, **kwargs)
    def source(refs):
        data = snapshot(refs)
        first, rest = data.split(b"\n", 1)
        return first+b"\n"+b"".join((s+"\n").encode("ascii") for s in header)+rest
    with patch("renderer.adapters.snapshot", source), patch("renderer.adapters.subprocess.run", run):
        path = backend.render(parts, view, SIZE)
    shutil.copyfile(path, target)
    return target

def compare(a, b):
    with Image.open(a) as aa, Image.open(b) as bb:
        delta = ImageChops.difference(aa.convert("RGB"), bb.convert("RGB"))
        mask = ImageChops.lighter(ImageChops.lighter(*delta.split()[:2]), delta.split()[2])
        return {"changed_pixels": SIZE[0]*SIZE[1]-mask.histogram()[0], "bbox": mask.getbbox()}

def main(out):
    out.mkdir(parents=True, exist_ok=True)
    lib = Library.load("/opt/ldraw")
    defs = definitions(lib)
    # Isolated pairs make unwanted changes on earlier pieces easy to see.
    cases = []
    for c, label in [(4,"red"), (0,"black"), (15,"white"), (14,"yellow"),
                     (47,"transparent-clear"), (80,"metallic-silver")]:
        old = Ref("3003.dat", c, (-100,0,0))
        new = Ref("3003.dat", c, (100,0,0))
        cases.append((label, (old,new), (old,), euler(20,0,0), True))
    old = Ref("3003.dat", 4, (-40,0,0))
    cases.append(("adjacent", (old, Ref("3003.dat",4),Ref("3003.dat",4,(40,0,0))),
                  (old,), DEFAULT_VIEW, False))
    source = (ROOT / "tests/core/instruction-presentation.mpd").read_bytes()
    model = preflight(source, lib)
    previous = {}
    for event in model.events:
        before = previous.get(event.instance, ())
        if not event.instance and event.number == 3:
            assert len(event.cumulative)-len(before) == 6
            cases.append(("nested-mount", event.cumulative, before, event.view, False))
        previous[event.instance] = event.cumulative
    assert len(cases) == 8
    backends = {m: LDView(lib, out/("cache-"+m)) for m in ("default","on","off")}
    results = []
    sheet = Image.new("RGB", (900, len(cases)*220), "white")
    draw = ImageDraw.Draw(sheet)
    for row,(label,parts,before,view,separate) in enumerate(cases):
        assert all(p.color in defs and p.name in lib.parts for p in parts)
        clone, normal, marked = variants(parts, before, lib, defs)
        assert tuple((p.name,p.pos,p.matrix) for p in parts) == tuple((p.name,p.pos,p.matrix) for p in clone)
        assert sum(Counter(parts)[p]-Counter(before)[p] for p in set(parts)) == len(parts)-len(before)
        def run(name, refs, header, mode):
            return render(backends[mode], refs, view, header, mode, out/f"{label}-{name}.png")
        default = run("production-default", parts, [], "default")
        original = run("edges-original", parts, [], "on")
        control = run("edges-clone", clone, normal, "on")
        highlighted = run("edges-marked", clone, marked, "on")
        noedge = run("faces-original", parts, [], "off")
        noedge_clone = run("faces-clone", clone, normal, "off")
        noedge_marked = run("faces-marked", clone, marked, "off")
        d = compare(control, highlighted)
        box = d["bbox"]
        # For separated symmetric pairs a change confined to one half
        # is necessary, but visual review must identify the correct half.
        localized = not separate or bool(box and (box[2] <= SIZE[0]//2 or box[0] >= SIZE[0]//2))
        checks = {
            "clone_edges_identical": compare(original,control)["changed_pixels"] == 0,
            "clone_faces_identical": compare(noedge,noedge_clone)["changed_pixels"] == 0,
            "marked_faces_identical": compare(noedge,noedge_marked)["changed_pixels"] == 0,
            "edge_response": d["changed_pixels"] > 0,
            "localized_if_separated": localized,
        }
        with Image.open(highlighted) as im:
            marker_pixels = sum(1 for r,g,b in im.convert("RGB").getdata() if r>200 and b>200 and g<80)
        checks["marker_colour_present"] = marker_pixels > 0
        results.append({"case":label, "new_physical":len(parts)-len(before), "definitions":marked,
                        "checks":checks, "edge_diff":d, "marker_pixels":marker_pixels,
                        "sha256":{p.name:sha256(p.read_bytes()).hexdigest() for p in
                                  (default,original,control,highlighted,noedge,noedge_clone,noedge_marked)}})
        for col,(title,path) in enumerate([("Production default",default),("Edges original",original),("Edges marked",highlighted)]):
            x,y=col*300,row*220
            draw.text((x+5,y+5),label+" | "+title,fill="black")
            with Image.open(path) as im:
                im.thumbnail((300,195))
                sheet.paste(im,(x+(300-im.width)//2,y+22))
    sheet.save(out/"comparison.png")
    assert (ROOT / "tests/core/instruction-presentation.mpd").read_bytes() == source
    supported = all(all(r["checks"].values()) for r in results)
    report = {"experiment":"CHANGE-002B-REV1","status":"CANDIDATE_VISUAL_REVIEW_PENDING" if supported else "LIMITATION_FOUND_REVIEW_REQUIRED",
              "marker":MARKER,"cases":results,"renders":{m:len(b.records) for m,b in backends.items()},
              "note":"Experiment completed is not feasibility PASS. No visibility or material guarantee beyond tested pixels; visual review required."}
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("EDGE_COLOUR_REV1 "+json.dumps({**report,"cases":[{k:v for k,v in r.items() if k!="sha256"} for r in results]},sort_keys=True))

if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
