"""Bounded, conservative model-only LDraw dialect. No original text reaches LDView."""
from collections import Counter
from dataclasses import dataclass
from hashlib import sha256
from math import cos, sin, radians, isfinite
from pathlib import Path
import re

I = (1.,0.,0.,0.,1.,0.,0.,0.,1.)
ZERO = (0.,0.,0.)
NAME = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_. -]{0,119}\.(?:ldr|mpd|dat)', re.I|re.ASCII)

class ModelError(ValueError):
    def __init__(self, code, detail):
        self.code = code
        super().__init__(f'{code}: {detail}')

def fail(code, detail):
    raise ModelError(code, detail)

@dataclass(frozen=True)
class Limits:
    bytes: int = 8*1024*1024
    lines: int = 100_000
    models: int = 500
    depth: int = 32
    parts: int = 10_000
    steps: int = 200
    # Bound cumulative snapshot materialization even for small final models.
    snapshot_parts: int = 200_000
    coordinate: float = 1_000_000

@dataclass(frozen=True)
class Library:
    """Trusted, preinstalled official library; never sourced from uploaded input."""
    root: Path
    parts: frozenset
    colors: frozenset

    @classmethod
    def load(cls, root):
        root = Path(root).resolve(strict=True)
        parts = set()
        for p in (root/'parts').iterdir():
            if p.suffix.lower() == '.dat' and p.is_file() and not p.is_symlink():
                # Official filenames are normally lowercase; renderer on Linux is case-sensitive.
                if p.name == p.name.lower() and NAME.fullmatch(p.name) and not (root/'p'/p.name).exists():
                    parts.add(p.name)
        config = (root/'LDConfig.ldr').read_text(encoding='utf-8-sig',errors='strict')
        colors = {int(x) for x in re.findall(r'^0\s+!COLOUR\s+\S+\s+CODE\s+(\d+)\b',config,re.M|re.I)}
        if not parts or 7 not in colors:
            fail('INVALID_MODEL','invalid official library index')
        return cls(root,frozenset(parts),frozenset(colors))

def mul(a,b):
    return tuple(sum(a[r*3+k]*b[k*3+c] for k in range(3)) for r in range(3) for c in range(3))

def mv(a,b):
    return tuple(sum(a[r*3+k]*b[k] for k in range(3)) for r in range(3))

def det(a):
    return a[0]*(a[4]*a[8]-a[5]*a[7])-a[1]*(a[3]*a[8]-a[5]*a[6])+a[2]*(a[3]*a[7]-a[4]*a[6])

def euler(x,y,z):
    """MLCad's row-major Rx * Ry * Rz convention."""
    x,y,z=map(radians,(x,y,z))
    return mul(mul((1,0,0,0,cos(x),-sin(x),0,sin(x),cos(x)),
                   (cos(y),0,sin(y),0,1,0,-sin(y),0,cos(y))),
               (cos(z),-sin(z),0,sin(z),cos(z),0,0,0,1))

DEFAULT_VIEW=euler(30,45,0)

@dataclass(frozen=True)
class Ref:
    name: str
    color: int
    pos: tuple = ZERO
    matrix: tuple = I

@dataclass(frozen=True)
class Step:
    refs: tuple
    rotation: tuple
    explicit_view: bool = False

@dataclass(frozen=True)
class Added:
    name: str
    color: int
    # For icons, physical geometry in the referenced object's local coordinates.
    parts: tuple

@dataclass(frozen=True)
class Event:
    model: str
    instance: tuple
    number: int
    added: tuple
    cumulative: tuple
    view: tuple
    explicit_view: bool = False

@dataclass(frozen=True)
class Validated:
    source_sha256: str
    root: str
    parts: tuple
    bom: tuple
    events: tuple
    has_sequence: bool

    def require_sequence(self):
        if not self.has_sequence:
            fail('BUILD_SEQUENCE_REQUIRED','no multiple nonempty build steps')
        return self.events


def name(token):
    if not NAME.fullmatch(token) or '..' in token or token.endswith(' '):
        fail('INVALID_MODEL','unsafe or unsupported reference name')
    return token.lower()


def numbers(tokens, bound):
    try:
        if any(not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?',t) for t in tokens):
            raise ValueError()
        result=tuple(map(float,tokens))
    except (ValueError,OverflowError):
        fail('INVALID_MODEL','invalid number')
    if any(not isfinite(x) or abs(x)>bound for x in result):
        fail('RESOURCE_LIMIT','numeric bound')
    return result


def parse(data, lib, limits):
    if not isinstance(data,bytes):
        fail('INVALID_MODEL','expected bytes')
    if len(data)>limits.bytes:
        fail('RESOURCE_LIMIT','input bytes')
    try:
        text=data.decode('utf-8-sig')
    except UnicodeError:
        fail('INVALID_MODEL','UTF-8 required')
    if any(ord(c)<32 and c not in '\t\n\r' for c in text) or '\x7f' in text:
        fail('INVALID_MODEL','control character')
    lines=text.splitlines()
    if len(lines)>limits.lines:
        fail('RESOURCE_LIMIT','line count')
    mpd=any(re.match(r'^0\s+FILE(?:\s|$)',l.strip(),re.I) for l in lines)
    models={}; current=None; steps=[]; pending=[]; view=DEFAULT_VIEW; explicit_view=False
    def finish():
        nonlocal current, steps, pending, view, explicit_view
        if current is None: return
        if pending: steps.append(Step(tuple(pending),view,explicit_view))
        if not steps: fail('INVALID_MODEL','empty model')
        models[current]=tuple(steps)
        current=None;steps=[];pending=[];view=DEFAULT_VIEW;explicit_view=False
    if not mpd: current='main.ldr'
    for raw in lines:
        line=raw.strip()
        if not line: continue
        if len(line)>4096: fail('RESOURCE_LIMIT','line length')
        fields=line.split(maxsplit=2)
        if fields[0]=='0':
            if len(fields)==1: continue
            cmd=fields[1].upper(); tail=fields[2] if len(fields)>2 else ''
            if cmd=='FILE':
                finish()
                current=name(tail)
                if current.endswith('.dat') or current in models:
                    fail('INVALID_MODEL','embedded part or duplicate model')
                if len(models)>=limits.models: fail('RESOURCE_LIMIT','model count')
            elif cmd=='NOFILE':
                if tail or current is None or not mpd: fail('INVALID_MODEL','unexpected NOFILE')
                finish()
            elif cmd in ('STEP','ROTSTEP'):
                if current is None: fail('INVALID_MODEL','step outside model')
                if cmd=='STEP':
                    if tail: fail('INVALID_MODEL','invalid STEP')
                elif tail.upper()=='END': view=DEFAULT_VIEW; explicit_view=True
                else:
                    r=tail.split()
                    if len(r) not in (3,4): fail('INVALID_MODEL','invalid ROTSTEP')
                    angles=numbers(r[:3],360)
                    mode=r[3].upper() if len(r)==4 else 'REL'
                    rotation=euler(*angles)
                    explicit_view=True
                    if mode=='ABS': view=rotation
                    elif mode=='REL': view=mul(DEFAULT_VIEW,rotation)
                    elif mode=='ADD': view=mul(view,rotation)
                    else: fail('INVALID_MODEL','unknown ROTSTEP mode')
                if pending:
                    steps.append(Step(tuple(pending),view,explicit_view));pending=[]
                    if len(steps)>limits.steps: fail('RESOURCE_LIMIT','steps')
                # A rotation with no added parts changes the next view, not the BOM.
            elif cmd.startswith('!'):
                if cmd in ('!LICENSE','!KEYWORDS','!CATEGORY','!HISTORY') or (cmd=='!LDRAW_ORG' and tail.split()[:1]==['Model']):
                    continue
                if cmd=='!LPUB' and tail in ('INSERT COVER_PAGE FRONT','INSERT PAGE','INSERT BOM'):
                    continue # only these known layout markers; generate our own pages
                fail('UNSUPPORTED_META',cmd)
            elif cmd in ('BFC','GHOST','BUFEXCHG','WRITE','PRINT','CLEAR','PAUSE','SAVE','BACKGROUND','ROTATION','MLCAD','LDCAD','PE_TEX_INFO','PE_TEX_PATH'):
                fail('UNSUPPORTED_META',cmd)
            # Plain title/comments and Name:/Author: are never forwarded.
            continue
        if current is None: fail('INVALID_MODEL','geometry outside model')
        if fields[0]!='1': fail('INVALID_MODEL','only type-1 placements are supported')
        f=line.split(maxsplit=14)
        if len(f)!=15: fail('INVALID_MODEL','invalid placement')
        if not re.fullmatch(r'\d{1,5}',f[1]): fail('INVALID_MODEL','invalid color')
        color=int(f[1]); target=name(f[14])
        if color==24 or (color!=16 and color not in lib.colors): fail('INVALID_MODEL','unsupported type-1 color')
        vals=numbers(f[2:14],limits.coordinate); matrix=vals[3:]
        # Builder placements are rigid proper rotations. No mirroring, scaling or shearing in MVP.
        if abs(det(matrix)-1)>0.002 or any(abs(sum(matrix[r*3+k]*matrix[s*3+k] for k in range(3))-(r==s))>0.002 for r in range(3) for s in range(3)):
            fail('INVALID_MODEL','non-rigid transform')
        pending.append(Ref(target,color,vals[:3],matrix))
    finish()
    if not models: fail('INVALID_MODEL','no model')
    return models


def preflight(data: bytes, lib: Library, limits=Limits(), root_color=7):
    if root_color not in lib.colors or root_color in (16,24): fail('INVALID_MODEL','invalid root color')
    models=parse(data,lib,limits); root=next(iter(models))
    cache={}
    def counts(n,active=()):
        if n in active: fail('INVALID_MODEL','cyclic reference')
        if len(active)+1>limits.depth: fail('RESOURCE_LIMIT','reference depth')
        if n in cache:
            p,s,d=cache[n]
            if len(active)+d>limits.depth: fail('RESOURCE_LIMIT','reference depth')
            return p,s,d
        p=0;s=len(models[n]);d=1
        for step in models[n]:
            for ref in step.refs:
                if ref.name in models:
                    a,b,c=counts(ref.name,active+(n,));p+=a;s+=b;d=max(d,c+1)
                elif ref.name in lib.parts: p+=1
                else: fail('MISSING_PARTS',ref.name)
                if p>limits.parts or s>limits.steps: fail('RESOURCE_LIMIT','expanded parts or steps')
        cache[n]=(p,s,d);return cache[n]
    for n in models: counts(n) # reject even unused malformed definitions
    def color(ref,parent): return parent if ref.color==16 else ref.color
    def flat(ref,parent,m=I,t=ZERO):
        col=color(ref,parent); matrix=mul(m,ref.matrix); pos=tuple(a+b for a,b in zip(mv(m,ref.pos),t))
        if any(abs(x)>limits.coordinate for x in pos): fail('RESOURCE_LIMIT','expanded coordinate bound')
        if ref.name in models:
            return tuple(p for step in models[ref.name] for child in step.refs for p in flat(child,col,matrix,pos))
        return (Ref(ref.name,col,pos,matrix),)
    def full(n,col): return tuple(p for step in models[n] for ref in step.refs for p in flat(ref,col))
    events=[];work=0
    def visit(n,col,instance):
        nonlocal work
        cumulative=[]; index=0
        for i,step in enumerate(models[n],1):
            additions=[]
            for ref in step.refs:
                index+=1; rc=color(ref,col)
                if ref.name in models:
                    visit(ref.name,rc,instance+(index,))
                    icon=full(ref.name,rc)
                else: icon=(Ref(ref.name,rc),)
                additions.append(Added(ref.name,rc,icon))
                cumulative.extend(flat(ref,col))
            work+=len(cumulative)+sum(len(a.parts) for a in additions)
            if work>limits.snapshot_parts: fail('RESOURCE_LIMIT','cumulative snapshot budget')
            events.append(Event(n,instance,i,tuple(additions),tuple(cumulative),step.rotation,step.explicit_view))
    visit(root,root_color,())
    physical=full(root,root_color)
    if len(physical)!=cache[root][0] or len(events)!=cache[root][1]: fail('INVALID_MODEL','inconsistent expansion')
    bom=tuple(sorted(Counter((p.color,p.name) for p in physical).items()))
    return Validated(sha256(data).hexdigest(),root,physical,bom,tuple(events),any(len(models[e.model])>1 for e in events))


def snapshot(parts):
    """Only typed validated physical placements; no names/comments/meta from source."""
    def fmt(x): return format(x,'.10g')
    return ('0 Validated render snapshot\n'+'\n'.join('1 '+str(p.color)+' '+' '.join(map(fmt,p.pos+p.matrix))+' '+p.name for p in parts)+'\n').encode('ascii')
