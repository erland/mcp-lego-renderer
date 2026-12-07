import pg from 'pg';
import {migrate} from './migrations.js';
import {databaseUrls,resolveBinding,hasSplitDatabaseConfig} from './db-roles.js';
let pool:pg.Pool|undefined;
try{
  const fixture=process.env.NODE_ENV==='test'&&!process.env.DATABASE_URL&&!hasSplitDatabaseConfig(process.env);
  const urls=fixture?null:databaseUrls(process.env);
  const url=urls?.migration??process.env.MIGRATION_DATABASE_URL;
  if(!url)throw Error('Migration database configuration required');
  pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:120000});
  const binding=urls?await resolveBinding(urls):undefined;
  const files=await migrate(pool,undefined,binding);
  console.log(JSON.stringify({status:'ok',files}));
}catch(e){console.error(e instanceof Error&&e.message==='LEGACY_MODEL_DOMAIN_NOT_EMPTY'?'Migration refused: legacy model domain is not empty. Follow the separately approved offline reset procedure.':'Migration failed (check database configuration, credentials and migration history)');process.exitCode=1;}
finally{if(pool)await pool.end();}
