"""Independent inspection of real compact A4 PDFs via pinned Poppler."""
from collections import Counter
import re
import subprocess
import xml.etree.ElementTree as ET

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
    verify_compact_header_spacing(path,pages)
    return info,text,pages,counts

def verify_compact_header_spacing(path,pages):
    """Check the rendered numeral bounds in every two-panel fixture page."""
    xml=ET.fromstring(command("pdftotext","-bbox",str(path),"-"))
    boxes=xml.findall(".//{*}page")
    assert len(boxes)==len(pages)
    for page_number,(page,box) in enumerate(zip(pages,boxes),1):
        if len(panels(page))!=2:
            continue
        # The bare 30 pt numbers start at x=36, unlike the page footer,
        # copy totals, part quantities or the right-hand group references.
        numbers=[]
        for word in box.findall(".//{*}word"):
            x=float(word.attrib["xMin"])
            y=float(word.attrib["yMin"])
            h=float(word.attrib["yMax"])-y
            if (word.text or "").isdigit() and abs(x-36)<0.1 and h>25:
                numbers.append(y)
        assert len(numbers)==2,(page_number,numbers)
        upper,lower=sorted(numbers)
        # Divider is at y=422 pt from the top of A4. Require at least
        # 5 pt clearance to the numeral's Poppler word box, not merely
        # the absence of a text/image overlap.
        assert lower>=427,(page_number,"compact header too close to divider",lower)
        assert abs(lower-upper-360)<0.1,(page_number,upper,lower)


# Literal English LDraw names in the Swedish instructions, independent
# of the production translator and trusted palette parser.
COLOURS={1:"Blue",2:"Green",4:"Red",7:"Light Grey",14:"Yellow",15:"White",72:"Dark Bluish Grey"}
MARKER_LABELS={
    "New-part marking not visible in this view":"Kantmarkering syns inte i denna vy",
    "New-part marking unavailable":"Kantmarkering kunde inte visas",
}

def verify_marker_note(panel,status):
    # Success states are silent; the renderer still distinguishes them internally.
    for caption in ("Alla visade delar är nya","Nya delar: magenta kantmarkering",
                    "All shown parts are new","New parts: magenta edges"):
        assert caption not in panel,(status,panel)
    for warning,caption in MARKER_LABELS.items():
        assert (caption in panel)==(status==warning),(status,panel)

def panels(text):
    # A header starts with a bare step number, optionally a continuation,
    # copy total or single-copy subassembly reference. Footer and item
    # lines cannot match this grammar. Do not span line boundaries.
    header=r"^[ \t]*\d{1,3}(?:[ \t]+\(\d+/\d+\))?(?:[ \t]+(?:\d+x|Delmodell \d+))?[ \t]*$"
    starts=list(re.finditer(header,text,re.M))
    return ["\n".join(" ".join(line.split()) for line in
                       text[m.start():starts[i+1].start() if i+1<len(starts) else len(text)].splitlines()
                       if line.strip())
            for i,m in enumerate(starts)]

def items(p):
    assert not re.search(r"\.(?:dat|ldr|mpd)\b",p),p
    assert not re.search(r"\bDel\s+[a-z0-9]",p),p
    assert not re.search(r"\b\d+x\s*\|",p),p
    names_to_codes={name:code for code,name in COLOURS.items()}
    colours="|".join(re.escape(name) for name in sorted(names_to_codes,key=len,reverse=True))
    # Item labels in the real fixtures are single-line. A repeated-copy header
    # has Nx and the small Delmodell reference on separate lines; it is not
    # a mounting item.
    pattern=rf"\b(\d+)x[ \t]+(?:Delmodell[ \t]+(\d+)|([a-z0-9][a-z0-9_.-]*)[ \t]+({colours})\b)"
    result=[]
    for qty,mount,name,colour in re.findall(pattern,p):
        if mount:
            result.append((None,int(qty),"subassembly "+mount))
        else:
            result.append((name+".dat",int(qty),f"colour {names_to_codes[colour]}"))
    assert not re.search(rf"(?:{colours})\s*\(\d+\)",p),p
    return result

def verify_groups(p,groups):
    expected=[(None if kind.startswith("subassembly ") else name,qty,kind)
              for name,qty,kind in groups]
    assert items(p)==expected,(p,items(p),expected)

def verify_inventory(p,bom,physical,count):
    assert "Dellista" in p and f"{physical} fysiska delar" in p
    expected=[(name,qty,f"colour {code}") for (code,name),qty in sorted(bom.items())]
    assert len(expected)==count
    assert items(p)==expected,(p,items(p),expected)

def verify_header(p,number,chunk,group_id=None,copies=1):
    lines=p.splitlines()
    expected=str(number)+(" ("+chunk+")" if chunk!="1/1" else "")
    if copies>1:
        expected+=f" {copies}x"
        assert group_id is not None
        assert lines[1]==f"Delmodell {group_id}",(p,group_id)
    elif group_id is not None:
        expected+=f" Delmodell {group_id}"
    assert lines[0]==expected,(p,expected)
    assert "Huvudmodell" not in p and not re.search(r"\bSteg\s+\d+",p)
    assert "Nya delar |" not in p and "delar hittills" not in p
    assert "Bygg 2 exemplar" not in p and "per exemplar" not in p

def verify_callout(panel,group,qty,steps):
    assert f"{qty}x Delmodell {group}" in panel,(group,panel)
    # Local labels have a dot; the top-level header parser must never count them.
    local=[]
    for line in panel.splitlines():
        if re.fullmatch(r"\d+\.(?:\s+\d+\.)*",line):
            local.extend(int(n) for n in re.findall(r"(\d+)\.",line))
    assert local==list(range(1,steps+1)),(panel,local,steps)
