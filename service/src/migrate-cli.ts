import pg from 'pg';
import { migrate } from './migrations.js';
const url=process.env.MIGRATION_DATABASE_URL;
if(!url) throw new Error('MIGRATION_DATABASE_URL required');
const pool=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:120000});
try {
  if(process.env.NODE_ENV==='production'){
    const r=(await pool.query("SELECT current_user AS role,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user")).rows[0];
    if(!r||r.role!=='lego_migrate'||r.rolsuper||r.rolbypassrls||r.rolcreaterole||r.rolcreatedb)throw Error('Restricted migration role required');
  }
  const files=await migrate(pool); console.log(JSON.stringify({status:'ok',files})); }
catch { console.error('Migration failed'); process.exitCode=1; }
finally {await pool.end();}
