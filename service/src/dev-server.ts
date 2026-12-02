import pg from 'pg';
import {databaseUrls} from './db-roles.js';
import { createInternalApp } from './app.js';
import { assertRuntimeRole,Repositories } from './repositories.js';

if(process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH!=='1'||process.env.NODE_ENV==='production')throw new Error('Explicit non-production internal test mode required');
if(process.env.HOST&&process.env.HOST!=='127.0.0.1')throw new Error('Internal mode is loopback-only');
const url=databaseUrls(process.env).runtime;
const port=Number(process.env.PORT??3000);
if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid port');
const pool=new pg.Pool({connectionString:url,max:8,connectionTimeoutMillis:5000,idleTimeoutMillis:10000});
try {
  await assertRuntimeRole(pool);
  const app=createInternalApp(new Repositories(pool),JSON.parse(process.env.LEGO_TEST_CREDENTIALS??'null'));
  await app.listen({host:'127.0.0.1',port});
  let stopping=false;
  async function stop(){if(stopping)return;stopping=true;await app.close();await pool.end();}
  process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
  console.log('Internal test-only MCP listening on loopback');
}catch{await pool.end();console.error('Internal test server startup failed');process.exitCode=1;}
