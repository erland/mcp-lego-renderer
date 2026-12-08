import pg from 'pg';
import type {Pool} from 'pg';
import {createHash} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {databaseUrls,resolveBinding,validateBinding,type RoleBinding} from '../db-roles.js';
import {resetLegacyRows} from '../legacy-reset.js';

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
    const counts=await resetLegacyRows(c);
    await c.query('COMMIT');
    return {status:'ok',...counts,filesystemChanged:false};
  }catch(e){try{await c.query('ROLLBACK');}catch{destroy=true;}throw e;}
  finally{c.release(destroy);}
}
async function main(){
  let pool:pg.Pool|undefined;
  try{
    const args=process.argv.slice(2);
    if(args.length!==2||args[1]!==CONFIRM||(process.env.LEGO_ENABLE_JOB_ADMISSION??'0')!=='0'||(process.env.LEGO_ENABLE_MODAL_DISPATCH??'0')!=='0')throw Error('RESET_CONFIRMATION_REQUIRED');
    const urls=databaseUrls(process.env),binding=await resolveBinding(urls);
    pool=new pg.Pool({connectionString:urls.migration,max:1,connectionTimeoutMillis:5000,statement_timeout:60000});
    console.log(JSON.stringify(await resetLegacyDomain(pool,binding,args[0],args[1])));
  }catch(e){
    const code=e instanceof Error&&/^RESET_[A-Z_]+$/.test(e.message)?e.message:'RESET_REFUSED';
    console.error(code);process.exitCode=1;
  }finally{await pool?.end();}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
