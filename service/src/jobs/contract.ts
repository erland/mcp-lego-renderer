import {z} from 'zod';
const hex=z.string().regex(/^[a-f0-9]{64}$/);
export const releaseSchema=z.strictObject({image:z.string().regex(/^ghcr\.io\/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$/),rendererSourceSha256:hex,ldrawSha256:hex});
export type Release=z.infer<typeof releaseSchema>;
const view=z.enum(['iso','front','side','top']);
const render=z.strictObject({views:z.array(view).length(1),width:z.number().int().min(128).max(2048),height:z.number().int().min(128).max(2048),step:z.number().int().min(1).max(200).optional()}).refine(v=>v.step===undefined||v.views[0]==='iso');
const instructions=z.strictObject({pageSize:z.literal('A4')});
export type Plan={command:'render'|'step'|'all';width:number;height:number;view:z.infer<typeof view>;step:number|null;names:string[]};
export function plan(kind:string,options:unknown):Plan{
  if(kind==='instructions'){instructions.parse(options);return {command:'all',width:1000,height:800,view:'iso',step:null,names:['model.png','instructions.pdf','bom.csv','model.json']};}
  if(kind!=='render')throw new Error('INVALID_MODEL');
  const o=render.parse(options);
  return {command:o.step===undefined?'render':'step',width:o.width,height:o.height,view:o.views[0],step:o.step??null,names:[o.step===undefined?'model.png':'step.png','model.json']};
}
export function args(p:Plan){
  return [p.command,'--input','/tmp/lego-job/in/model.mpd','--output','/tmp/lego-job/out/result','--width',String(p.width),'--height',String(p.height),'--view',p.view,...(p.step===null?[]:['--step',String(p.step)]),'--max-output-bytes',String(64*1024*1024)];
}
export const resultManifest=z.object({schema_version:z.literal(1),source_sha256:hex,command:z.enum(['render','step','all']),options:z.strictObject({width:z.number(),height:z.number(),view,step:z.number().nullable()}),provenance:z.object({renderer_source_sha256:hex,ldraw_sha256:hex}),artifacts:z.array(z.object({file:z.enum(['model.png','step.png','instructions.pdf','bom.csv','model.json']),bytes:z.number().int().min(1).max(32*1024*1024),sha256:hex,width:z.number().optional(),height:z.number().optional(),step_index:z.number().optional()})).min(2).max(4)});
export function checkManifest(raw:unknown,p:Plan,r:Release,source:string){
  const m=resultManifest.parse(raw);
  if(m.source_sha256!==source||m.command!==p.command||m.provenance.renderer_source_sha256!==r.rendererSourceSha256||m.provenance.ldraw_sha256!==r.ldrawSha256||m.options.width!==p.width||m.options.height!==p.height||m.options.view!==p.view||m.options.step!==p.step||m.artifacts.map(x=>x.file).sort().join(',')!==[...p.names].sort().join(',')||m.artifacts.reduce((n,a)=>n+a.bytes,0)>64*1024*1024)throw Error('INTEGRITY_FAILED');
  for(const a of m.artifacts.filter(a=>a.file.endsWith('.png'))){
    if(a.width!==p.width||a.height!==p.height||(p.command==='step'&&a.step_index!==p.step))throw Error('INTEGRITY_FAILED');
  }
  return m;
}
