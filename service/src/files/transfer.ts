import type {Pool} from 'pg';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {owned,Repositories,insertModelVersion,libraryName,libraryNote} from '../repositories.js';
import {FileError} from './errors.js';
import {NativeDownloader,MAX_SOURCE} from './native.js';
import {PrivateStorage,lockStorage,sha256,MAX_ARTIFACT} from './storage.js';
import type {Inspect} from './preflight.js';

const uuid=z.string().uuid();
const hex=z.string().regex(/^[a-f0-9]{64}$/);
export const nativeFile=z.strictObject({file_id:z.string().min(1).max(512),download_url:z.string().min(1).max(8192),file_name:z.string().max(255).optional(),mime_type:z.string().max(128).optional()});
const payloadShape={text:z.string().max(200000).optional(),base64:z.string().max(240000).optional(),file:nativeFile.optional()};
export const uploadShape={name:z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/),...payloadShape};
const singlePayload=(v:{text?:string;base64?:string;file?:unknown})=>[v.text,v.base64,v.file].filter(x=>x!==undefined).length===1;
export const createModelShape={name:libraryName,description:libraryNote.optional(),comment:libraryNote.optional(),...payloadShape};
export const uploadVersionShape={modelId:uuid,comment:libraryNote.optional(),...payloadShape};
const uploadSchema=z.strictObject(createModelShape).refine(singlePayload);
const versionUploadSchema=z.strictObject(uploadVersionShape).refine(singlePayload);

const types={'model.png':'image/png','step.png':'image/png','instructions.pdf':'application/pdf','bom.csv':'text/csv','model.json':'application/json'} as const;
const artifact=z.object({id:uuid,file:z.enum(['model.png','step.png','instructions.pdf','bom.csv','model.json']),media_type:z.string(),bytes:z.number().int().min(1).max(MAX_ARTIFACT),sha256:hex,width:z.number().int().min(1).max(2048).optional(),height:z.number().int().min(1).max(2048).optional(),pages:z.number().int().min(1).max(400).optional()});
const manifest=z.object({schema_version:z.literal(1),source_sha256:hex,command:z.enum(['render','step','pdf','all','bom']),provenance:z.object({renderer_source_sha256:hex,ldraw_sha256:hex}),artifacts:z.array(artifact).min(1).max(5)});
const pngSignature=Buffer.from([137,80,78,71,13,10,26,10]);
// Validate framing and every PNG chunk CRC, not only the magic bytes.
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let c=i;for(let n=0;n<8;n++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;
});
function crc32(data:Buffer,start:number,end:number){
  let c=0xffffffff;
  for(let i=start;i<end;i++)c=crcTable[(c^data[i])&255]^(c>>>8);
  return (c^0xffffffff)>>>0;
}
export function pngSize(data:Buffer){
  if(data.length<45||!data.subarray(0,8).equals(pngSignature))throw new FileError('INTEGRITY_FAILED');
  let i=8,width=0,height=0,idat=false,chunks=0;
  while(i+12<=data.length){
    const len=data.readUInt32BE(i),end=i+8+len;
    if(end+4>data.length||++chunks>10000||crc32(data,i+4,end)!==data.readUInt32BE(end))throw new FileError('INTEGRITY_FAILED');
    const type=data.toString('ascii',i+4,i+8);
    if(!/^[A-Za-z]{4}$/.test(type))throw new FileError('INTEGRITY_FAILED');
    if(i===8){
      if(type!=='IHDR'||len!==13)throw new FileError('INTEGRITY_FAILED');
      width=data.readUInt32BE(i+8);height=data.readUInt32BE(i+12);
      if(width<1||width>2048||height<1||height>2048)throw new FileError('INTEGRITY_FAILED');
    }else if(type==='IHDR')throw new FileError('INTEGRITY_FAILED');
    if(type==='IDAT'&&len>0)idat=true;
    if(type==='IEND'){
      if(len!==0||!idat||end+4!==data.length)throw new FileError('INTEGRITY_FAILED');
      return {width,height};
    }
    i=end+4;
  }
  throw new FileError('INTEGRITY_FAILED');
}
function verifyType(name:keyof typeof types,data:Buffer,a:z.infer<typeof artifact>){
  if(types[name]!==a.media_type)throw new FileError('INTEGRITY_FAILED');
  if(name.endsWith('.png')){const p=pngSize(data);if(p.width!==a.width||p.height!==a.height)throw new FileError('INTEGRITY_FAILED');}
  else if(name==='instructions.pdf'){
    // Worker already performs PDF structural validation (Poppler); transport verifies original bytes and basic framing.
    if(!data.subarray(0,5).equals(Buffer.from('%PDF-'))||!data.subarray(-128).toString('latin1').trimEnd().endsWith('%%EOF')||!a.pages)throw new FileError('INTEGRITY_FAILED');
  }else if(name==='model.json'){
    try{const j=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data));if(!j||typeof j!=='object'||Array.isArray(j))throw Error();}catch{throw new FileError('INTEGRITY_FAILED');}
  }else{
    try{if(!new TextDecoder('utf-8',{fatal:true}).decode(data).startsWith('part,color,quantity\n'))throw Error();}catch{throw new FileError('INTEGRITY_FAILED');}
  }
}
function bytesOf(text?:string,base64?:string){
  if(text!==undefined){
    const b=Buffer.from(text,'utf8');
    if(!b.length||b.length>200000||b.toString('utf8')!==text)throw new FileError('INVALID_MODEL');
    return b;
  }
  if(base64===undefined||!base64.length||base64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(base64))throw new FileError('INVALID_MODEL');
  const b=Buffer.from(base64,'base64');
  if(!b.length||b.toString('base64')!==base64||b.length>180000)throw new FileError('INVALID_MODEL');
  return b;
}

export class Transfers {
  private uploads=0;private reads=0;
  constructor(private readonly pool:Pool,private readonly repo:Repositories,private readonly storage:PrivateStorage,private readonly inspect:Inspect,private readonly downloader=new NativeDownloader(),readonly origin:string=''){}
  // Only service-derived owner UUID is accepted. No rendering, jobs or paid Modal on upload.
  async upload(owner:string,input:unknown){
    const r=uploadSchema.safeParse(input);if(!r.success)throw new FileError('INVALID_INPUT');
    return this.saveUpload(owner,r.data);
  }
  // Internal until MCP v2. modelId here is the logical model, never a name.
  async uploadVersion(owner:string,input:unknown){
    const r=versionUploadSchema.safeParse(input);if(!r.success)throw new FileError('INVALID_INPUT');
    return this.saveUpload(owner,r.data);
  }
  private async saveUpload(owner:string,input:z.infer<typeof uploadSchema>|z.infer<typeof versionUploadSchema>){
    if(this.uploads>=4)throw new FileError('RESOURCE_LIMIT');
    this.uploads++;
    try{
      const data=input.file?await this.downloader.download(input.file.download_url):bytesOf(input.text,input.base64);
      if(!data.length||data.length>MAX_SOURCE)throw new FileError('RESOURCE_LIMIT');
      const s=await this.inspect(data),digest=sha256(data);
      if(s.sha256!==digest)throw new FileError('INTEGRITY_FAILED');
      // Serialize metadata admission per owner; file is written before DB visibility.
      return await owned(this.pool,owner,async c=>{
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
        const q=(await c.query('SELECT count(*)::int AS n,coalesce(sum(source_bytes) FILTER (WHERE source_stored),0)::text AS bytes FROM lego.model_versions WHERE owner_id=$1 AND deleted_at IS NULL',[owner])).rows[0];
        if(q.n>=100||Number(q.bytes)+data.length>128*1024*1024)throw new FileError('RESOURCE_LIMIT');
        // Metadata remains invisible until the transaction commits. Validate
        // logical model ownership before writing bytes, and roll back allocation
        // if storage fails. The existing orphan sweep handles a failed commit.
        const v=await insertModelVersion(c,owner,{
          ...('modelId' in input?{logicalModelId:input.modelId,comment:input.comment}:{name:input.name,description:input.description,comment:input.comment}),
          sourceSha256:digest,sourceBytes:data.length,validationStatus:'valid',sourceStored:true,validationSummary:s
        });
        await lockStorage(c);
        await this.storage.put(owner,data,digest);
        return {modelId:v.id,logicalModelId:v.logicalModelId,versionId:v.id,versionNumber:v.versionNumber,name:v.name,sourceSha256:digest,sourceBytes:data.length,validationStatus:'valid',parts:s.parts,steps:s.steps,hasSequence:s.hasSequence,downloadPath:this.origin+'/download/version/'+v.id};
      });
    }finally{this.uploads--;}
  }
  async modelInfo(owner:string,id:string){
    const m=await this.repo.getModel(owner,id);
    if(!m)return null;
    const r=(await owned(this.pool,owner,c=>c.query('SELECT source_stored,validation_summary FROM lego.model_versions WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,id]))).rows[0];
    if(!r)return null;
    return {...m,validation:r.validation_summary,downloadPath:r.source_stored?this.origin+'/download/version/'+id:null};
  }
  async artifactInfo(owner:string,id:string){
    const a=await this.repo.getArtifact(owner,id);
    if(!a)return null;
    const r=(await owned(this.pool,owner,c=>c.query('SELECT stored FROM lego.artifacts WHERE owner_id=$1 AND id=$2',[owner,id]))).rows[0];
    if(!r)return null;
    return {...a,availability:r.stored?'private_download':'metadata_only',downloadPath:r.stored?this.origin+'/download/artifact/'+id:null};
  }
  private async reading<T>(fn:()=>Promise<T>){
    if(this.reads>=4)throw new FileError('RESOURCE_LIMIT');this.reads++;
    try{return await fn();}finally{this.reads--;}
  }
  async modelBytes(owner:string,id:string){
    return this.reading(async()=>{
      const m=await this.modelInfo(owner,id);if(!m?.downloadPath)throw new FileError('NOT_FOUND');
      return {data:await this.storage.read(owner,m.sourceSha256,m.sourceBytes),name:'model.mpd',mediaType:'application/octet-stream'};
    });
  }
  async modelSource(owner:string,id:string){
    // Limit inline output before reading. Preserve the full original UTF-8
    // bytes (including BOM and line endings), never silently truncate.
    const m=await this.modelInfo(owner,id);
    if(!m?.downloadPath)throw new FileError('NOT_FOUND');
    if(m.sourceBytes>65536)throw new FileError('RESOURCE_LIMIT');
    const f=await this.modelBytes(owner,id);
    if(f.data.length>65536)throw new FileError('RESOURCE_LIMIT');
    const text=f.data.toString('utf8');
    if(!Buffer.from(text,'utf8').equals(f.data))throw new FileError('INVALID_MODEL');
    return {modelId:id,name:m.name,encoding:'utf-8',text,sourceBytes:f.data.length,sourceSha256:sha256(f.data),downloadPath:m.downloadPath};
  }
  async artifactBytes(owner:string,id:string){
    return this.reading(async()=>{
      const a=await this.artifactInfo(owner,id);if(!a?.downloadPath)throw new FileError('NOT_FOUND');
      const data=await this.storage.read(owner,a.sha256,a.bytes);
      if(a.mediaType==='image/png')pngSize(data);
      return {data,name:a.fileName as string,mediaType:a.mediaType as string,meta:a};
    });
  }
  // Browser preview shares the existing bounded read and hash verification.
  // Never send bytes as an inline type based only on database MIME metadata.
  async preview(owner:string,kind:'version'|'artifact',id:string){
    if(kind==='version'){
      const m=await this.modelInfo(owner,id);
      if(!m?.downloadPath)throw new FileError('NOT_FOUND');
      if(m.sourceBytes>65536)throw new FileError('RESOURCE_LIMIT');
      const f=await this.modelBytes(owner,id);
      if(f.data.length>65536)throw new FileError('RESOURCE_LIMIT');
      return {...f,format:'original' as const};
    }
    const a=await this.artifactInfo(owner,id);
    if(!a?.downloadPath)throw new FileError('NOT_FOUND');
    const name=a.fileName as keyof typeof types;
    if(!Object.hasOwn(types,name)||types[name]!==a.mediaType)throw new FileError('INTEGRITY_FAILED');
    const text=name==='bom.csv'||name==='model.json';
    if(a.bytes>(text?65536:MAX_ARTIFACT))throw new FileError('RESOURCE_LIMIT');
    const f=await this.artifactBytes(owner,id);
    if(f.name!==name||f.mediaType!==types[name]||f.data.length>(text?65536:MAX_ARTIFACT)||f.meta.sha256!==a.sha256)throw new FileError('INTEGRITY_FAILED');
    if(name==='instructions.pdf'&&(!f.data.subarray(0,5).equals(Buffer.from('%PDF-'))||!f.data.subarray(-128).toString('latin1').trimEnd().endsWith('%%EOF')))throw new FileError('INTEGRITY_FAILED');
    // artifactBytes already validates all PNG chunk CRCs and dimensions.
    return {...f,format:name.endsWith('.png')?'png' as const:name==='instructions.pdf'?'pdf' as const:name==='bom.csv'?'csv' as const:'json' as const};
  }
  async jobImage(owner:string,jobId:string){
    const job=await this.repo.getJob(owner,jobId);
    if(!job||job.status!=='completed')throw new FileError('NOT_FOUND');
    // Select only the stored PNG belonging to this exact completed job.
    // The existing image path still verifies owner, hash, length and PNG bytes.
    const images=await Promise.all(job.artifactIds.map((id:string)=>this.artifactInfo(owner,id)));
    const candidates=images.filter(a=>a?.jobId===jobId&&a.downloadPath&&a.mediaType==='image/png'&&['model.png','step.png'].includes(a.fileName));
    if(candidates.length!==1)throw new FileError(candidates.length?'INTEGRITY_FAILED':'NOT_FOUND');
    return this.image(owner,candidates[0]!.id);
  }
  async image(owner:string,id:string){
    // Check metadata first; refuse oversize without reading bytes.
    const a=await this.artifactInfo(owner,id);
    if(!a?.downloadPath||a.mediaType!=='image/png')throw new FileError('NOT_FOUND');
    if(a.bytes>4*1024*1024)throw new FileError('RESOURCE_LIMIT');
    const f=await this.artifactBytes(owner,id),p=pngSize(f.data);
    if(p.width>1024||p.height>1024)throw new FileError('RESOURCE_LIMIT');
    return {data:f.data.toString('base64'),meta:{...f.meta,...p}};
  }
  // Internal trusted controller handoff only. Never registered as MCP or HTTP.
  // DEV-009 must verify sandbox provenance and call this with verified worker outputs.
  async publishWorkerResult(owner:string,jobId:string,raw:unknown,files:ReadonlyMap<string,Buffer>,claimId?:string){
    const r=manifest.safeParse(raw);if(!r.success)throw new FileError('INTEGRITY_FAILED');
    const m=r.data;
    const names=m.artifacts.map(a=>a.file);
    if(new Set(names).size!==names.length||new Set(m.artifacts.map(a=>a.id)).size!==names.length||files.size!==names.length||!names.includes('model.json')||m.artifacts.reduce((n,a)=>n+a.bytes,0)>64*1024*1024)throw new FileError('INTEGRITY_FAILED');
    const expected:Record<string,string[]>={render:['model.png','model.json'],step:['step.png','model.json'],pdf:['instructions.pdf','model.json'],bom:['bom.csv','model.json'],all:['model.png','instructions.pdf','bom.csv','model.json']};
    if([...names].sort().join(',')!==[...expected[m.command]].sort().join(','))throw new FileError('INTEGRITY_FAILED');
    const prepared=m.artifacts.map(a=>{
      const b=files.get(a.file);if(!b||b.length!==a.bytes||sha256(b)!==a.sha256)throw new FileError('INTEGRITY_FAILED');
      verifyType(a.file,b,a);return {a,b};
    });
    return owned(this.pool,owner,async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
      const j=(await c.query('SELECT source_sha256,kind,dispatch_authorized,status,claim_id,cancel_requested FROM lego.jobs WHERE owner_id=$1 AND id=$2',[owner,jobId])).rows[0];
      if(!j)throw new FileError('NOT_FOUND');
      if(j.dispatch_authorized!==!!claimId)throw new FileError('INTEGRITY_FAILED');
      if(claimId){
        const locked=(await c.query('SELECT status,claim_id,cancel_requested FROM lego.jobs WHERE owner_id=$1 AND id=$2 FOR UPDATE',[owner,jobId])).rows[0];
        if(!locked||locked.status!=='running'||locked.claim_id!==claimId)throw new FileError('NEEDS_RECOVERY');
        if(locked.cancel_requested)throw new FileError('CANCELLED');
      }
      if(j.source_sha256!==m.source_sha256||(j.kind==='render'&&!['render','step'].includes(m.command))||(j.kind==='instructions'&&!['pdf','all'].includes(m.command)))throw new FileError('INTEGRITY_FAILED');
      const old=await c.query('SELECT id FROM lego.artifacts WHERE owner_id=$1 AND job_id=$2',[owner,jobId]);
      if(old.rowCount)throw new FileError('INTEGRITY_FAILED');
      const quota=(await c.query('SELECT coalesce(sum(bytes),0)::text AS n FROM lego.artifacts WHERE owner_id=$1 AND stored',[owner])).rows[0];
      if(Number(quota.n)+m.artifacts.reduce((n,a)=>n+a.bytes,0)>256*1024*1024)throw new FileError('RESOURCE_LIMIT');
      await lockStorage(c);
      const ids:string[]=[];
      for(const {a,b} of prepared){
        await this.storage.put(owner,b,a.sha256);
        const id=randomUUID();ids.push(id);
        await c.query('INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance,stored) VALUES($1,$2,$3,$4,$5,$6,$7,$8,true)',[id,owner,jobId,a.file,a.media_type,a.bytes,a.sha256,{rendererSourceSha256:m.provenance.renderer_source_sha256,ldrawSha256:m.provenance.ldraw_sha256,manifestVersion:1}]);
      }
      if(claimId){const done=await c.query("UPDATE lego.jobs SET status='completed',phase='terminal',finished_at=now(),safe_error=NULL WHERE owner_id=$1 AND id=$2 AND claim_id=$3 AND status='running' AND NOT cancel_requested",[owner,jobId,claimId]);if(done.rowCount!==1)throw new FileError('NEEDS_RECOVERY');}
      return ids;
    });
  }
}
