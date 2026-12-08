import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import {boundRole,assertRls} from './db-roles.js';
import { z } from 'zod';
import {plan,releaseSchema,type Release} from './jobs/contract.js';
import {isDailyJobLimit} from './jobs/limits.js';

const uuid=z.string().uuid();
const sha=z.string().regex(/^[0-9a-f]{64}$/);
export class RepoError extends Error {
  constructor(public readonly code:'NOT_FOUND'|'INVALID_INPUT'|'JOB_CONFLICT'|'DB_UNAVAILABLE'|'MODAL_NOT_CONNECTED'|'RESOURCE_LIMIT'|'BUILD_SEQUENCE_REQUIRED') {super(code);}
}
function parse<T>(s:z.ZodType<T>, value:unknown):T {
  const result=s.safeParse(value);
  if(!result.success) throw new RepoError('INVALID_INPUT');
  return result.data;
}
// Validate runtime role independently of the migration credentials.
export async function assertRuntimeRole(pool:Pool) {
  const {sharedOwner}=await boundRole(pool,'runtime');
  await assertRls(pool,['lego.models','lego.model_versions','lego.jobs','lego.artifacts'],sharedOwner);
}
// Transaction-local owner context; explicit owner predicates are also required.
export async function owned<T>(pool:Pool, owner:string, work:(db:PoolClient)=>Promise<T>):Promise<T> {
  const id=parse(uuid,owner);
  const c=await pool.connect();let destroy=false;
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('lego.owner_id',$1,true),set_config('statement_timeout','5000',true)",[id]);
    const v=await work(c);
    await c.query('COMMIT');return v;
  } catch(e) {
    try { await c.query('ROLLBACK'); } catch {destroy=true;}
    throw e;
  } finally {c.release(destroy);}
}

const modelInput=z.strictObject({name:z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/),sourceSha256:sha,sourceBytes:z.number().int().min(1).max(8388608),validationStatus:z.enum(['pending','valid','invalid']).default('pending')});
const renderOptions=z.strictObject({views:z.array(z.enum(['iso','front','side','top'])).min(1).max(4).refine(v=>new Set(v).size===v.length),width:z.number().int().min(128).max(2048),height:z.number().int().min(128).max(2048),step:z.number().int().min(1).max(200).optional()});
const jobInput=z.discriminatedUnion('kind',[
  z.strictObject({modelId:uuid,kind:z.literal('render'),options:renderOptions,idempotencyKey:z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/)}),
  z.strictObject({modelId:uuid,kind:z.literal('instructions'),options:z.strictObject({pageSize:z.literal('A4')}),idempotencyKey:z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/)})
]);
const fileTypes={'model.png':'image/png','step.png':'image/png','instructions.pdf':'application/pdf','bom.csv':'text/csv','model.json':'application/json'} as const;
const artifactInput=z.strictObject({jobId:uuid,fileName:z.enum(['model.png','step.png','instructions.pdf','bom.csv','model.json']),mediaType:z.string(),bytes:z.number().int().min(1).max(33554432),sha256:sha,provenance:z.strictObject({rendererSourceSha256:sha,ldrawSha256:sha,manifestVersion:z.literal(1)})}).refine(a=>fileTypes[a.fileName]===a.mediaType);
const modelCols='id,name,model_id AS "logicalModelId",version_number AS "versionNumber",comment,source_sha256 AS "sourceSha256",source_bytes AS "sourceBytes",validation_status AS "validationStatus",created_at AS "createdAt"';
// Logical model name is authoritative; the legacy version-table name is
// retained solely for the existing immutable schema and tombstone constraint.
const versionReadCols='v.id,m.name,v.model_id AS "logicalModelId",v.version_number AS "versionNumber",v.comment,v.source_sha256 AS "sourceSha256",v.source_bytes AS "sourceBytes",v.validation_status AS "validationStatus",v.created_at AS "createdAt"';
const versionReadJoin=' FROM lego.model_versions v JOIN lego.models m ON m.owner_id=v.owner_id AND m.id=v.model_id WHERE v.owner_id=$1 AND v.deleted_at IS NULL AND m.deleted_at IS NULL';
const jobCols='id,version_id AS "modelId",source_sha256 AS "sourceSha256",kind,options,status,phase,safe_error AS "safeError",cancel_requested AS "cancelRequested",started_at AS "startedAt",finished_at AS "finishedAt",created_at AS "createdAt"';
const artifactCols='id,job_id AS "jobId",file_name AS "fileName",media_type AS "mediaType",bytes,sha256,provenance,created_at AS "createdAt"';
function conflict(e:unknown):never {
  if(typeof e==='object'&&e!==null&&'code' in e) {
    if(e.code==='23505') throw new RepoError('JOB_CONFLICT');
    if(e.code==='23503') throw new RepoError('NOT_FOUND');
  }
  throw e;
}
// B1 internal bridge: old public modelId still addresses one immutable upload.
// All callers hold the owner transaction lock; a new logical model and its
// first version are committed atomically. C changes the external contract.
type VersionInsert={name?:string;description?:string;logicalModelId?:string;comment?:string;sourceSha256:string;sourceBytes:number;validationStatus:'pending'|'valid'|'invalid';sourceStored?:boolean;validationSummary?:unknown};
export async function insertModelVersion(c:PoolClient,owner:string,input:VersionInsert){
  let logicalModelId:string,name:string,versionNumber:number;
  if(input.logicalModelId!==undefined){
    const row=(await c.query('UPDATE lego.models SET next_version_number=next_version_number+1,updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id,name,next_version_number-1 AS number',[owner,input.logicalModelId])).rows[0];
    if(!row)throw new RepoError('NOT_FOUND');
    logicalModelId=row.id;name=row.name;versionNumber=row.number;
  }else{
    logicalModelId=randomUUID();name=parse(modelInput.shape.name,input.name);versionNumber=1;
    await c.query('INSERT INTO lego.models(id,owner_id,name,description) VALUES($1,$2,$3,$4)',[logicalModelId,owner,name,input.description??null]);
  }
  return (await c.query('INSERT INTO lego.model_versions(id,owner_id,model_id,version_number,name,comment,source_sha256,source_bytes,validation_status,source_stored,validation_summary) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING '+modelCols,[randomUUID(),owner,logicalModelId,versionNumber,name,input.comment??null,input.sourceSha256,input.sourceBytes,input.validationStatus,input.sourceStored??false,input.validationSummary??null])).rows[0];
}
export const libraryName=modelInput.shape.name;
export const libraryNote=z.string().trim().max(1000).regex(/^[^\x00-\x1f\x7f]*$/);
export const librarySort=z.enum(['recent','name']);
const libraryLimit=z.number().int().min(1).max(100);
// Live model/versions are bounded by the existing 100-version quota.
// Read one ordered snapshot, and require cursor to belong to its filter.
function libraryPage(rows:any[],cursor:string|undefined,limit:number,key:string){
  const start=cursor===undefined?0:rows.findIndex(r=>r[key]===cursor)+1;
  if(cursor!==undefined&&start===0)throw new RepoError('NOT_FOUND');
  const items=rows.slice(start,start+limit);
  return {items,nextCursor:start+limit<rows.length?items[items.length-1][key]:null};
}
const librarySql="SELECT m.id AS \"modelId\",m.name,m.description,m.created_at AS \"createdAt\",m.updated_at AS \"updatedAt\",\nv.id AS \"latestVersionId\",v.version_number AS \"latestVersionNumber\",v.validation_summary AS \"latestValidation\",\nv.validation_status AS \"latestValidationStatus\",\n(SELECT j.status FROM lego.jobs j WHERE j.owner_id=m.owner_id AND j.version_id=v.id AND j.source_sha256=v.source_sha256 ORDER BY j.created_at DESC,j.id DESC LIMIT 1) AS \"latestJobStatus\",\n(SELECT a.id FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id WHERE a.owner_id=m.owner_id AND j.version_id=v.id AND j.source_sha256=v.source_sha256 AND j.status='completed' AND a.stored AND a.file_name='model.png' AND a.media_type='image/png' ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS \"latestImageId\",\n(SELECT count(*)::int FROM lego.model_versions x WHERE x.owner_id=m.owner_id AND x.model_id=m.id AND x.deleted_at IS NULL) AS \"versionCount\",\ngreatest(m.updated_at,coalesce((SELECT max(greatest(j.created_at,j.finished_at)) FROM lego.jobs j JOIN lego.model_versions x ON x.owner_id=j.owner_id AND x.id=j.version_id WHERE x.owner_id=m.owner_id AND x.model_id=m.id AND x.deleted_at IS NULL),m.updated_at)) AS \"activityAt\"\nFROM lego.models m JOIN LATERAL (SELECT id,version_number,validation_summary,validation_status,source_sha256 FROM lego.model_versions x WHERE x.owner_id=m.owner_id AND x.model_id=m.id AND x.deleted_at IS NULL ORDER BY version_number DESC LIMIT 1) v ON true WHERE m.owner_id=$1 AND m.deleted_at IS NULL";
export class Repositories {
  constructor(private readonly pool:Pool) {}
  // Internal metadata methods only. DEV-007 must actually verify bytes and preflight before marking valid.
  async createModel(owner:string,input:unknown) {
    const m=parse(modelInput,input);
    return owned(this.pool,owner,async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
      const n=(await c.query('SELECT count(*)::int AS n FROM lego.model_versions WHERE owner_id=$1 AND deleted_at IS NULL',[owner])).rows[0].n;
      if(n>=100)throw new RepoError('RESOURCE_LIMIT');
      return insertModelVersion(c,owner,m);
    });
  }
  async getModel(owner:string,id:string) {
    parse(uuid,id);
    return owned(this.pool,owner,async c=>(await c.query('SELECT '+versionReadCols+versionReadJoin+' AND v.id=$2',[owner,id])).rows[0]??null);
  }
  async listModels(owner:string,cursor?:string,limit=20) {
    if(cursor!==undefined)parse(uuid,cursor);parse(z.number().int().min(1).max(100),limit);
    return owned(this.pool,owner,async c=>{
      const r=await c.query('SELECT '+versionReadCols+versionReadJoin+' AND ($2::uuid IS NULL OR v.id>$2::uuid) ORDER BY v.id LIMIT $3',[owner,cursor??null,limit+1]);
      return {models:r.rows.slice(0,limit),nextCursor:r.rows.length>limit?r.rows[limit-1].id:null};
    });
  }
  async listLibraryModels(owner:string,query='',sort:'recent'|'name'='recent',cursor?:string,limit=20){
    parse(z.string().max(120),query);parse(librarySort,sort);parse(libraryLimit,limit);
    if(cursor!==undefined)parse(uuid,cursor);
    return owned(this.pool,owner,async c=>{
      const order=sort==='name'?'lower(m.name),m.id':'"activityAt" DESC,m.id';
      const rows=(await c.query(librarySql+' AND ($2::text=\'\' OR strpos(lower(m.name),lower($2))>0) ORDER BY '+order+' LIMIT 101',[owner,query])).rows;
      if(rows.length>100)throw new RepoError('RESOURCE_LIMIT');
      const p=libraryPage(rows,cursor,limit,'modelId');
      return {models:p.items,nextCursor:p.nextCursor};
    });
  }
  async getLibraryModel(owner:string,id:string){
    parse(uuid,id);
    return owned(this.pool,owner,async c=>(await c.query(librarySql+' AND m.id=$2',[owner,id])).rows[0]??null);
  }
  async renameLibraryModel(owner:string,id:string,name:string,description?:string){
    parse(uuid,id);name=parse(libraryName,name);
    if(description!==undefined)description=parse(libraryNote,description);
    return owned(this.pool,owner,async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
      const row=(await c.query('UPDATE lego.models SET name=$3,description=coalesce($4::text,description),updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id',[owner,id,name,description??null])).rows[0];
      if(!row)return null;
      return (await c.query(librarySql+' AND m.id=$2',[owner,id])).rows[0]??null;
    });
  }
  async listVersions(owner:string,modelId:string,cursor?:string,limit=20){
    parse(uuid,modelId);if(cursor!==undefined)parse(uuid,cursor);parse(libraryLimit,limit);
    return owned(this.pool,owner,async c=>{
      if(!(await c.query('SELECT id FROM lego.models WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,modelId])).rowCount)throw new RepoError('NOT_FOUND');
      const rows=(await c.query('SELECT '+versionReadCols+',v.source_stored AS "sourceStored",v.validation_summary AS validation'+versionReadJoin+' AND v.model_id=$2 ORDER BY v.version_number DESC LIMIT 101',[owner,modelId])).rows;
      if(rows.length>100)throw new RepoError('RESOURCE_LIMIT');
      const p=libraryPage(rows,cursor,limit,'id');return {versions:p.items,nextCursor:p.nextCursor};
    });
  }
  // Internal modelId is the version UUID until the portal conversion. Derive
  // public provenance from the immutable, owner-bound FK even for tombstones.
  private async jobProvenance(c:PoolClient,owner:string,j:any){
    const v=(await c.query('SELECT model_id AS "logicalModelId",version_number AS "versionNumber",deleted_at IS NOT NULL AS "versionDeleted" FROM lego.model_versions WHERE owner_id=$1 AND id=$2',[owner,j.modelId])).rows[0];
    if(!v)throw new RepoError('NOT_FOUND');
    return {...j,...v};
  }
  async reserveJob(owner:string,input:unknown,dispatchRelease?:Release,admission?:{accountRevision:string|null;dailyLimit:number;verifyAccount?:()=>Promise<string>}) {
    const j=parse(jobInput,input);
    const release=dispatchRelease===undefined?null:parse(releaseSchema,dispatchRelease);
    if(release){try{plan(j.kind,j.options);}catch{throw new RepoError('INVALID_INPUT');}}
    if(admission&&(!release||!isDailyJobLimit(admission.dailyLimit)))throw new RepoError('INVALID_INPUT');
    const fingerprint=createHash('sha256').update(JSON.stringify([j.modelId,j.kind,j.options])).digest('hex');
    const receipt=async(c:PoolClient)=>{
      const old=(await c.query('SELECT '+jobCols+',request_sha256,dispatch_authorized,account_revision FROM lego.jobs WHERE owner_id=$1 AND idempotency_key=$2',[owner,j.idempotencyKey])).rows[0];
      if(!old)return null;
      if(old.request_sha256!==fingerprint||old.dispatch_authorized!==!!release||admission&&!old.account_revision)throw new RepoError('JOB_CONFLICT');
      const {request_sha256,dispatch_authorized,account_revision,...safe}=old;return this.jobProvenance(c,owner,safe);
    };
    // Existing receipts remain readable after account loss; never hold a DB
    // transaction or owner lock while making the metadata-only provider RPC.
    let accountRevision=admission?.accountRevision??null;
    if(admission?.verifyAccount){
      const existing=await owned(this.pool,owner,receipt);if(existing)return existing;
      try{accountRevision=await admission.verifyAccount();}
      catch(e){const raced=await owned(this.pool,owner,receipt);if(raced)return raced;throw e;}
    }
    return owned(this.pool,owner,async c=>{
      // Serialize reservations for one owner, not all users. Unique indexes remain the final guard.
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
      const old=await receipt(c);
      if(old)return old;
      if(admission){
        if(!accountRevision)throw new RepoError('MODAL_NOT_CONNECTED');
        parse(uuid,accountRevision);
        const n=(await c.query("SELECT count(*)::int AS n FROM lego.jobs WHERE owner_id=$1 AND dispatch_authorized AND created_at>now()-interval '24 hours'",[owner])).rows[0].n;
        if(n>=admission.dailyLimit)throw new RepoError('RESOURCE_LIMIT');
        const a=(await c.query("SELECT coalesce(sum(bytes),0)::text AS n FROM lego.artifacts WHERE owner_id=$1 AND stored",[owner])).rows[0];
        if(Number(a.n)+64*1024*1024>256*1024*1024)throw new RepoError('RESOURCE_LIMIT');
      }
      const m=(await c.query('SELECT source_sha256,source_stored,validation_summary FROM lego.model_versions WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL AND validation_status=\'valid\'',[owner,j.modelId])).rows[0];
      if(!m||release&&!m.source_stored)throw new RepoError('NOT_FOUND');
      if(release){
        const p=plan(j.kind,j.options),s=m.validation_summary;
        if(!s)throw new RepoError('INVALID_INPUT');
        if((p.command==='step'||p.command==='all')&&!s.hasSequence)throw new RepoError(admission?'BUILD_SEQUENCE_REQUIRED':'INVALID_INPUT');
        if(p.step!==null&&p.step>s.steps)throw new RepoError('INVALID_INPUT');
      }
      try {
        const row=(await c.query('INSERT INTO lego.jobs(id,owner_id,version_id,source_sha256,kind,options,idempotency_key,request_sha256,dispatch_authorized,release,account_revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING '+jobCols,[randomUUID(),owner,j.modelId,m.source_sha256,j.kind,j.options,j.idempotencyKey,fingerprint,!!release,release,accountRevision])).rows[0];
        return this.jobProvenance(c,owner,row);
      }catch(e){return conflict(e);}
    });
  }
  async getJob(owner:string,id:string) {
    parse(uuid,id);
    return owned(this.pool,owner,async c=>{
      const j=(await c.query('SELECT '+jobCols+' FROM lego.jobs WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
      if(!j)return null;
      const a=await c.query('SELECT id FROM lego.artifacts WHERE owner_id=$1 AND job_id=$2 ORDER BY id',[owner,id]);
      return this.jobProvenance(c,owner,{...j,artifactIds:a.rows.map(r=>r.id)});
    });
  }
  async recordArtifact(owner:string,input:unknown) {
    const a=parse(artifactInput,input);
    return owned(this.pool,owner,async c=>{
      const j=await c.query('SELECT id FROM lego.jobs WHERE owner_id=$1 AND id=$2 AND NOT dispatch_authorized',[owner,a.jobId]);
      if(!j.rowCount)throw new RepoError('NOT_FOUND');
      try{return (await c.query('INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING '+artifactCols,[randomUUID(),owner,a.jobId,a.fileName,a.mediaType,a.bytes,a.sha256,a.provenance])).rows[0];}catch(e){return conflict(e);}
    });
  }
  async getArtifact(owner:string,id:string) {
    parse(uuid,id);
    return owned(this.pool,owner,async c=>(await c.query('SELECT a.id,a.job_id AS "jobId",a.file_name AS "fileName",a.media_type AS "mediaType",a.bytes,a.sha256,a.provenance,a.created_at AS "createdAt",j.version_id AS "versionId",v.model_id AS "modelId",v.version_number AS "versionNumber",j.source_sha256 AS "sourceSha256" FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id JOIN lego.model_versions v ON j.owner_id=v.owner_id AND j.version_id=v.id AND j.source_sha256=v.source_sha256 WHERE a.owner_id=$1 AND a.id=$2',[owner,id])).rows[0]??null);
  }
}
