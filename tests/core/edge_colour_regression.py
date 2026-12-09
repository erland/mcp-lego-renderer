"""Real production edge regression; selected style only, no visual experiment."""
import json
from pathlib import Path
import sys
from time import monotonic

from PIL import Image
from renderer import Library
from renderer.adapters import LDView
from renderer.core import Ref, euler
from renderer.presentation import MARKER, EDGE_THICKNESS, colour_definitions, marked_snapshot

def main(out):
    start=monotonic()
    out.mkdir(parents=True,exist_ok=True)
    lib=Library.load("/opt/ldraw")
    defs=colour_definitions(lib)
    backend=LDView(lib,out/"renders")
    assert MARKER=="#FF00FF" and EDGE_THICKNESS==2
    cases=[]
    # Two equal separated bricks, only the right brick is new.
    # Actual production adapter, including material-preserving alias generation.
    for code,label,material in ((0,"black",""),(47,"transparent-clear","ALPHA 128"),
                                (80,"metallic-silver","METAL")):
        parts=(Ref("3003.dat",code,(-100,0,0)),Ref("3003.dat",code,(100,0,0)))
        value_edge,suffix=defs[code]
        assert material in suffix
        content=marked_snapshot(parts,(1,),lib,defs,MARKER).decode("ascii")
        definition=next(line for line in content.splitlines() if line.startswith("0 !COLOUR"))
        assert value_edge.split()[1] in definition and definition.endswith(suffix)
        original=backend.render(parts,euler(20,0,0))
        marked=backend.render_marked(parts,(1,),euler(20,0,0))
        with Image.open(original) as a, Image.open(marked) as b:
            assert a.size==b.size
            width,height=a.size
            # Independent marker-response check. Normal edge thickness may
            # also change old edges; do not claim identical whole old raster.
            positions=[i for i,(p,q) in enumerate(zip(a.convert("RGB").getdata(),
                                                    b.convert("RGB").getdata()))
                       if q==(255,0,255) and p!=q]
            assert positions and all(i%width>=width//2 for i in positions),label
        cases.append({"case":label,"marker_pixels":len(positions),"definition":definition})
    assert len(backend.records)==6
    report={"status":"AUTOMATED_PASS","marker":MARKER,"edge_thickness":EDGE_THICKNESS,
            "unique_renders":len(backend.records),"seconds":round(monotonic()-start,3),
            "cases":cases,"renders":backend.records}
    (out/"report.json").write_text(json.dumps(report,indent=2)+"\n")
    print("EDGE_COLOUR_REGRESSION "+json.dumps({k:v for k,v in report.items() if k!="renders"},sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]).resolve())
