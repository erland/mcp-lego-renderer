import pg from 'pg';
import {dispatchDatabaseUrl} from '../db-roles.js';
import {z} from 'zod';
import {DispatchQueue,assertDispatchRole} from '../jobs/queue.js';
const args=process.argv.slice(2);
if(process.env.LEGO_ENABLE_MODAL_DISPATCH==='1'||process.env.LEGO_ENABLE_JOB_ADMISSION==='1')throw Error('Recovery requires offline admission and dispatcher');
const url=dispatchDatabaseUrl(process.env);
const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:5000});
try{
  await assertDispatchRole(pool);
  if(args.length===1&&args[0]==='list'){
    const r=await pool.query("SELECT id,owner_id,claim_id,sandbox_id,phase,status,heartbeat_at FROM lego.jobs WHERE dispatch_authorized AND status IN ('queued','running','needs_recovery') ORDER BY created_at,id LIMIT 100");
    console.log(JSON.stringify(r.rows));
  }else if(args.length===5&&args[0]==='acknowledge'&&args[4]==='confirmed_stopped'){
    const [owner,id,claim]=args.slice(1,4).map(x=>z.string().uuid().parse(x));
    const q=new DispatchQueue(pool,{image:'ghcr.io/invalid/recovery@sha256:'+'0'.repeat(64),rendererSourceSha256:'0'.repeat(64),ldrawSha256:'0'.repeat(64)});
    const result=await q.acknowledgeRecovery(owner,id,claim,'confirmed_stopped');
    if(!result)throw Error('No matching quarantined claim');
    console.log(JSON.stringify({status:result}));
  }else if(args.length===2&&args[0]==='restore-fence'&&args[1]==='confirmed_all_compute_stopped'){
    // A restore may resurrect old queued or running receipts. Never dispatch them.
    const r=await pool.query("UPDATE lego.jobs SET status=CASE WHEN status='queued' THEN 'cancelled' ELSE 'needs_recovery' END,phase='terminal',safe_error=CASE WHEN status='queued' THEN 'CANCELLED' ELSE 'NEEDS_RECOVERY' END,finished_at=now(),cancel_requested=true WHERE dispatch_authorized AND status IN ('queued','running')");
    console.log(JSON.stringify({fenced:r.rowCount}));
  }else throw Error('Unsupported recovery operation');
}catch{console.error('Recovery refused or failed');process.exitCode=1;}
finally{await pool.end();}
