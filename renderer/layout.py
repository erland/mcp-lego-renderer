"""Deterministic A4 page planning; no renderer work or model mutation."""
from reportlab.pdfbase.pdfmetrics import stringWidth

INVENTORY_PER_PAGE=12
COMPACT_MAX_PARTS=18
COMPACT_MAX_ADDITIONS=4

def wrap_label(name,width):
    """Preserve every character of a bounded validated name."""
    lines=[]
    while name:
        n=len(name)
        while n>1 and stringWidth(name[:n],"Helvetica",9)>width:
            n-=1
        lines.append(name[:n])
        name=name[n:]
    return lines

def compact_candidate(event,chunks):
    # Only small physical-part additions of one kind and a single panel.
    # No mount instructions, multi-chunk steps or narrow/wrapped labels.
    if len(chunks)!=1 or len(chunks[0])!=1 or len(event.cumulative)>COMPACT_MAX_PARTS:
        return False
    (name,colour,parts,mount),qty=chunks[0][0]
    return (mount is None and len(parts)==1 and qty<=COMPACT_MAX_ADDITIONS
            and stringWidth(name,"Helvetica",9)<=140)

def plan_pages(planned):
    """Tuples of (event index, chunk index); preserve order and context."""
    pages=[]
    i=0
    while i<len(planned):
        e,chunks=planned[i]
        if i+1<len(planned):
            next_e,next_chunks=planned[i+1]
            if (e.instance==next_e.instance and next_e.number==e.number+1
                    and compact_candidate(e,chunks) and compact_candidate(next_e,next_chunks)):
                pages.append(((i,0),(i+1,0)))
                i+=2
                continue
        pages.extend(((i,j),) for j in range(len(chunks)))
        i+=1
    return tuple(pages)
