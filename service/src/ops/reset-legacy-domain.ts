import pg from 'pg';
import type {Pool} from 'pg';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {databaseUrls,resolveBinding,validateBinding,type RoleBinding} from '../db-roles.js';

export const CONFIRM='confirmed_offline_backup_verified_all_compute_stopped';
const migrations=fileURLToPath(new URL('../../migrations/',import.meta.url));
// Explicit offline administrative operation. Never imported by API/dispatcher
// startup. No provider calls, filesystem deletion, schema changes or CASCADE.
// External operator must stop all writers and independently verify the backup
// and provider cleanup. Database checks are additional fail-closed guards.
export async function resetLegacyDomain(pool:Pool,b:RoleBinding,expectedDatabase:string,confirmation:string){
  if(confirmation!==CONFIRM||!expectedDatabase)throw Error('RESET_CONFIRMATION_REQUIRED');
  const files=(await readdir(migrations)).filter(n=>/^\d{3}_[a-z0-9_]+\.sql$/.test(n)).sort().slice(0,8);
  if(files.length!==8||files.some((n,i)=>!n.startsWith(String(i+1).padStart(3,'0')+'_')))throw Error('RESET_HISTORY_MISMATCH');
  const expected=await Promise.all(files.map(async name=>({name,sha256:createHash('sha256').update(await readFile(join(migrations,name),'utf8')).digest('hex')})));
  const c=await pool.connect();let destroy=false;
  try{
    await c.query('BEGIN');
    await c.query("SET LOCAL lock_timeout='3s'");
    await c.query("SET LOCAL statement_timeout='60s'");
    if((await c.query('SELECT current_database() AS name')).rows[0].name!==expectedDatabase)throw Error('RESET_DATABASE_MISMATCH');
    await validateBinding(c,b);
    await c.query('SELECT pg_advisory_xact_lock(17439001,5001)');
    const binding=(await c.query('SELECT binding=$1::jsonb AS matches FROM lego_config.role_binding WHERE singleton=true',[JSON.stringify(b)])).rows[0];
    if(!binding?.matches)throw Error('RESET_BINDING_MISMATCH');
    const history=(await c.query('SELECT name,sha256 FROM lego.schema_history ORDER BY name')).rows;
    if(JSON.stringify(history)!==JSON.stringify(expected))throw Error('RESET_HISTORY_MISMATCH');
    // Reject a connected API/worker/operator rather than terminate sessions.
    // Requires a dedicated, externally quiesced database; no protection
    // against reconnect after this check is claimed.
    const peers=(await c.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'")).rows[0].n;
    if(peers!==0)throw Error('RESET_OTHER_CONNECTIONS');
    const tables=(await c.query("SELECT relrowsecurity,relforcerowsecurity,relowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) AS owned FROM pg_class WHERE oid=ANY(ARRAY['lego.models'::regclass,'lego.jobs'::regclass,'lego.artifacts'::regclass])")).rows;
    if(tables.length!==3||tables.some(x=>!x.owned||!x.relrowsecurity||!x.relforcerowsecurity))throw Error('RESET_ROLE_OR_RLS_MISMATCH');
    await c.query('LOCK TABLE lego.models,lego.jobs,lego.artifacts IN ACCESS EXCLUSIVE MODE NOWAIT');
    // Only the actual DDL owner can make this temporary change. Exclusive lock
    // plus transaction prevents another session seeing weakened policy.
    for(const table of ['lego.models','lego.jobs','lego.artifacts'])await c.query('ALTER TABLE '+table+' NO FORCE ROW LEVEL SECURITY');
    if((await c.query("SELECT EXISTS(SELECT 1 FROM lego.jobs WHERE status IN ('queued','running','needs_recovery')) AS active")).rows[0].active)throw Error('RESET_ACTIVE_JOBS');
    const counts={
      artifacts:(await c.query('DELETE FROM lego.artifacts')).rowCount,
      jobs:(await c.query('DELETE FROM lego.jobs')).rowCount,
      models:(await c.query('DELETE FROM lego.models')).rowCount
    };
    for(const table of ['lego.models','lego.jobs','lego.artifacts'])await c.query('ALTER TABLE '+table+' FORCE ROW LEVEL SECURITY');
    await c.query('COMMIT');
    return {status:'ok',...counts,filesystemChanged:false};
  }catch(e){try{await c.query('ROLLBACK');}catch{destroy=true;}throw e;}
  finally{c.release(destroy);}
}
async function main(){
  let pool:pg.Pool|undefined;
  try{
    const args=process.argv.slice(2);
    if(args.length!==2||args[1]!==CONFIRM||process.env.LEGO_ENABLE_JOB_ADMISSION==='1'||process.env.LEGO_ENABLE_MODAL_DISPATCH==='1')throw Error('RESET_CONFIRMATION_REQUIRED');
    const urls=databaseUrls(process.env),binding=await resolveBinding(urls);
    pool=new pg.Pool({connectionString:urls.migration,max:1,connectionTimeoutMillis:5000,statement_timeout:60000});
    console.log(JSON.stringify(await resetLegacyDomain(pool,binding,args[0],args[1])));
  }catch(e){
    const code=e instanceof Error&&/^RESET_[A-Z_]+$/.test(e.message)?e.message:'RESET_REFUSED';
    console.error(code);process.exitCode=1;
  }finally{await pool?.end();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
