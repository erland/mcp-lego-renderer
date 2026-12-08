import pg from 'pg';
import {migrateWithReport} from './migrations.js';
import {databaseUrls,resolveBinding,hasSplitDatabaseConfig} from './db-roles.js';
let pool:pg.Pool|undefined;
try{
  const fixture=process.env.NODE_ENV==='test'&&!process.env.DATABASE_URL&&!hasSplitDatabaseConfig(process.env);
  const urls=fixture?null:databaseUrls(process.env);
  const url=urls?.migration??process.env.MIGRATION_DATABASE_URL;
  if(!url)throw Error('Migration database configuration required');
  pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:120000});
  const binding=urls?await resolveBinding(urls):undefined;
  const allow=process.env.LEGO_ALLOW_LEGACY_RESET??'0';
  if(!['0','1'].includes(allow))throw Error('RESET_INVALID_OPT_IN');
  const reset=allow==='1'?{
    admissionDisabled:(process.env.LEGO_ENABLE_JOB_ADMISSION??'0')==='0',
    dispatchDisabled:(process.env.LEGO_ENABLE_MODAL_DISPATCH??'0')==='0'
  }:undefined;
  const report=await migrateWithReport(pool,undefined,binding,reset);
  console.log(JSON.stringify({status:'ok',...report}));
}catch(e){
  const code=e instanceof Error?e.message:'';
  const safe:Record<string,string>={
    LEGACY_MODEL_DOMAIN_NOT_EMPTY:'Migration refused: legacy model domain is not empty. Follow the approved cutover procedure (LEGO_ALLOW_LEGACY_RESET=1 for an exact 001–008 prefix, or offline reset).',
    RESET_INVALID_OPT_IN:'Migration refused: LEGO_ALLOW_LEGACY_RESET must be 0 or 1.',
    RESET_RUNTIME_ENABLED:'Migration refused: legacy reset requires LEGO_ENABLE_JOB_ADMISSION=0 and LEGO_ENABLE_MODAL_DISPATCH=0.',
    RESET_OTHER_CONNECTIONS:'Migration refused: RESET_OTHER_CONNECTIONS. Stop all clients of this database.',
    RESET_ACTIVE_JOBS:'Migration refused: RESET_ACTIVE_JOBS. Resolve queued/running/needs_recovery jobs and verify provider cleanup.',
    RESET_ROLE_OR_RLS_MISMATCH:'Migration refused: RESET_ROLE_OR_RLS_MISMATCH.'
  };
  console.error(Object.hasOwn(safe,code)?safe[code]:'Migration failed (check database configuration, credentials, locks and migration history)');
  process.exitCode=1;
}
finally{if(pool)await pool.end();}
