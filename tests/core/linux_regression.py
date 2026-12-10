"""Real integration gate; must run with pinned official LDraw and LDView installed."""
from pathlib import Path
from hashlib import sha256
import json
import shutil
import subprocess
import sys
from renderer import Library, ModelError, preflight
from renderer.adapters import LDView, instructions
from renderer.core import DEFAULT_VIEW
from pdf_layout_checks import panels, verify_header, verify_groups, read_pdf, verify_callout
from PIL import Image, ImageChops

root=Path(__file__).resolve().parents[2]
out=Path(sys.argv[1]).resolve();out.mkdir(parents=True,exist_ok=True)
lib=Library.load('/opt/ldraw')
source=(root/'pdf-poc/fixtures/instructions.mpd').read_bytes()
model=preflight(source,lib)
assert dict(model.bom)=={(1,'3020.dat'):1,(4,'3003.dat'):1,(14,'3004.dat'):2}
assert [len(e.cumulative) for e in model.require_sequence()]==[1,2,1,2,4]
engine=LDView(lib,out/'renders')
shutil.copyfile(engine.render(model.parts),out/'model.png')
# Model has an asymmetrical red brick / blue plate; actual pixels must differ on ROTSTEP.
rot=engine.render(model.events[1].cumulative,model.events[1].view)
control=engine.render(model.events[1].cumulative,DEFAULT_VIEW)
with Image.open(rot) as a, Image.open(control) as b:
    assert ImageChops.difference(a.convert('RGB'),b.convert('RGB')).getbbox(), 'rotation not rendered'
with Image.open(out/'model.png') as im:
    rgb=im.convert('RGB'); counts={'red':0,'blue':0,'yellow':0}
    for r,g,b in rgb.getdata():
        if r>100 and r>1.5*g and r>1.5*b: counts['red']+=1
        if b>100 and b>1.5*r and b>1.3*g: counts['blue']+=1
        if r>100 and g>100 and min(r,g)>1.5*b: counts['yellow']+=1
    assert min(counts.values())>50,counts
    assert rgb.getpixel((0,0))==(255,255,255), 'white background not applied'
result=instructions(model,engine,out/'instructions.pdf')
assert result['pages']==4
info=subprocess.check_output(['pdfinfo',str(out/'instructions.pdf')],text=True)
assert any(l.startswith('Pages:') and l.split()[-1]=='4' for l in info.splitlines())
(out/'pdfinfo.txt').write_text(info)
subprocess.run(['pdftotext','-layout',str(out/'instructions.pdf'),str(out/'instructions.txt')],check=True)
text=(out/'instructions.txt').read_text()
assert all(k in text for k in ('3020 Blue','3003 Red','3004 Yellow','Dellista','Delmodell','2x'))
# Three global events plus two local steps on the mounting page.
assert '4 fysiska delar | 3 steg' in text.split('\f')[0]
_,_,pages,image_counts=read_pdf(out/'instructions.pdf',4)
headers=[p for page in pages[1:-1] for p in panels(page)]
assert len(headers)==3
for number,p in enumerate(headers,1):
    verify_header(p,number,'1/1')
verify_callout(headers[-1],1,1,2)
verify_groups(headers[-1],[("stack.ldr",1,"subassembly 1"),
                          ("3004.dat",1,"colour 14"),("3004.dat",1,"colour 14")])
assert image_counts[3]==5
# Real library + repeated submodels with inherited color and absolute/relative/add/end.
extra=(root/'tests/core/repeated.mpd').read_bytes()
m=preflight(extra,lib)
assert dict(m.bom)=={(1,'3020.dat'):1,(4,'3004.dat'):2,(14,'3004.dat'):2}
assert len(m.events)==6
shutil.copyfile(engine.render(m.parts),out/'repeated.png')
assert instructions(m,engine,out/'repeated.pdf')['pages']==6
repeat_info=subprocess.check_output(['pdfinfo',str(out/'repeated.pdf')],text=True)
assert any(l.startswith('Pages:') and l.split()[-1]=='6' for l in repeat_info.splitlines())
repeat_text=subprocess.check_output(['pdftotext','-layout',str(out/'repeated.pdf'),'-'],text=True)
assert all(k in repeat_text for k in ('3004 Red','3004 Yellow','Dellista','Delmodell'))
assert '5 fysiska delar | 6 steg' in repeat_text.split('\f')[0]
headers=[p for page in repeat_text.split('\f')[1:-2] for p in panels(page)]
assert len(headers)==6
for number,(p,group_id) in enumerate(zip(headers,[None,1,1,2,2,None]),1):
    verify_header(p,number,'1/1',group_id)
no_steps=preflight((root/'pdf-poc/fixtures/no-steps.mpd').read_bytes(),lib)
shutil.copyfile(engine.render(no_steps.parts),out/'no-steps.png')
try: instructions(no_steps,engine,out/'must-not-exist.pdf')
except ModelError as e: assert e.code=='BUILD_SEQUENCE_REQUIRED'
else: raise AssertionError('missing step gate')
assert not (out/'must-not-exist.pdf').exists()
report={'status':'AUTOMATED_PASS','source_sha256':model.source_sha256,'pdf':result,'part_colors':counts,'events':[{'model':e.model,'instance':e.instance,'step':e.number,'view':e.view,'cumulative':len(e.cumulative)} for e in model.events], 'bom':model.bom,'repeated_bom':m.bom,'renders':engine.records,'negative':'BUILD_SEQUENCE_REQUIRED'}
(out/'report.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
