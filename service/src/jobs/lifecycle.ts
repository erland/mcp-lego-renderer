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
const MODEL_DAYS=90,ARTIFACT_DAYS=30;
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
      const m=(await c.query("SELECT count(*)::int AS n,coalesce(sum(source_bytes),0)::text AS bytes FROM lego.model_versions WHERE owner_id=$1 AND source_stored AND deleted_at IS NULL",[owner])).rows[0];
      const a=(await c.query("SELECT coalesce(sum(bytes),0)::text AS bytes FROM lego.artifacts WHERE owner_id=$1 AND stored",[owner])).rows[0];
      const j=(await c.query("SELECT count(*) FILTER(WHERE created_at>now()-interval '24 hours' AND dispatch_authorized)::int AS daily,count(*) FILTER(WHERE status IN ('queued','running','needs_recovery'))::int AS active FROM lego.jobs WHERE owner_id=$1",[owner])).rows[0];
      return {models:m.n,sourceBytes:Number(m.bytes),artifactBytes:Number(a.bytes),jobsLast24h:j.daily,activeJobs:j.active,limits:{models:MAX_MODEL_COUNT,sourceBytes:MAX_MODEL_BYTES,artifactBytes:MAX_ARTIFACT_BYTES,physicalBytes:MAX_OWNER_DISK_BYTES,jobsPer24h:this.dailyLimit,activeJobs:1},retentionDays:{models:MODEL_DAYS,artifacts:ARTIFACT_DAYS},admissionEnabled:this.admissionEnabled};
    });
  }
  async listJobs(owner:string,cursor?:string,limit=20){
    checked(cursorSchema,cursor);checked(limitSchema,limit);
    return owned(this.pool,owner,async c=>{
      const rows=(await c.query('SELECT j.id,j.version_id AS "modelId",j.kind,j.status,j.phase,j.safe_error AS "safeError",j.cancel_requested AS "cancelRequested",j.created_at AS "createdAt",j.started_at AS "startedAt",j.finished_at AS "finishedAt",m.deleted_at IS NOT NULL AS "modelDeleted" FROM lego.jobs j JOIN lego.model_versions m ON m.owner_id=j.owner_id AND m.id=j.version_id WHERE j.owner_id=$1 AND ($2::uuid IS NULL OR j.id>$2::uuid) ORDER BY j.id LIMIT $3',[owner,cursor??null,limit+1])).rows;
      return {jobs:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1].id:null};
    });
  }
  async listArtifacts(owner:string,cursor?:string,limit=20,jobId?:string){
    checked(cursorSchema,cursor);checked(limitSchema,limit);checked(cursorSchema,jobId);
    return owned(this.pool,owner,async c=>{
      if(jobId&&!(await c.query('SELECT id FROM lego.jobs WHERE owner_id=$1 AND id=$2',[owner,jobId])).rowCount)throw new RepoError('NOT_FOUND');
      const rows=(await c.query('SELECT id,job_id AS "jobId",file_name AS "fileName",media_type AS "mediaType",bytes,sha256,stored,created_at AS "createdAt" FROM lego.artifacts WHERE owner_id=$1 AND ($2::uuid IS NULL OR id>$2::uuid) AND ($4::uuid IS NULL OR job_id=$4) ORDER BY id LIMIT $3',[owner,cursor??null,limit+1,jobId??null])).rows;
      const artifacts=rows.slice(0,limit).map(({stored,...a})=>({...a,downloadPath:stored?this.files.origin+'/download/artifact/'+a.id:null}));
      return {artifacts,nextCursor:rows.length>limit?rows[limit-1].id:null};
    });
  }
  async pdf(owner:string,id:string){
    checked(uuid,id);const a=await this.files.artifactInfo(owner,id);
    if(!a||a.mediaType!=='application/pdf'||!a.downloadPath)return null;
    // Verify actual bytes before offering the authenticated download path.
    await this.files.artifactBytes(owner,id);return a;
  }
  private async deleteModelRows(c:PoolClient,owner:string,id:string,skipActive:boolean){
    const m=(await c.query('SELECT id,model_id,deleted_at FROM lego.model_versions WHERE owner_id=$1 AND id=$2',[owner,id])).rows[0];
    if(!m)return null;
    if(m.deleted_at)return {deleted:true,alreadyDeleted:true};
    // Reservation/publication/deletion use one owner lock. A terminal job cannot become active; an active job observed here blocks deletion.
    const jobs=(await c.query('SELECT status FROM lego.jobs WHERE owner_id=$1 AND version_id=$2',[owner,id])).rows;
    if(jobs.some(j=>active.includes(j.status))){if(skipActive)return null;throw new RepoError('JOB_CONFLICT');}
    await c.query('DELETE FROM lego.artifacts a USING lego.jobs j WHERE a.owner_id=$1 AND j.owner_id=$1 AND j.version_id=$2 AND a.job_id=j.id',[owner,id]);
    await c.query("UPDATE lego.model_versions SET name='[deleted]',source_stored=false,validation_summary=NULL,comment=NULL,deleted_at=now() WHERE owner_id=$1 AND id=$2",[owner,id]);
    // Transitional v1 deletion addresses a version. If the last live version
    // disappears, scrub the logical model too; B2 adds explicit group deletion.
    await c.query("UPDATE lego.models SET name='[deleted]',description=NULL,deleted_at=now(),updated_at=now() WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM lego.model_versions WHERE owner_id=$1 AND model_id=$2 AND deleted_at IS NULL)",[owner,m.model_id]);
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
  async deleteModel(owner:string,id:string){
    checked(uuid,id);
    const result=await owned(this.pool,owner,async c=>{await ownerLock(c,owner);return this.deleteModelRows(c,owner,id,false);});
    if(!result)return null;
    // GC runs only after committed metadata removal. If it fails, retention retries.
    const cleanup=await this.gc(owner).then(()=>true,()=>false);
    return {...result,physicalCleanup:cleanup?'complete':'pending'};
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
  async expireOwner(owner:string){
    checked(uuid,owner);
    const counts=await owned(this.pool,owner,async c=>{
      await ownerLock(c,owner);
      const old=(await c.query("SELECT id FROM lego.model_versions WHERE owner_id=$1 AND deleted_at IS NULL AND created_at<now()-interval '90 days' ORDER BY created_at,id LIMIT 100",[owner])).rows;
      let models=0;
      for(const m of old)if(await this.deleteModelRows(c,owner,m.id,true))models++;
      // Only terminal jobs can lose result bytes. A terminal job never re-enters queue.
      const a=await c.query("DELETE FROM lego.artifacts a USING lego.jobs j WHERE a.owner_id=$1 AND j.owner_id=$1 AND a.job_id=j.id AND a.created_at<now()-interval '30 days' AND j.status IN ('completed','failed','cancelled')",[owner]);
      return {models,artifacts:a.rowCount??0};
    });
    const removed=await this.gc(owner);
    return {...counts,removed};
  }
  async sweepBatch(){
    if(this.sweeping)return {owners:0,failed:0};
    this.sweeping=true;
    try{
      const names=await this.storage.owners();
      const page=names.filter(x=>x>this.sweepCursor).slice(0,25);
      if(!page.length){this.sweepCursor='';return {owners:0,failed:0};}
      let failed=0;
      for(const owner of page){try{await this.expireOwner(owner);}catch{failed++;}this.sweepCursor=owner;}
      return {owners:page.length,failed};
    }finally{this.sweeping=false;}
  }
}
