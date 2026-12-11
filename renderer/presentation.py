"""Single-view PDF highlighting on trusted, validated physical placements."""
from collections import Counter
from dataclasses import replace
import re
from .core import ModelError, snapshot, DEFAULT_VIEW, I
from .part_bounds import PartBounds

MARKER = "#FF00FF"
EDGE_THICKNESS = 2
MARKERS = frozenset((MARKER, "#FFD700", "#00C8E8"))

def new_indices(event, previous):
    """Match full immutable refs, with multiplicity, within one instance."""
    before = Counter(previous)
    current = Counter(event.cumulative)
    if not before or before-current:
        return ()
    added = current-before
    if sum(added.values()) != sum(len(a.parts) for a in event.added):
        return ()
    indices = []
    for i, part in enumerate(event.cumulative):
        if before[part]:
            before[part] -= 1
        else:
            indices.append(i)
    return tuple(indices)

def colour_definitions(library):
    # Trusted pinned official library only, not input MPD metadata.
    result = {}
    for line in (library.root/"LDConfig.ldr").read_text(encoding="utf-8-sig").splitlines():
        m = re.match(r"^0\s+!COLOUR\s+\S+\s+CODE\s+(\d+)\s+(VALUE\s+#[0-9A-Fa-f]{6}\s+EDGE\s+(?:#[0-9A-Fa-f]{6}|\d+))(.*)$", line, re.I)
        if m:
            result[int(m[1])] = (m[2], m[3])
    return result

# Only the reviewed official shortcut, not arbitrary library-file expansion.
# 4624c01 has two coincident identity placements: inherited rim and fixed
# rubber-black tyre. Check this exact contract before using it for highlighting.
WHEEL_SHORTCUT = "4624c01.dat"
WHEEL_COMPONENTS = frozenset(((16,"4624.dat"),(256,"3641.dat")))

def expand_marked_wheel(part, library):
    try:
        lines=(library.root/"parts"/WHEEL_SHORTCUT).read_text(encoding="utf-8-sig").splitlines()
        children=[]
        for line in lines:
            fields=line.split()
            if not fields or fields[0]=="0":
                continue
            if (len(fields)!=15 or fields[0]!="1" or
                tuple(map(float,fields[2:14]))!=(0.,0.,0.)+I):
                raise ValueError("unexpected wheel shortcut geometry")
            children.append((int(fields[1]),fields[14]))
        if len(children)!=2 or frozenset(children)!=WHEEL_COMPONENTS or any(
                n not in library.parts for _,n in children):
            raise ValueError("unexpected wheel shortcut components")
    except (OSError,ValueError) as exc:
        raise ModelError("RENDER_FAILED","reviewed wheel shortcut unavailable") from exc
    return tuple(replace(part,name=n,color=part.color if c==16 else c)
                 for c,n in children)

def instruction_view(event, previous, bounds=None, previous_view=DEFAULT_VIEW):
    """Explicit ROTSTEP is authoritative; automatic choice only in PDF."""
    if event.explicit_view or event.view!=DEFAULT_VIEW or not previous or bounds is None:
        return event.view
    indices=new_indices(event,previous)
    return bounds.choose(event.cumulative,indices,previous_view) if indices else event.view

def presentation_events(events,library):
    """Choose one view per event, with continuity local to each instance."""
    bounds=PartBounds(library) if library is not None else None
    prior={}; previous_views={}
    selected=[]
    for event in events:
        view=instruction_view(event,prior.get(event.instance,()),bounds,
                              previous_views.get(event.instance,DEFAULT_VIEW))
        prior[event.instance]=event.cumulative
        previous_views[event.instance]=view
        selected.append(replace(event,view=view) if view!=event.view else event)
    return tuple(selected)

def marked_snapshot(parts, indices, library, definitions, marker):
    """Generate private aliases with unchanged VALUE and material suffix."""
    if marker not in MARKERS or not indices or tuple(sorted(set(indices))) != indices or any(
        type(i) is not int or i<0 or i>=len(parts) for i in indices
    ):
        raise ModelError("INVALID_MODEL", "invalid internal highlighting request")
    # Render-only expansion of selected wheels; neither old wheels nor
    # validated model/BOM/events are expanded. Both child colours get aliases.
    selected = set(indices)
    expanded=[]
    new_indices_set=set()
    for i,part in enumerate(parts):
        if i in selected:
            children=expand_marked_wheel(part,library) if part.name==WHEEL_SHORTCUT else (part,)
            new_indices_set.update(range(len(expanded),len(expanded)+len(children)))
            expanded.extend(children)
        else:
            expanded.append(part)
    parts=tuple(expanded)
    selected=new_indices_set
    colours = sorted({parts[i].color for i in selected})
    available = [i for i in range(11000,12000) if i not in library.colors]
    if len(colours)>len(available) or any(c not in definitions for c in colours):
        raise ModelError("RENDER_FAILED", "highlight colour definition unavailable")
    aliases = dict(zip(colours,available))
    header = []
    for c, alias in aliases.items():
        value_edge,suffix = definitions[c]
        edge = re.sub(r"(EDGE\s+)(?:#[0-9A-Fa-f]{6}|\d+)", lambda m:m[1]+marker, value_edge, flags=re.I)
        header.append(f"0 !COLOUR Step_{c} CODE {alias} {edge}{suffix}")
    refs = tuple(replace(p,color=aliases[p.color]) if i in selected else p for i,p in enumerate(parts))
    first,rest = snapshot(refs).split(b"\n",1)
    return first+b"\n"+b"".join((s+"\n").encode("ascii") for s in header)+rest

def marker_response(original, marked, marker=MARKER):
    """Count newly visible exact marker pixels, not a placement/visibility proof."""
    from PIL import Image, ImageChops
    rgb = tuple(bytes.fromhex(marker[1:]))
    with Image.open(original) as a, Image.open(marked) as b:
        if a.size != b.size:
            return 0
        # Compare actual pixels, not independently zoomed geometry.
        def mask(im):
            channels = im.convert("RGB").split()
            masks = [ch.point([255 if i==v else 0 for i in range(256)]) for ch,v in zip(channels,rgb)]
            return ImageChops.multiply(ImageChops.multiply(masks[0],masks[1]),masks[2])
        return ImageChops.subtract(mask(b),mask(a)).histogram()[255]

def highlighted_view(event, previous, backend, original):
    """One optional render, same camera; never sacrifice mandatory fallback."""
    indices = new_indices(event,previous)
    if not indices:
        return original,"New-part marking unavailable"
    try:
        if not hasattr(backend,"render_marked"):
            return original,"New-part marking unavailable"
        candidate = backend.render_marked(event.cumulative,indices,event.view)
        if marker_response(original,candidate):
            return candidate,"New parts: magenta edges"
        return original,"New-part marking not visible in this view"
    except ModelError as exc:
        if exc.code!="RENDER_FAILED":
            raise
        return original,"New-part marking unavailable"
