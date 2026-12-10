"""Independent inspection of real compact A4 PDFs via pinned Poppler."""
from collections import Counter
import re
import subprocess

def command(*args):
    return subprocess.check_output(args,text=True)

def read_pdf(path,expected_pages):
    info=command("pdfinfo","-f","1","-l",str(expected_pages),str(path))
    assert re.search(rf"^Pages:\s+{expected_pages}$",info,re.M),info
    sizes=re.findall(r"^Page\s+\d+ size:\s+([\d.]+) x ([\d.]+) pts",info,re.M)
    assert len(sizes)==expected_pages and all(abs(float(w)-595.276)<0.1 and abs(float(h)-841.89)<0.1 for w,h in sizes)
    text=command("pdftotext","-layout",str(path),"-")
    pages=[p for p in text.split("\f") if p.strip()]
    assert len(pages)==expected_pages
    counts=Counter()
    for line in command("pdfimages","-list",str(path)).splitlines():
        fields=line.split()
        if len(fields)>2 and fields[0].isdigit() and fields[2]=="image":
            counts[int(fields[0])]+=1
    return info,text,pages,counts

def panels(text):
    starts=list(re.finditer(r"(?:Main model|Subassembly \d+) - step \d+",text))
    return [text[m.start():starts[i+1].start() if i+1<len(starts) else len(text)] for i,m in enumerate(starts)]

def names(p):
    return re.findall(r"\b[a-z0-9][a-z0-9_.-]*\.(?:dat|ldr|mpd)\b",p)

def labels(p):
    return [(int(q),kind) for q,kind in re.findall(r"(\d+)x\s*\|\s*(colour \d+|subassembly \d+)",p)]

def verify_inventory(p,bom,physical,count):
    assert "Parts inventory" in p and f"{physical} physical parts" in p
    n=names(p);q=labels(p)
    assert len(n)==len(q)==count==len(bom)
    # Row-major extraction of two-column rows, not a set-only comparison.
    assert [(int(kind.split()[1]),part,qty) for part,(qty,kind) in zip(n,q)]==[(c,n,q) for (c,n),q in sorted(bom.items())]

def verify_copies(text,copies):
    assert ("Build 2 copies total; per copy" in text)==copies
    if copies:
        # Distinguish prominent total from local part quantity labels.
        assert re.search(r" - step \d+\s+2x(?:\s|$)",text),text
