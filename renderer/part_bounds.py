"""Small, bounded geometry-envelope reader for PDF camera selection only.

Reads installed official LDraw files, never uploaded subfiles or metadata.
Bounds of transformed child boxes are conservative; visibility is an
orthographic sample estimate, not mesh collision or rendering.
"""
from itertools import product
from math import isfinite
from pathlib import Path, PurePosixPath
from time import monotonic
import re
from .core import mv, euler, DEFAULT_VIEW

# A separate optional-work cap: exhausting it only disables auto camera.
MAX_BYTES = 16*1024*1024
MAX_LINES = 300_000
MAX_PAIRS = 300_000
MAX_DEPTH = 32
# LDView DefaultMatrix maps world to camera; negative camera Z is toward
# the viewer (+Y is down in LDraw). Keep the established default first.
CAMERA_VIEWS = tuple(euler(pitch,yaw,0)
                     for pitch in (30,-30) for yaw in (45,135,225,315)) + (
                         euler(90,0,0),euler(-90,0,0))
# A visible face contributes four equal-area samples. The exact ray/box
# intersection avoids counting an entire overlapping rectangle as hidden.
SAMPLES = (0.25,0.75)
KEEP_WORST = 0.10
KEEP_MEAN = 0.12
EPS = 1e-7

def blocked(point,direction,box):
    """Does the open ray toward the camera intersect the other box?"""
    lo,hi=box
    near=EPS; far=float("inf")
    for p,d,a,b in zip(point,direction,lo,hi):
        if abs(d)<EPS:
            if p<=a+EPS or p>=b-EPS:
                return False
            continue
        t1,t2=(a-p)/d,(b-p)/d
        near=max(near,min(t1,t2)); far=min(far,max(t1,t2))
        if far<=near+EPS:
            return False
    return True

def part_visibility(box,occluders,direction):
    """Fraction of projected box face area estimated visible (0..1)."""
    lo,hi=box
    span=tuple(b-a for a,b in zip(lo,hi))
    visible=total=0.
    for axis,d in enumerate(direction):
        j,k=(i for i in range(3) if i!=axis)
        weight=abs(d)*span[j]*span[k]
        if weight<=EPS:
            continue
        total+=weight
        count=0
        for u,v in product(SAMPLES,repeat=2):
            point=list(lo)
            point[axis]=hi[axis] if d>0 else lo[axis]
            point[j]+=u*span[j]; point[k]+=v*span[k]
            if not any(blocked(point,direction,other) for other in occluders):
                count+=1
        visible+=weight*count/4
    if total<=EPS:
        raise ValueError("degenerate camera envelope")
    return visible/total

def visibility_score(boxes,indices,view):
    # All other placements occlude, including the other newly added parts.
    # Every new physical placement gets equal weight, not equal pixel area.
    direction=tuple(-x for x in view[6:9])
    values=tuple(part_visibility(boxes[i],boxes[:i]+boxes[i+1:],direction)
                 for i in indices)
    return (round(min(values),6),round(sum(values)/len(values),6))

def prefer_view(scores,previous):
    """Prefer a near-best oblique view, then local continuity.

    Straight vertical views can reveal both sides, but flatten height and
    make shape harder to read. Keep them only when oblique views fall
    outside the same visibility tolerances. Never chain tolerances.
    """
    best=max(scores,key=scores.get)
    worst,mean=scores[best]
    eligible=[view for view,(p,q) in scores.items()
              if p>=worst-KEEP_WORST and q>=mean-KEEP_MEAN]
    oblique=[view for view in eligible if view in CAMERA_VIEWS[:8]]
    eligible=oblique or eligible
    if previous in eligible:
        return previous
    return max(eligible,key=scores.get)


def union(boxes):
    return (tuple(min(b[0][i] for b in boxes) for i in range(3)),
            tuple(max(b[1][i] for b in boxes) for i in range(3)))

def transformed(box,matrix,pos):
    points=[tuple(x+y for x,y in zip(mv(matrix,p),pos))
            for p in product(*(tuple((box[0][i],box[1][i])) for i in range(3)))]
    if not all(isfinite(x) and abs(x)<=1e9 for p in points for x in p):
        raise ValueError("invalid envelope")
    return (tuple(min(p[i] for p in points) for i in range(3)),
            tuple(max(p[i] for p in points) for i in range(3)))

class PartBounds:
    def __init__(self, library, *, seconds=5):
        self.root=Path(library.root).resolve()
        self.parts=library.parts
        self.bytes=MAX_BYTES
        self.lines=MAX_LINES
        self.pairs=MAX_PAIRS
        self.deadline=monotonic()+seconds
        self.cache={}
        self.placed={}
        self.exhausted=False

    def _check(self):
        if self.exhausted or self.bytes<0 or self.lines<0 or self.pairs<0 or monotonic()>self.deadline:
            self.exhausted=True
            raise ValueError("camera geometry budget")

    def _resolve(self, name):
        name=name.replace("\\","/").lower()
        rel=PurePosixPath(name)
        if (rel.is_absolute() or not re.fullmatch(r"[a-z0-9][a-z0-9_. /-]*\.dat",name)
                or ".." in rel.parts or "." in rel.parts):
            raise ValueError("unsafe library reference")
        # Standard LDraw library resolution: subparts in parts/s, primitives
        # (including 8/48 variants) in p, full parts in parts.
        for folder in ("parts","p"):
            path=(self.root/folder/name).resolve()
            if path.is_relative_to(self.root/folder) and path.is_file():
                return path
        raise ValueError("unavailable library geometry")

    def _local(self,path,active=()):
        self._check()
        if path in active or len(active)>=MAX_DEPTH:
            raise ValueError("library geometry depth")
        if path in self.cache:
            return self.cache[path]
        size=path.stat().st_size
        self.bytes-=size
        self._check()
        with path.open("rb") as f:
            raw=f.read(size+1)
        if len(raw)!=size:
            raise ValueError("library geometry changed")
        rows=raw.decode("utf-8-sig").splitlines()
        self.lines-=len(rows)
        self._check()
        boxes=[]
        for line in rows:
            fields=line.split(maxsplit=14)
            if not fields or fields[0] in ("0","2","5"):
                continue  # comments and edge/control lines are not surfaces
            kind=fields[0]
            if kind=="1" and len(fields)==15:
                nums=tuple(map(float,fields[2:14]))
                if not all(isfinite(x) for x in nums):
                    raise ValueError("nonfinite reference")
                child=self._local(self._resolve(fields[14]),active+(path,))
                if child is not None:
                    boxes.append(transformed(child,nums[3:],nums[:3]))
            elif kind in ("3","4") and len(fields)==(11 if kind=="3" else 14):
                nums=tuple(map(float,fields[2:]))
                if not all(isfinite(x) for x in nums):
                    raise ValueError("nonfinite surface")
                pts=list(zip(nums[::3],nums[1::3],nums[2::3]))
                boxes.append((tuple(min(p[i] for p in pts) for i in range(3)),
                              tuple(max(p[i] for p in pts) for i in range(3))))
            else:
                raise ValueError("unsupported library geometry")
        result=union(boxes) if boxes else None
        self.cache[path]=result
        return result

    def box(self,part):
        self._check()
        key=(part.name,part.pos,part.matrix)
        if key not in self.placed:
            if part.name not in self.parts:
                raise ValueError("unknown part")
            local=self._local(self._resolve(part.name))
            if local is None:
                raise ValueError("empty part geometry")
            self.placed[key]=transformed(local,part.matrix,part.pos)
        return self.placed[key]

    def choose(self,parts,indices,previous=DEFAULT_VIEW):
        """One camera, no trial renders. Budget/failure retains default."""
        try:
            self._check()
            if not indices or len(indices)==len(parts):
                return DEFAULT_VIEW
            # Reserve the complete comparison before evaluating any view.
            # At most 12 ray samples per pair/view; no partial winner.
            work=len(CAMERA_VIEWS)*len(indices)*(len(parts)-1)
            if work>self.pairs:
                self.exhausted=True
                return DEFAULT_VIEW
            self.pairs-=work
            boxes=tuple(self.box(p) for p in parts)
            scores={}
            for view in CAMERA_VIEWS:
                self._check()
                scores[view]=visibility_score(boxes,indices,view)
            self._check()
            return prefer_view(scores,previous)
        except (OSError,ValueError,UnicodeError,OverflowError):
            return DEFAULT_VIEW
