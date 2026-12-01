import type {Pool} from 'pg';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {owned} from '../repositories.js';
import {releaseSchema,type Release} from './contract.js';

export type Claim={id:string;owner_id:string;model_id:string;source_sha256:string;kind:string;options:unknown;release:Release;claim_id:string;account_revision:string|null};
const uuid=z.string().uuid();
const fields='id,owner_id,model_id,source_sha256,kind,options,release,claim_id,account_revision';
export async function assertDispatchRole(pool:Pool){
  const r=(await pool.query("SELECT current_user AS role,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,has_schema_privilege(current_user,'lego_auth','USAGE') AS auth,has_schema_privilege(current_user,'lego_modal','USAGE') AS modal FROM pg_roles WHERE rolname=current_user")).rows[0];
  if(!r||r.role!=='lego_dispatch_runtime'||r.rolsuper||r.rolbypassrls||r.rolcreaterole||r.rolcreatedb||r.auth||r.modal)throw Error('Restricted dispatcher role required');
  const q=(await pool.query("SELECT relrowsecurity,relforcerowsecurity,pg_has_role(current_user,relowner,'MEMBER') AS can_own FROM pg_class WHERE oid IN ('lego.jobs'::regclass,'lego.models'::regclass,'lego.artifacts'::regclass)"));
  if(q.rowCount!==3||q.rows.some(x=>!x.relrowsecurity||!x.relforcerowsecurity||x.can_own))throw Error('Dispatcher isolation missing');
}
export class DispatchQueue{
  constructor(private readonly pool:Pool,private readonly release:Release,private readonly requireAccountBinding=false){releaseSchema.parse(release);}
  async claim():Promise<Claim|null>{
    const c=await this.pool.connect();let destroy=false;
    try{
      await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='5s'");
      await c.query('SELECT pg_advisory_xact_lock(17439001,9001)');
      const n=(await c.query("SELECT count(*)::int AS n FROM lego.jobs WHERE dispatch_authorized AND status IN ('running','needs_recovery')")).rows[0].n;
      if(n>=4){await c.query('COMMIT');return null;}
      const r=await c.query<Claim>("WITH candidate AS (SELECT id FROM lego.jobs WHERE dispatch_authorized AND status='queued' AND NOT cancel_requested AND release=$2::jsonb AND (NOT $3::boolean OR account_revision IS NOT NULL) ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1) UPDATE lego.jobs j SET status='running',claim_id=$1,phase='preflight',started_at=now(),heartbeat_at=now() FROM candidate WHERE j.id=candidate.id RETURNING "+fields.split(',').map(x=>'j.'+x).join(','),[randomUUID(),this.release,this.requireAccountBinding]);
      await c.query('COMMIT');return r.rows[0]??null;
    }catch(e){try{await c.query('ROLLBACK');}catch{destroy=true;}throw e;}finally{c.release(destroy);}
  }
  async beat(j:Claim,phase?:string,sandbox?:string){
    const r=await this.pool.query("UPDATE lego.jobs SET heartbeat_at=now(),phase=coalesce($4,phase),sandbox_id=coalesce($5,sandbox_id) WHERE owner_id=$1 AND id=$2 AND claim_id=$3 AND dispatch_authorized AND status='running' RETURNING cancel_requested",[j.owner_id,j.id,j.claim_id,phase??null,sandbox??null]);
    return r.rows[0]&&!r.rows[0].cancel_requested;
  }
  async finish(j:Claim,status:'failed'|'cancelled'|'needs_recovery',code:string){
    const r=await this.pool.query("UPDATE lego.jobs SET status=CASE WHEN cancel_requested AND $4<>'needs_recovery' THEN 'cancelled' ELSE $4 END,phase='terminal',safe_error=CASE WHEN cancel_requested AND $4<>'needs_recovery' THEN 'CANCELLED' ELSE $5 END,finished_at=now() WHERE owner_id=$1 AND id=$2 AND claim_id=$3 AND status='running' RETURNING status",[j.owner_id,j.id,j.claim_id,status,code]);
    return r.rows[0]?.status??'needs_recovery';
  }
  async cancel(owner:string,id:string){
    uuid.parse(owner);uuid.parse(id);
    return owned(this.pool,owner,async c=>{
      const r=await c.query("UPDATE lego.jobs SET cancel_requested=true,status=CASE WHEN status='queued' THEN 'cancelled' ELSE status END,phase=CASE WHEN status='queued' THEN 'terminal' ELSE phase END,finished_at=CASE WHEN status='queued' THEN now() ELSE finished_at END,safe_error=CASE WHEN status='queued' THEN 'CANCELLED' ELSE safe_error END WHERE owner_id=$1 AND id=$2 AND dispatch_authorized AND status IN ('queued','running','needs_recovery') RETURNING status,cancel_requested",[owner,id]);
      if(r.rowCount)return r.rows[0];
      return (await c.query("SELECT status,cancel_requested FROM lego.jobs WHERE owner_id=$1 AND id=$2 AND dispatch_authorized",[owner,id])).rows[0]??null;
    });
  }
  async quarantine(){
    return (await this.pool.query("UPDATE lego.jobs SET status='needs_recovery',phase='terminal',safe_error='NEEDS_RECOVERY',finished_at=now() WHERE dispatch_authorized AND status='running' AND heartbeat_at<now()-interval '90 seconds'")).rowCount;
  }
  // Internal operator-only acknowledgement after provider/operator confirms terminal state.
  // Never exposes a replay transition. The caller must independently verify cleanup.
  async acknowledgeRecovery(owner:string,id:string,claim:string,confirmation:'confirmed_stopped'){
    uuid.parse(owner);uuid.parse(id);uuid.parse(claim);
    if(confirmation!=='confirmed_stopped')throw Error('Recovery confirmation required');
    return (await this.pool.query("UPDATE lego.jobs SET status=CASE WHEN cancel_requested THEN 'cancelled' ELSE 'failed' END,safe_error=CASE WHEN cancel_requested THEN 'CANCELLED' ELSE 'NEEDS_RECOVERY' END,finished_at=now() WHERE owner_id=$1 AND id=$2 AND claim_id=$3 AND status='needs_recovery' RETURNING status",[owner,id,claim])).rows[0]?.status??null;
  }
}
