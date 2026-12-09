"""Optional PDF placement guides. Never modify model geometry or original colours.

Only typed, validated physical Ref objects enter the renderer. The guide is a
schematic second image, not the actual-colour view or a new build step.
"""
from collections import Counter
from dataclasses import replace
from .core import ModelError, mul

GUIDE_OLD = 71  # official light bluish gray
GUIDE_NEW = 25  # official orange
OPPOSITE = (-1.,0.,0.,0.,1.,0.,0.,0.,-1.)  # 180 degrees about model Y


def placement_variants(event, previous):
    """Same local instance and exact full placements, including multiplicity.

    Return neutral and highlighted copies only for a valid partial addition.
    Original Ref objects are immutable; icon-local Added.parts is not used as
    placed geometry. Coincident repeated parts remain distinct multiset entries.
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
    neutral, highlighted = [], []
    for part in event.cumulative:
        is_old = before[part] > 0
        if is_old:
            before[part] -= 1
        neutral.append(replace(part, color=GUIDE_OLD))
        highlighted.append(replace(part, color=GUIDE_OLD if is_old else GUIDE_NEW))
    return tuple(neutral), tuple(highlighted)


def visible_change(neutral, highlighted):
    """Compare two actual renders of identical geometry, camera and framing.

    This is only a colour-response check, not a visibility/occlusion mask.
    Never overlay separately auto-fitted geometry or infer placement from pixels.
    """
    from PIL import Image, ImageChops
    with Image.open(neutral) as a, Image.open(highlighted) as b:
        if a.size != b.size:
            return False
        return ImageChops.difference(a.convert("RGB"), b.convert("RGB")).getbbox() is not None


def placement_guide(event, previous, backend):
    """At most four optional render requests; original camera always preferred.

    Return (image, label), or (None, explicit fallback). RESOURCE_LIMIT is
    propagated to the optional-pass caller so it stops further work.
    """
    variants = placement_variants(event, previous)
    if variants is None:
        return None, "Placement guide unavailable"
    lib = getattr(backend, "library", None)
    if lib is None or not {GUIDE_OLD, GUIDE_NEW} <= lib.colors:
        return None, "Placement guide unavailable"
    neutral, highlighted = variants
    for view, label in ((event.view, "Same view"),
                        (mul(event.view, OPPOSITE), "Opposite view")):
        try:
            a = backend.render(neutral, view)
            b = backend.render(highlighted, view)
            if visible_change(a, b):
                return b, label
        except ModelError as exc:
            if exc.code == "RESOURCE_LIMIT":
                raise
            if exc.code != "RENDER_FAILED":
                raise
            return None, "Placement guide unavailable"
    return None, "New placement may be hidden"
