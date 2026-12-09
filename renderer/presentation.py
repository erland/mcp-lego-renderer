"""Optional PDF placement guides, using validated physical Ref objects only.

The default guide retains the resolved colours of new parts. Only the earlier
parts are recoloured. Orange is an explicitly labelled last-resort schematic.
"""
from collections import Counter
from dataclasses import replace
from .core import ModelError, mul

GUIDE_LIGHT = 71  # official light bluish gray
GUIDE_DARK = 72   # official dark bluish gray
GUIDE_ORANGE = 25
OPPOSITE = (-1.,0.,0.,0.,1.,0.,0.,0.,-1.)  # 180 degrees about model Y


def placement_variants(event, previous, colors):
    """Return neutral, actual-new-colour and optional orange copies.

    Match full immutable Ref placements with multiplicity within the same
    instance. Never use icon-local Added.parts as installed coordinates.
    Choose a darker neutral for light grey/white additions when available;
    prefer a neutral code not present among the new parts. This heuristic
    does not claim perceptual contrast for every material or fixed colour.
    """
    before = Counter(previous)
    current = Counter(event.cumulative)
    if before-current:
        return None
    added = current-before
    if sum(added.values()) != sum(len(a.parts) for a in event.added):
        return None
    if not before or not added:
        return None
    new_colors = {p.color for p in added}
    preferred = (GUIDE_DARK, GUIDE_LIGHT) if new_colors & {7, 15, GUIDE_LIGHT} else (GUIDE_LIGHT, GUIDE_DARK)
    available = [c for c in preferred if c in colors]
    if not available:
        return None
    grey = next((c for c in available if c not in new_colors), available[0])
    neutral, actual, orange = [], [], []
    for part in event.cumulative:
        is_old = before[part] > 0
        if is_old:
            before[part] -= 1
        neutral.append(replace(part, color=grey))
        actual.append(replace(part, color=grey) if is_old else part)
        orange.append(replace(part, color=grey if is_old else GUIDE_ORANGE))
    return tuple(neutral), tuple(actual), tuple(orange) if GUIDE_ORANGE in colors else None


def visible_change(neutral, highlighted):
    """Colour-response check only, not a visibility mask or contrast metric.

    Both images use the same complete geometry and camera. Never overlay
    separately auto-fitted parts or infer an installed placement from pixels.
    """
    from PIL import Image, ImageChops
    with Image.open(neutral) as a, Image.open(highlighted) as b:
        if a.size != b.size:
            return False
        return ImageChops.difference(a.convert("RGB"), b.convert("RGB")).getbbox() is not None


def placement_guide(event, previous, backend):
    """Return (image, camera label, mode), preferring actual new-part colours.

    At most six optional requests across two cameras; reuse the neutral
    renders for the orange fallback. RESOURCE_LIMIT stops further optional
    work at the caller. The mandatory actual-colour image is never changed.
    """
    lib = getattr(backend, "library", None)
    if lib is None:
        return None, "Placement guide unavailable", None
    variants = placement_variants(event, previous, lib.colors)
    if variants is None:
        return None, "Placement guide unavailable", None
    neutral, actual, orange = variants
    compared = []
    try:
        for view, label in ((event.view, "Same view"),
                            (mul(event.view, OPPOSITE), "Opposite view")):
            reference = backend.render(neutral, view)
            guide = backend.render(actual, view)
            if visible_change(reference, guide):
                return guide, label, "actual"
            compared.append((reference, view, label))
        # Never choose orange over a responsive actual-colour guide.
        if orange is not None and orange != actual:
            for reference, view, label in compared:
                guide = backend.render(orange, view)
                if visible_change(reference, guide):
                    return guide, label, "orange"
    except ModelError as exc:
        if exc.code != "RENDER_FAILED":
            raise
        return None, "Placement guide unavailable", None
    return None, "New placement may be hidden", None
