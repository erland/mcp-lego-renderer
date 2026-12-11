"""Small, bounded geometry-envelope reader for PDF camera selection only.

Reads installed official LDraw files, never uploaded subfiles or metadata.
Bounds of transformed child boxes are conservative; no mesh collision or
visibility analysis, and no new renderer calls.
"""
from itertools import product
from math import isfinite
from pathlib import Path, PurePosixPath
from time import monotonic
import re
from .core import mv

# A separate optional-work cap: exhausting it only disables auto camera.
MAX_BYTES = 16*1024*1024
MAX_LINES = 300_000
MAX_PAIRS = 300_000
MAX_DEPTH = 32
CONTACT = 4.1  # LDU, allows ordinary 4 LDU stud protrusion and rounding.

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

    def under(self,added,previous):
        """Every new envelope must meet an earlier underside, not a side/top.

        Positive horizontal area, near-touching Y surfaces (stud allowance),
        and a new centre lower than the earlier centre. If a horizontally
        overlapping earlier part touches from the side/below or penetrates
        deeply, the step is ambiguous and retains its default view.
        """
        try:
            self._check()
            if not added or not previous or len(added)*len(previous)>self.pairs:
                return False
            self.pairs-=len(added)*len(previous)
            old=[self.box(p) for p in previous]
            for part in added:
                lo,hi=self.box(part)
                contact=False
                for a,b in old:
                    if any(min(hi[i],b[i])-max(lo[i],a[i])<=0.1 for i in (0,2)):
                        continue
                    if lo[1]>b[1]+CONTACT or a[1]>hi[1]+CONTACT:
                        continue
                    if (abs(lo[1]-b[1])<=CONTACT and
                            lo[1]+hi[1]>a[1]+b[1]+0.1 and hi[1]>b[1]+0.1):
                        contact=True
                    else:
                        return False
                if not contact:
                    return False
            self._check()
            return True
        except (OSError,ValueError,UnicodeError,OverflowError):
            return False
