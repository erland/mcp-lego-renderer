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

# Literal English LDraw names in the Swedish instructions, independent
# of the production translator and trusted palette parser.
COLOURS={1:"Blue",2:"Green",4:"Red",7:"Light Grey",14:"Yellow",15:"White",72:"Dark Bluish Grey"}
MARKER_LABELS={
    "All shown parts are new":"Alla visade delar är nya",
    "New parts: magenta edges":"Nya delar: magenta kantmarkering",
    "New-part marking not visible in this view":"Kantmarkering syns inte i denna vy",
    "New-part marking unavailable":"Kantmarkering kunde inte visas",
}

def panels(text):
    starts=list(re.finditer(r"(?:Huvudmodell|Delmodell \d+)\s*-\s*Steg\s+\d+",text))
    return [" ".join(text[m.start():starts[i+1].start() if i+1<len(starts) else len(text)].split())
            for i,m in enumerate(starts)]

def names(p):
    # Reconstitute internal .dat identity for the independent BOM oracle.
    assert not re.search(r"\.(?:dat|ldr|mpd)\b",p),p
    return [name+".dat" for name in re.findall(r"\bDel\s+([a-z0-9][a-z0-9_.-]*)\b",p)]

def labels(p):
    result=[]
    pattern=r"(\d+)x\s*\|\s*(Delmodell\s+\d+|[^()\n|]+?\s*\(\d+\))"
    for q,kind in re.findall(pattern,p):
        if kind.startswith("Delmodell"):
            result.append((int(q),"subassembly "+kind.split()[-1]))
        else:
            name,code=re.fullmatch(r"(.+?)\s*\((\d+)\)",kind.strip()).groups()
            code=int(code)
            assert name.strip()==COLOURS[code],(name,code,p)
            result.append((int(q),f"colour {code}"))
    return result

def verify_inventory(p,bom,physical,count):
    assert "Dellista" in p and f"{physical} fysiska delar" in p
    n=names(p);q=labels(p)
    assert len(n)==len(q)==count==len(bom),(p,n,q)
    assert [(int(kind.split()[1]),part,qty) for part,(qty,kind) in zip(n,q)]==[(c,n,q) for (c,n),q in sorted(bom.items())]

def verify_copies(text,copies):
    assert ("Bygg 2 exemplar totalt; per exemplar" in text)==copies
    if copies:
        assert re.search(r" - Steg \d+\s+2x(?:\s|$)",text),text
