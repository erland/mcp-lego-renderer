import pg from 'pg';
import {migrate} from './migrations.js';
import {databaseUrls,resolveBinding} from './db-roles.js';
const fixture=process.env.NODE_ENV==='test'&&!process.env.DATABASE_URL;
const urls=fixture?null:databaseUrls(process.env);
const url=urls?.migration??process.env.MIGRATION_DATABASE_URL;
if(!url)throw Error('Migration database URL required');
const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:120000});
try{
  const binding=urls?await resolveBinding(urls):undefined;
  const files=await migrate(pool,undefined,binding);
  console.log(JSON.stringify({status:'ok',files}));
}catch{console.error('Migration failed');process.exitCode=1;}
finally{await pool.end();}
