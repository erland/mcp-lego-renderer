import pg from 'pg';
import { migrate } from './migrations.js';
const url=process.env.MIGRATION_DATABASE_URL;
if(!url) throw new Error('MIGRATION_DATABASE_URL required');
const pool=new pg.Pool({connectionString:url,max:1});
try { const files=await migrate(pool); console.log(JSON.stringify({status:'ok',files})); }
catch { console.error('Migration failed'); process.exitCode=1; }
finally {await pool.end();}
