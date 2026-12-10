"""Conservative PDF-only inline subassemblies, using existing exact groups."""
from collections import defaultdict
from reportlab.pdfbase.pdfmetrics import stringWidth

MAX_CALLOUT_PARTS=6
MAX_CALLOUT_STEPS=3
CALLOUT_LABEL_WIDTH=145

def plan_callouts(planned,instance_ids,totals,label_fits):
    """Return {parent event index: tuple of local event indices}.

    A group can move into its unique installation page only if its entire
    representative sequence immediately precedes that installation, it has
    no children, and the global total equals quantity per parent * parent
    copies. Mixed installs and reused-at-different-steps groups remain
    separate. No original event, mount ID, quantity or render is mutated.
    """
    sequences=defaultdict(list)
    installs=defaultdict(list)
    for i,(event,chunks) in enumerate(planned):
        if event.instance:
            sequences[instance_ids[event.instance]].append(i)
        for chunk in chunks:
            for (_,_,_,mount),qty in chunk:
                if mount is not None:
                    installs[mount].append((i,qty))
    result={}
    for group,indices in sequences.items():
        if not 1<=len(indices)<=MAX_CALLOUT_STEPS or len(installs[group])!=1:
            continue
        parent,qty=installs[group][0]
        if indices!=list(range(parent-len(indices),parent)):
            continue
        parent_event,parent_chunks=planned[parent]
        if len(parent_chunks)!=1 or len(parent_chunks[0])!=1:
            continue
        parent_copies=totals[instance_ids[parent_event.instance]] if parent_event.instance else 1
        if qty*parent_copies!=totals[group]:
            continue
        if not 2<=len(planned[indices[-1]][0].cumulative)<=MAX_CALLOUT_PARTS:
            continue
        # A single physical part kind per local step, one unwrapped label.
        # This is deliberately stricter than the general step panel layout.
        eligible=True
        for i in indices:
            _,chunks=planned[i]
            if len(chunks)!=1 or len(chunks[0])!=1:
                eligible=False
                break
            (name,colour,parts,mount),count=chunks[0][0]
            if mount is not None or len(parts)!=1 or not label_fits(name,colour,count):
                eligible=False
                break
        if eligible:
            result[parent]=tuple(indices)
    return result

def visible_indices(planned,callouts):
    hidden={i for indices in callouts.values() for i in indices}
    return tuple(i for i in range(len(planned)) if i not in hidden)

def callout_warning_lines(warning,width):
    """Word-wrap the small internal warning catalogue using its actual font."""
    if not warning:
        return ()
    lines=[]
    line=""
    for word in warning.split():
        trial=f"{line} {word}" if line else word
        if line and stringWidth(trial,"Helvetica-Bold",9)>width:
            lines.append(line)
            line=word
        else:
            line=trial
    if line:
        lines.append(line)
    return tuple(lines)
