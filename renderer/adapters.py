"""LDView and ReportLab adapters. Input is validated core data, never raw MPD.
Caller owns private output directory and sandbox. Production job quotas in DEV-004.
"""
from collections import Counter
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
import os
import subprocess
from .core import DEFAULT_VIEW, Ref, Validated, ModelError, snapshot
from .presentation import (highlighted_view, colour_definitions, marked_snapshot,
                           MARKER, MARKERS, EDGE_THICKNESS, instruction_view)

from .part_bounds import PartBounds
from .grouping import group_subassemblies
from .layout import plan_pages, INVENTORY_PER_PAGE
from .callouts import plan_callouts, visible_indices, CALLOUT_LABEL_WIDTH, callout_warning_lines
from .pdf_text import DEFAULT_LANGUAGE, translator, colour_names, item_lines, marker_note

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


def instructions(model: Validated, backend, path, max_pages=400, *, language=DEFAULT_LANGUAGE):
    """One cumulative view per step panel; bounded inline leaf subassemblies."""
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.colors import HexColor
    from reportlab.pdfbase.pdfmetrics import stringWidth
    from PIL import Image
    events=model.require_sequence()
    tr=translator(language)
    palette=colour_names(getattr(backend,'library',None))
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
    # Inline only complete, unambiguous groups with readable local labels.
    callouts=plan_callouts(planned,instance_ids,totals,
                          lambda name,col,qty: len(item_lines(name,col,qty,None,palette,
                                                             language,CALLOUT_LABEL_WIDTH))==1)
    visible=visible_indices(planned,callouts)
    display_numbers={i:number for number,i in enumerate(visible,1)}
    # Retain original render indices and ordering; only page plan is filtered.
    page_plan=tuple(tuple((visible[i],j) for i,j in sheet)
                    for sheet in plan_pages([planned[i] for i in visible]))
    # Reject an oversized page plan before doing any renderer work.
    if 1+len(page_plan)+(len(model.bom)+INVENTORY_PER_PAGE-1)//INVENTORY_PER_PAGE>max_pages:
        raise ModelError('RESOURCE_LIMIT','PDF page budget')
    cover=backend.render(model.parts)
    panels=[]
    prior={}
    # One cache per PDF, optional geometry work only; fake/layout-only backends
    # without a library retain default views. Do not start a deadline until
    # the geometry selection pass; rendering itself is not part of that budget.
    library=getattr(backend,'library',None)
    bounds=PartBounds(library) if library is not None else None
    selected_views=[]
    for e,_ in planned:
        selected_views.append(instruction_view(e,prior.get(e.instance,()),bounds))
        prior[e.instance]=e.cumulative
    for (e,chunks),view in zip(planned,selected_views):
        # Only the local PDF presentation uses the selected view.
        e=replace(e,view=view) if view!=e.view else e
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
        c.setTitle(tr('LEGO building instructions')); number=0
        def txt(x,y,s,size=11,bold=False):
            c.setFillColor(HexColor('#182A3A')); c.setFont('Helvetica-Bold' if bold else 'Helvetica',size)
            c.drawString(x,y,str(s))
        def start_page():
            nonlocal number
            number+=1
            if number>max_pages: raise ModelError('RESOURCE_LIMIT','PDF page budget')
            txt(36,H-38,'MCP LEGO RENDERER',10,True)
            c.setStrokeColor(HexColor('#D4DEE5'));c.line(36,38,W-36,38);txt(36,22,'LDraw | LDView | ReportLab',9);txt(W-60,22,number,10,True)
        def page(title,sub):
            start_page();txt(36,H-80,title,22,True);txt(36,H-101,sub,10)
        def image(p,x,y,w,h):
            with Image.open(p) as im: a,b=im.size
            scale=min(w/a,h/b);a*=scale;b*=scale
            c.drawImage(str(p),x+(w-a)/2,y+(h-b)/2,a,b)
        def item(lines,qty,x,y):
            prefix=f'{qty}x'
            for row,line in enumerate(lines):
                if row==0:
                    txt(x,y,prefix,9,True)
                    txt(x+stringWidth(prefix+' ','Helvetica-Bold',9),y,line[len(prefix)+1:],9)
                else:
                    txt(x,y,line,9)
                y-=10
        def parts_frame(x,y,w,h):
            # White render backgrounds remain seamless; vector frame only.
            c.setStrokeColor(HexColor('#8FA8BC'));c.setLineWidth(0.8)
            c.roundRect(x,y,w,h,7,stroke=1,fill=0)
        def step_header(e,display_number,k,n,top,compact):
            # The index in the presented sequence is the PDF-only step number.
            # All chunks of one event share it; internal Event.number is untouched.
            group_id=instance_ids[e.instance] if e.instance else None
            copies=totals[group_id] if group_id is not None else 1
            # The 30 pt compact numeral must clear the preceding panel divider.
            # Keep both compact headers at the same relative baseline.
            title_y=top-28 if compact else H-80
            step_text=str(display_number)
            step_size=30 if compact else 32
            txt(36,title_y,step_text,step_size,True)
            if n>1:
                txt(36+stringWidth(step_text,'Helvetica-Bold',step_size)+8,title_y,f'({k}/{n})',12)
            if copies>1:
                c.setFillColor(HexColor('#182A3A'));c.setFont('Helvetica-Bold',25)
                c.drawRightString(W-36,title_y,f'{copies}x')
            if group_id is not None:
                # Small reference to the existing stable mounting ID.
                # Reserve a separate line below the total if repeated.
                c.setFillColor(HexColor('#475569'));c.setFont('Helvetica',10)
                c.drawRightString(W-36,title_y-15 if copies>1 else title_y,
                                  tr('Subassembly {id}',id=group_id))
        def inline_subassembly(parent_index,chunk):
            # One full-width callout, above the unchanged mounting view.
            # Local steps have their own numbers and per-instance part icons.
            (_,_,mount_qty,group_id,_)=chunk[0]
            local_indices=callouts[parent_index]
            width=(W-60)/len(local_indices)
            parts_frame(30,H-367,W-60,255)
            txt(38,H-130,f'{mount_qty}x '+tr('Subassembly {id}',id=group_id),13,True)
            for column,local_index in enumerate(local_indices):
                x=30+column*width
                if column:
                    c.setStrokeColor(HexColor('#D4DEE5'));c.line(x,H-367,x,H-141)
                local_event,_,local_chunks=panels[local_index]
                name,col,qty,mount,icon=local_chunks[0][0]
                local_image,local_status=views[local_index]
                txt(x+8,H-155,f'{local_event.number}.',16,True)
                image(icon,x+8,H-207,width-16,50)
                lines=item_lines(name,col,qty,None,palette,language,CALLOUT_LABEL_WIDTH)
                item(lines,qty,x+8,H-221)
                image(local_image,x+8,H-340,width-16,110)
                warning=marker_note(local_status,language)
                warning_lines=callout_warning_lines(warning,width-16)
                for row,line in enumerate(warning_lines):
                    txt(x+8,H-355 if len(warning_lines)==1 else H-350-row*10,line,9,True)
        page(tr('Building instructions'),tr('{parts} physical parts | {steps} steps',parts=len(model.parts),steps=len(visible)))
        image(cover,45,100,W-90,H-250);c.showPage()
        for sheet in page_plan:
            start_page()
            compact=len(sheet)==2
            for slot,(i,j) in enumerate(sheet):
                e,assembly,chunks=panels[i]
                selected,view_label=views[i]
                note=marker_note(view_label,language)
                chunk=chunks[j]
                top=H-62-slot*360
                step_header(e,display_numbers[i],j+1,len(chunks),top,compact)
                if i in callouts:
                    inline_subassembly(i,chunk)
                    if note:
                        txt(45,64,note,10,True)
                    image(selected,45,84,W-90,H-459)
                elif compact:
                    name,col,qty,group_id,icon=chunk[0]
                    lines=item_lines(name,col,qty,group_id,palette,language,140)
                    bottom=top-176-10*(len(lines)-1)
                    parts_frame(30,bottom,152,top-59-bottom)
                    image(icon,36,top-155,140,90)
                    item(lines,qty,36,top-170)
                    # Assembly at least 350x280 pt for standard 1000x800 PNG.
                    image(selected,196,top-334,W-232,280)
                    if note:
                        txt(36,top-346,note,10,True)
                    if slot==0:
                        c.setStrokeColor(HexColor('#D4DEE5'));c.line(36,top-360,W-36,top-360)
                else:
                    labels=[item_lines(name,col,qty,group_id,palette,language,145)
                            for name,col,qty,group_id,icon in chunk]
                    bottom=H-263-10*(max(map(len,labels))-1)
                    parts_frame(30,bottom,174*(len(chunk)-1)+162,H-112-bottom)
                    for col_index,((name,col,qty,group_id,icon),lines) in enumerate(zip(chunk,labels)):
                        x=36+col_index*174
                        image(icon,x,H-243,150,125)
                        item(lines,qty,x,H-257)
                    if note:
                        txt(45,64,note,10,True)
                    image(selected,45,84,W-90,H-459)
            c.showPage()
        groups=inventory
        column_width=(W-84)/2
        for i in range(0,len(groups),INVENTORY_PER_PAGE):
            page(tr('Parts inventory'),tr('{parts} physical parts | {first}-{last} of {types} part/colour types',
                 parts=len(model.parts),first=i+1,last=min(i+INVENTORY_PER_PAGE,len(groups)),types=len(groups)))
            # Row-major order matches the sorted physical BOM. Fixed row height
            # accommodates the longest validated ASCII name at 9 pt without clipping.
            for j,(col,name,qty,icon) in enumerate(groups[i:i+INVENTORY_PER_PAGE]):
                x=36+(j%2)*(column_width+12)
                top=H-120-(j//2)*108
                image(icon,x,top-83,64,64)
                lines=item_lines(name,col,qty,None,palette,language,column_width-78)
                item(lines,qty,x+72,top-16)
                c.setStrokeColor(HexColor('#D4DEE5'));c.line(x,top-104,x+column_width,top-104)
            c.showPage()
        c.save();temp.replace(path)
    return {'pages':number,'sha256':sha256(path.read_bytes()).hexdigest()}
