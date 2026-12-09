"""LDView and ReportLab adapters. Input is validated core data, never raw MPD.
Caller owns private output directory and sandbox. Production job quotas in DEV-004.
"""
from collections import Counter
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
import os
import subprocess
from .core import DEFAULT_VIEW, Ref, Validated, ModelError, snapshot
from .presentation import (highlighted_view, colour_definitions, marked_snapshot,
                           MARKER, MARKERS, EDGE_THICKNESS)

from .grouping import group_subassemblies

PDF_RENDER_SIZE = (1000, 800)

class LDView:
    def __init__(self, library, output, timeout=60, total_timeout=300, max_images=500, max_cache_bytes=192*1024*1024):
        self.library=library
        self.output=Path(output).resolve()
        self.output.mkdir(parents=True,exist_ok=True)
        self.timeout=timeout; self.deadline=monotonic()+total_timeout
        self.max_images=max_images; self.records=[]; self.cache={}
        self.max_cache_bytes=max_cache_bytes; self.cache_bytes=0
        self._colour_definitions=None

    def render(self, parts, view=DEFAULT_VIEW, size=PDF_RENDER_SIZE):
        return self._render(parts,view,size)

    def render_marked(self, parts, indices, view=DEFAULT_VIEW, size=PDF_RENDER_SIZE,
                      *, marker=MARKER, thickness=EDGE_THICKNESS):
        # Internal-only bounded style knobs; never sourced from uploaded input.
        if marker not in MARKERS or type(thickness) is not int or thickness not in (0,2):
            raise ModelError('INVALID_MODEL','invalid internal edge style')
        if self._colour_definitions is None:
            self._colour_definitions=colour_definitions(self.library)
        parts=tuple(parts)
        content=marked_snapshot(parts,tuple(indices),self.library,self._colour_definitions,marker)
        return self._render(parts,view,size,content,thickness)

    def _render(self, parts, view, size, content=None, thickness=None):
        from PIL import Image, ImageChops
        parts=tuple(parts); view=tuple(view)
        if not parts or len(view)!=9 or len(size)!=2 or not all(isinstance(n,int) and 128<=n<=2048 for n in size):
            raise ModelError('INVALID_MODEL','invalid render request')
        # Only internally generated filenames and argument values, never original input paths.
        if content is None: content=snapshot(parts)
        key=sha256(content+repr((view,size) if thickness is None else (view,size,'marked',thickness)).encode()).hexdigest()
        if key in self.cache: return self.cache[key]
        if len(self.records)>=self.max_images or monotonic()>=self.deadline:
            raise ModelError('RESOURCE_LIMIT','render budget')
        png=self.output/(key+'.png')
        # No shared writable config between invocations.
        with TemporaryDirectory(prefix='ldview-') as tmp:
            tmp=Path(tmp); model=tmp/'snapshot.ldr'; model.write_bytes(content)
            result_path=tmp/'render.png'
            cmd=['xvfb-run','-a','/usr/bin/LDView',str(model),'-LDrawDir='+str(self.library.root),
                 '-SaveSnapshot='+str(result_path),'-SaveWidth='+str(size[0]),'-SaveHeight='+str(size[1]),
                 '-SaveZoomToFit=1','-DefaultZoom=0.8','-AutoCrop=0','-SaveAlpha=0',
                 '-BackgroundColor3=0xFFFFFF','-CheckPartTracker=0','-ProcessLDConfig=1','-DefaultMatrix='+','.join(format(x,'.10g') for x in view)]
            if thickness is not None:
                cmd+=['-ShowHighlightLines=1','-BlackHighlights=0','-ConditionalHighlights=1',
                      '-EdgeThickness='+str(thickness)]
            env=dict(os.environ,HOME=str(tmp),XDG_CONFIG_HOME=str(tmp/'config'),LC_ALL='C',LIBGL_ALWAYS_SOFTWARE='1')
            try:
                r=subprocess.run(cmd,cwd=tmp,env=env,capture_output=True,timeout=min(self.timeout,max(.1,self.deadline-monotonic())))
                (self.output/(key+'.log')).write_bytes((r.stdout+r.stderr)[-65536:])
                r.check_returncode()
                if result_path.stat().st_size>16*1024*1024: raise ValueError('oversize PNG')
                if self.cache_bytes+result_path.stat().st_size>self.max_cache_bytes:
                    raise ModelError('RESOURCE_LIMIT','render cache bytes')
                with Image.open(result_path) as im:
                    if im.format!='PNG' or im.size!=size:
                        raise ValueError(f'expected PNG {size[0]}x{size[1]}, got {im.format} {im.width}x{im.height}')
                    rgb=im.convert('RGB')
                    bg=rgb.getpixel((0,0)); box=ImageChops.difference(rgb,Image.new('RGB',size,bg)).getbbox()
                    if not box or box[0]==0 or box[1]==0 or box[2]==size[0] or box[3]==size[1]:
                        raise ValueError('blank or clipped render')
                    # No aggressive crop for document; raw snapshot keeps padding.
                    if rgb.getpixel((size[0]-1,size[1]-1))!=bg: raise ValueError('inconsistent background')
                png.write_bytes(result_path.read_bytes())
                self.cache_bytes+=png.stat().st_size
            except ModelError:
                raise
            except (OSError,ValueError,subprocess.SubprocessError) as exc:
                raise ModelError('RENDER_FAILED',type(exc).__name__+': '+str(exc)[:200]) from exc
        self.records.append({'file':png.name,'sha256':sha256(png.read_bytes()).hexdigest(),'snapshot_sha256':sha256(content).hexdigest(),'view':view,'size':size,'bbox':box})
        self.cache[key]=png
        return png


def instructions(model: Validated, backend, path, max_pages=400):
    """One actual-colour view per step, with optional new-part edge marking."""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.colors import HexColor
    from PIL import Image
    events=model.require_sequence()
    path=Path(path)
    W,H=A4
    # Render mandatory content first. Optional guides must never consume the
    # render budget needed by the actual-colour views or the parts inventory.
    shown,instance_ids,totals,mounts=group_subassemblies(events)
    planned=[]
    for e in shown:
        groups={}
        for a,group_id in zip(e.added,mounts[e.instance,e.number]):
            k=(a.name,a.color,a.parts,group_id);groups[k]=groups.get(k,0)+1
        groups=list(groups.items())
        chunks=[groups[i:i+3] for i in range(0,len(groups),3)]
        planned.append((e,chunks))
    # Reject an oversized page plan before doing any renderer work.
    if 1+sum(len(chunks) for _,chunks in planned)+(len(model.bom)+5)//6>max_pages:
        raise ModelError('RESOURCE_LIMIT','PDF page budget')
    cover=backend.render(model.parts)
    panels=[]
    for e,chunks in planned:
        assembly=backend.render(e.cumulative,e.view)
        icons=[[(name,col,qty,group_id,backend.render(parts, size=PDF_RENDER_SIZE))
                for (name,col,parts,group_id),qty in chunk] for chunk in chunks]
        panels.append((e,assembly,icons))
    inventory=[(col,name,qty,backend.render((Ref(name,col),),size=PDF_RENDER_SIZE))
               for (col,name),qty in model.bom]
    previous={}
    views=[]
    exhausted=False
    for e,assembly,_ in panels:
        before=previous.get(e.instance,())
        if not before:
            selected=(assembly,'All shown parts are new')
        elif exhausted:
            selected=(assembly,'New-part marking unavailable')
        else:
            try:
                selected=highlighted_view(e,before,backend,assembly)
            except ModelError as exc:
                if exc.code!='RESOURCE_LIMIT':
                    raise
                exhausted=True
                selected=(assembly,'New-part marking unavailable')
        views.append(selected)
        previous[e.instance]=e.cumulative
    # Stage in same directory; no partial PDF published on failure.
    with TemporaryDirectory(prefix='pdf-',dir=path.parent) as tmp:
        temp=Path(tmp)/'instructions.pdf'; c=canvas.Canvas(str(temp),pagesize=A4,invariant=1)
        c.setTitle('LEGO building instructions'); number=0
        def txt(x,y,s,size=11,bold=False):
            c.setFillColor(HexColor('#182A3A')); c.setFont('Helvetica-Bold' if bold else 'Helvetica',size)
            c.drawString(x,y,str(s))
        def page(title,sub):
            nonlocal number
            number+=1
            if number>max_pages: raise ModelError('RESOURCE_LIMIT','PDF page budget')
            txt(36,H-38,'MCP LEGO RENDERER',10,True);txt(36,H-80,title,22,True);txt(36,H-101,sub,10)
            c.setStrokeColor(HexColor('#D4DEE5'));c.line(36,38,W-36,38);txt(36,22,'LDraw | LDView | ReportLab',9);txt(W-60,22,number,10,True)
        def image(p,x,y,w,h):
            with Image.open(p) as im: a,b=im.size
            scale=min(w/a,h/b);a*=scale;b*=scale
            c.drawImage(str(p),x+(w-a)/2,y+(h-b)/2,a,b)
        def label(s,x,y,maxwidth=145):
            # Names are ASCII and bounded; wrap by available width, never truncate identity.
            from reportlab.pdfbase.pdfmetrics import stringWidth
            remaining=str(s)
            while remaining:
                n=len(remaining)
                while n>1 and stringWidth(remaining[:n],'Helvetica',9)>maxwidth: n-=1
                txt(x,y,remaining[:n],9); remaining=remaining[n:]; y-=12
        page('Building instructions',f'{len(model.parts)} physical parts | {len(events)} steps')
        image(cover,45,100,W-90,H-250);c.showPage()
        for (e,assembly,chunks),(selected,view_label) in zip(panels,views):
            for k,chunk in enumerate(chunks,1):
                context='Main model' if not e.instance else 'Subassembly '+str(instance_ids[e.instance])
                sub=f'Add parts | {k}/{len(chunks)} | {len(e.cumulative)} cumulative physical parts'
                if e.instance and totals[instance_ids[e.instance]]>1:
                    sub+=f' | Build {totals[instance_ids[e.instance]]} copies total; per copy'
                page(context+' - step '+str(e.number),sub)
                for j,(name,col,qty,group_id,icon) in enumerate(chunk):
                    x=36+j*174
                    image(icon,x,H-243,150,125)
                    kind = f'subassembly {group_id}' if group_id is not None else f'colour {col}'
                    txt(x,H-257,f'{qty}x  |  {kind}',11,True);label(name,x,H-271)
                txt(45,64,view_label,10,True)
                image(selected,45,84,W-90,H-459)
                c.showPage()
        groups=inventory
        for i in range(0,len(groups),6):
            page('Parts inventory',f'{len(model.parts)} physical parts | {i+1}-{min(i+6,len(groups))} of {len(groups)} part/colour types')
            for j,(col,name,qty,icon) in enumerate(groups[i:i+6]):
                y=H-200-j*95
                image(icon,36,y,100,80)
                txt(152,y+55,f'{qty}x | colour {col}',12,True);label(name,152,y+38,350)
                c.setStrokeColor(HexColor('#D4DEE5'));c.line(36,y-4,W-36,y-4)
            c.showPage()
        c.save();temp.replace(path)
    return {'pages':number,'sha256':sha256(path.read_bytes()).hexdigest()}
