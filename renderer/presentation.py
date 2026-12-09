"""Single-view PDF highlighting on trusted, validated physical placements."""
from collections import Counter
from dataclasses import replace
import re
from .core import ModelError, snapshot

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

def marked_snapshot(parts, indices, library, definitions, marker):
    """Generate private aliases with unchanged VALUE and material suffix."""
    if marker not in MARKERS or not indices or tuple(sorted(set(indices))) != indices or any(
        type(i) is not int or i<0 or i>=len(parts) for i in indices
    ):
        raise ModelError("INVALID_MODEL", "invalid internal highlighting request")
    selected = set(indices)
    colours = sorted({parts[i].color for i in indices})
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
