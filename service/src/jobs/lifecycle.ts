import type {Pool,PoolClient} from 'pg';
import {z} from 'zod';
import {owned,Repositories,RepoError} from '../repositories.js';
import {FileError} from '../files/errors.js';
import {PrivateStorage,lockStorage,MAX_OWNER_DISK_BYTES} from '../files/storage.js';
import type {Transfers} from '../files/transfer.js';
import type {ModalAccounts} from '../modal/accounts.js';
import {releaseSchema,type Release} from './contract.js';
import {DEFAULT_DAILY_JOBS,isDailyJobLimit} from './limits.js';

const uuid=z.string().uuid();
const cursorSchema=z.string().uuid().optional();
const limitSchema=z.number().int().min(1).max(100);
const idempotency=z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const base={modelId:uuid,idempotencyKey:idempotency,confirmCost:z.literal(true)};
export const renderShape={...base,view:z.enum(['iso','front','side','top']),width:z.number().int().min(128).max(2048),height:z.number().int().min(128).max(2048),step:z.number().int().min(1).max(200).optional()};
export const instructionsShape={...base,pageSize:z.literal('A4')};
const active=['queued','running','needs_recovery'];
// Backward-compatible export of the historical default, not effective policy.
export const MAX_DAILY_JOBS=DEFAULT_DAILY_JOBS;
export const MAX_MODEL_COUNT=100;
export const MAX_MODEL_BYTES=128*1024*1024;
export const MAX_ARTIFACT_BYTES=256*1024*1024;
function checked<T>(schema:z.ZodType<T>,v:unknown):T{
  const r=schema.safeParse(v);if(!r.success)throw new RepoError('INVALID_INPUT');return r.data;
}
async function ownerLock(c:PoolClient,owner:string){await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);}
export class Lifecycle{
  private sweepCursor='';
  private sweeping=false;
  constructor(private readonly pool:Pool,private readonly repo:Repositories,private readonly storage:PrivateStorage,private readonly files:Transfers,private readonly accounts:ModalAccounts,readonly release:Release|null,private readonly dailyLimit=DEFAULT_DAILY_JOBS){
    if(!isDailyJobLimit(dailyLimit))throw Error('Invalid LEGO_MAX_DAILY_JOBS');
    if(release)releaseSchema.parse(release);
  }
  get admissionEnabled(){return this.release!==null;}
  async queue(owner:string,kind:'render'|'instructions',input:unknown){
    if(!this.release)throw new FileError('JOB_ADMISSION_DISABLED');
    const req=kind==='render'?checked(z.strictObject(renderShape),input):checked(z.strictObject(instructionsShape),input);
    const options='view' in req?{views:[req.view],width:req.width,height:req.height,...(req.step===undefined?{}:{step:req.step})}:{pageSize:req.pageSize};
    // The repository resolves an existing idempotency receipt first and
    // rechecks it atomically at reservation. An explicitly confirmed new job
    // ensures the configured app exists, without compute, bound to the exact account revision.
    return this.repo.reserveJob(owner,{modelId:req.modelId,kind,options,idempotencyKey:req.idempotencyKey},this.release,{accountRevision:null,dailyLimit:this.dailyLimit,verifyAccount:()=>this.accounts.ensureAppRevision(owner)});
  }
  async cancel(owner:string,id:string){
    checked(uuid,id);
    return owned(this.pool,owner,async c=>{
      const r=await c.query('SELECT * FROM lego.cancel_owned_job($1)',[id]);
      const row=r.rows[0];return row?{status:row.status,cancelRequested:row.cancel_requested}:null;
    });
  }
  async quota(owner:string){
    return owned(this.pool,owner,async c=>{
      // Consistent owner snapshot: every upload, deletion and GC uses this lock.
      await ownerLock(c,owner);
      const m=(await c.query("SELECT count(*)::int AS n,coalesce(sum(source_bytes) FILTER (WHERE source_stored),0)::text AS bytes FROM lego.model_versions WHERE owner_id=$1 AND deleted_at IS NULL",[owner])).rows[0];
      const groups=(await c.query('SELECT count(*)::int AS n FROM lego.models WHERE owner_id=$1 AND deleted_at IS NULL',[owner])).rows[0].n;
      const a=(await c.query("SELECT coalesce(sum(bytes),0)::text AS bytes FROM lego.artifacts WHERE owner_id=$1 AND stored",[owner])).rows[0];
      const j=(await c.query("SELECT count(*) FILTER(WHERE created_at>now()-interval '24 hours' AND dispatch_authorized)::int AS daily,count(*) FILTER(WHERE status IN ('queued','running','needs_recovery'))::int AS active FROM lego.jobs WHERE owner_id=$1",[owner])).rows[0];
      return {models:groups,versions:m.n,sourceBytes:Number(m.bytes),artifactBytes:Number(a.bytes),physicalBytes:await this.storage.ownerUsage(owner),jobsLast24h:j.daily,activeJobs:j.active,limits:{models:MAX_MODEL_COUNT,versions:MAX_MODEL_COUNT,sourceBytes:MAX_MODEL_BYTES,artifactBytes:MAX_ARTIFACT_BYTES,physicalBytes:MAX_OWNER_DISK_BYTES,jobsPer24h:this.dailyLimit,activeJobs:1},retentionPolicy:'manual' as const,admissionEnabled:this.admissionEnabled};
    });
  }
  // Logical byte attribution only: shared content digests count once per
  // reference. Actual physical usage is exposed only at the owner level.
  async usageFor(owner:string,kind:'model'|'version',id:string){
    checked(uuid,id);
    return owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      const table=kind==='model'?'lego.models':'lego.model_versions';
      if(!(await c.query('SELECT id FROM '+table+' WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,id])).rowCount)return null;
      const column=kind==='model'?'model_id':'id';
      const r=(await c.query("WITH selected AS (SELECT id,source_stored,source_bytes FROM lego.model_versions WHERE owner_id=$1 AND "+column+"=$2 AND deleted_at IS NULL) SELECT (SELECT count(*)::int FROM selected) AS versions,(SELECT coalesce(sum(source_bytes) FILTER (WHERE source_stored),0)::text FROM selected) AS source,(SELECT coalesce(sum(a.bytes),0)::text FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id JOIN selected s ON s.id=j.version_id WHERE a.owner_id=$1 AND a.stored) AS artifacts",[owner,id])).rows[0];
      return {versions:r.versions,sourceBytes:Number(r.source),artifactBytes:Number(r.artifacts)};
    });
  }
  async listJobs(owner:string,cursor?:string,limit=20,modelId?:string,versionId?:string){
    checked(cursorSchema,cursor);checked(limitSchema,limit);checked(cursorSchema,modelId);checked(cursorSchema,versionId);
    if(modelId&&versionId)throw new RepoError('INVALID_INPUT');
    return owned(this.pool,owner,async c=>{
      if(modelId&&!(await c.query('SELECT id FROM lego.models WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,modelId])).rowCount)throw new RepoError('NOT_FOUND');
      if(versionId&&!(await c.query('SELECT id FROM lego.model_versions WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,versionId])).rowCount)throw new RepoError('NOT_FOUND');
      // Keep internal modelId=versionId and modelDeleted for the old portal;
      // the MCP boundary maps modelId to the logical group, versionDeleted to the tombstone.
      const rows=(await c.query('SELECT j.id,j.version_id AS "modelId",v.model_id AS "logicalModelId",v.version_number AS "versionNumber",j.kind,j.options,j.source_sha256 AS "sourceSha256",j.status,j.phase,j.safe_error AS "safeError",j.cancel_requested AS "cancelRequested",j.created_at AS "createdAt",j.started_at AS "startedAt",j.finished_at AS "finishedAt",v.deleted_at IS NOT NULL AS "modelDeleted",v.deleted_at IS NOT NULL AS "versionDeleted" FROM lego.jobs j JOIN lego.model_versions v ON v.owner_id=j.owner_id AND v.id=j.version_id AND v.source_sha256=j.source_sha256 WHERE j.owner_id=$1 AND ($2::uuid IS NULL OR j.id>$2::uuid) AND ($4::uuid IS NULL OR v.model_id=$4) AND ($5::uuid IS NULL OR j.version_id=$5) ORDER BY j.id LIMIT $3',[owner,cursor??null,limit+1,modelId??null,versionId??null])).rows;
      return {jobs:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1].id:null};
    });
  }
  async listArtifacts(owner:string,cursor?:string,limit=20,jobId?:string,versionId?:string){
    checked(cursorSchema,cursor);checked(limitSchema,limit);checked(cursorSchema,jobId);checked(cursorSchema,versionId);
    if(jobId&&versionId)throw new RepoError('INVALID_INPUT');
    return owned(this.pool,owner,async c=>{
      if(jobId&&!(await c.query('SELECT id FROM lego.jobs WHERE owner_id=$1 AND id=$2',[owner,jobId])).rowCount)throw new RepoError('NOT_FOUND');
      if(versionId&&!(await c.query('SELECT id FROM lego.model_versions WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL',[owner,versionId])).rowCount)throw new RepoError('NOT_FOUND');
      const rows=(await c.query('SELECT a.id,a.job_id AS "jobId",j.version_id AS "versionId",v.model_id AS "modelId",v.version_number AS "versionNumber",j.source_sha256 AS "sourceSha256",a.file_name AS "fileName",a.media_type AS "mediaType",a.bytes,a.sha256,a.stored,a.provenance,a.created_at AS "createdAt" FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id JOIN lego.model_versions v ON v.owner_id=j.owner_id AND v.id=j.version_id AND v.source_sha256=j.source_sha256 WHERE a.owner_id=$1 AND ($2::uuid IS NULL OR a.id>$2::uuid) AND ($4::uuid IS NULL OR a.job_id=$4) AND ($5::uuid IS NULL OR j.version_id=$5) ORDER BY a.id LIMIT $3',[owner,cursor??null,limit+1,jobId??null,versionId??null])).rows;
      const artifacts=rows.slice(0,limit).map(({stored,...a})=>({...a,availability:stored?'private_download':'metadata_only',downloadPath:stored?this.files.origin+'/download/artifact/'+a.id:null}));
      return {artifacts,nextCursor:rows.length>limit?rows[limit-1].id:null};
    });
  }
  // Portal projection: exact live version and original hash, independently
  // select latest retained completed files and bounded newest-first history.
  // No file reads or rendering; download/preview verifies actual bytes.
  async versionHistory(owner:string,modelId:string,versionId:string,cursor?:string,limit=20){
    checked(uuid,modelId);checked(uuid,versionId);checked(cursorSchema,cursor);checked(limitSchema,limit);
    return owned(this.pool,owner,async c=>{
      const v=(await c.query('SELECT source_sha256 FROM lego.model_versions WHERE owner_id=$1 AND model_id=$2 AND id=$3 AND deleted_at IS NULL',[owner,modelId,versionId])).rows[0];
      if(!v)throw new RepoError('NOT_FOUND');
      const args=[owner,versionId,v.source_sha256];
      const fields='a.id,a.job_id AS "jobId",a.file_name AS "fileName",a.bytes,a.media_type AS "mediaType",a.sha256,a.stored,a.created_at AS "createdAt",j.kind,j.options';
      const join=' FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id WHERE a.owner_id=$1 AND j.version_id=$2 AND j.source_sha256=$3';
      const toFile=({stored,...a}:any)=>({...a,downloadPath:stored?this.files.origin+'/download/artifact/'+a.id:null});
      const latest=(await c.query('SELECT DISTINCT ON (a.file_name) '+fields+join+" AND a.stored AND j.status='completed' ORDER BY a.file_name,a.created_at DESC,a.id DESC",args)).rows.map(toFile);
      if(cursor&&!(await c.query('SELECT id FROM lego.jobs WHERE owner_id=$1 AND version_id=$2 AND source_sha256=$3 AND id=$4',[...args,cursor])).rowCount)throw new RepoError('NOT_FOUND');
      const jobs=(await c.query('SELECT j.id,j.kind,j.options,j.status,j.phase,j.safe_error AS "safeError",j.cancel_requested AS "cancelRequested",j.created_at AS "createdAt",j.finished_at AS "finishedAt" FROM lego.jobs j WHERE j.owner_id=$1 AND j.version_id=$2 AND j.source_sha256=$3 AND ($4::uuid IS NULL OR (j.created_at,j.id)<(SELECT x.created_at,x.id FROM lego.jobs x WHERE x.owner_id=$1 AND x.version_id=$2 AND x.id=$4)) ORDER BY j.created_at DESC,j.id DESC LIMIT $5',[...args,cursor??null,limit+1])).rows;
      const visible=jobs.slice(0,limit);
      const artifacts=visible.length?(await c.query('SELECT '+fields+join+' AND a.job_id=ANY($4::uuid[]) ORDER BY a.job_id,a.file_name',[...args,visible.map(j=>j.id)])).rows.map(toFile):[];
      return {latest,jobs:visible.map(j=>({...j,artifacts:artifacts.filter(a=>a.jobId===j.id)})),nextCursor:jobs.length>limit?visible[limit-1].id:null};
    });
  }
  async pdf(owner:string,id:string){
    checked(uuid,id);const a=await this.files.artifactInfo(owner,id);
    if(!a||a.mediaType!=='application/pdf'||!a.downloadPath)return null;
    // Verify actual bytes before offering the authenticated download path.
    await this.files.artifactBytes(owner,id);return a;
  }
  // Caller holds the owner lock. Only terminal receipts may lose their files.
  // Never delete a version row referenced by a job: preserve no-replay receipts.
  private async scrubVersion(c:PoolClient,owner:string,id:string){
    const jobs=(await c.query('SELECT status FROM lego.jobs WHERE owner_id=$1 AND version_id=$2',[owner,id])).rows;
    if(jobs.some(j=>active.includes(j.status)))throw new RepoError('JOB_CONFLICT');
    await c.query('DELETE FROM lego.artifacts a USING lego.jobs j WHERE a.owner_id=$1 AND j.owner_id=$1 AND j.version_id=$2 AND a.job_id=j.id',[owner,id]);
    await c.query("UPDATE lego.model_versions SET name='[deleted]',source_stored=false,validation_summary=NULL,comment=NULL,deleted_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL",[owner,id]);
  }
  private async scrubModel(c:PoolClient,owner:string,id:string){
    await c.query("UPDATE lego.models SET name='[deleted]',description=NULL,deleted_at=now(),updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL",[owner,id]);
  }
  private async deleteVersionRows(c:PoolClient,owner:string,id:string,allowLast:boolean){
    const v=(await c.query('SELECT model_id,deleted_at FROM lego.model_versions WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!v)return null;
    if(v.deleted_at)return {deleted:true,alreadyDeleted:true};
    const n=(await c.query('SELECT count(*)::int AS n FROM lego.model_versions WHERE owner_id=$1 AND model_id=$2 AND deleted_at IS NULL',[owner,v.model_id])).rows[0].n;
    if(n===1&&!allowLast)throw new RepoError('JOB_CONFLICT');
    await this.scrubVersion(c,owner,id);
    if(n===1)await this.scrubModel(c,owner,v.model_id);
    else await c.query('UPDATE lego.models SET updated_at=now() WHERE owner_id=$1 AND id=$2',[owner,v.model_id]);
    return {deleted:true,alreadyDeleted:false};
  }
  private async gc(owner:string){
    return owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      const refs=(await c.query('SELECT source_sha256 AS digest FROM lego.model_versions WHERE owner_id=$1 AND source_stored AND deleted_at IS NULL UNION SELECT sha256 FROM lego.artifacts WHERE owner_id=$1 AND stored',[owner])).rows;
      await lockStorage(c);
      return this.storage.sweep(owner,new Set(refs.map(r=>r.digest)));
    });
  }
  private async afterDelete<T extends {deleted:boolean}>(owner:string,result:T|null){
    if(!result)return null;
    // GC only after committed metadata change. Periodic orphan GC retries.
    const cleanup=await this.gc(owner).then(()=>true,()=>false);
    return {...result,physicalCleanup:cleanup?'complete':'pending'};
  }
  // Internal v2 operation: last version may only be removed by whole-model delete.
  async deleteVersion(owner:string,versionId:string){
    checked(uuid,versionId);
    return this.afterDelete(owner,await owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      return this.deleteVersionRows(c,owner,versionId,false);
    }));
  }
  async deleteLogicalModel(owner:string,modelId:string){
    checked(uuid,modelId);
    return this.afterDelete(owner,await owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      const model=(await c.query('SELECT deleted_at FROM lego.models WHERE owner_id=$1 AND id=$2',[owner,modelId])).rows[0];
      if(!model)return null;
      if(model.deleted_at)return {deleted:true,alreadyDeleted:true};
      const versions=(await c.query('SELECT id FROM lego.model_versions WHERE owner_id=$1 AND model_id=$2 AND deleted_at IS NULL ORDER BY version_number',[owner,modelId])).rows;
      // A conflict on any version rolls back the complete transaction, before GC.
      for(const version of versions)await this.scrubVersion(c,owner,version.id);
      await this.scrubModel(c,owner,modelId);
      return {deleted:true,alreadyDeleted:false};
    }));
  }
  // Temporary v1 adapter: existing API/portal addresses one upload by version
  // ID, and must never implicitly delete other versions. Remove in C.
  async deleteModel(owner:string,id:string){
    checked(uuid,id);
    return this.afterDelete(owner,await owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      return this.deleteVersionRows(c,owner,id,true);
    }));
  }
  async deleteArtifact(owner:string,id:string){
    checked(uuid,id);
    const result=await owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      const a=(await c.query('SELECT job_id FROM lego.artifacts WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
      if(!a)return null;
      const j=(await c.query('SELECT status FROM lego.jobs WHERE owner_id=$1 AND id=$2',[owner,a.job_id])).rows[0];
      if(!j||active.includes(j.status))throw new RepoError('JOB_CONFLICT');
      await c.query('DELETE FROM lego.artifacts WHERE owner_id=$1 AND id=$2',[owner,id]);return {deleted:true};
    });
    if(!result)return null;
    const cleanup=await this.gc(owner).then(()=>true,()=>false);
    return {...result,physicalCleanup:cleanup?'complete':'pending'};
  }
  async collectOrphans(owner:string){
    checked(uuid,owner);
    return {removed:await this.gc(owner)};
  }
  async sweepBatch(){
    if(this.sweeping)return {owners:0,failed:0};
    this.sweeping=true;
    try{
      const names=await this.storage.owners();
      const page=names.filter(x=>x>this.sweepCursor).slice(0,25);
      if(!page.length){this.sweepCursor='';return {owners:0,failed:0};}
      let failed=0;
      for(const owner of page){try{await this.collectOrphans(owner);}catch{failed++;}this.sweepCursor=owner;}
      return {owners:page.length,failed};
    }finally{this.sweeping=false;}
  }
}
