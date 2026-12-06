import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {setTimeout as sleep} from 'node:timers/promises';
import {runtimePool,transientDatabaseCode} from '../dist/db-pool.js';
import {Dispatcher} from '../dist/jobs/dispatcher.js';

test('only known transient DB errors are classified; no raw messages',()=>{
  assert.equal(transientDatabaseCode({code:'57P01',message:'private'}),'57P01');
  assert.equal(transientDatabaseCode(new Error('Connection terminated unexpectedly')),'CONNECTION_LOST');
  assert.equal(transientDatabaseCode({code:'42501'}),undefined);
  assert.equal(transientDatabaseCode({code:'private-token',message:'private'}),undefined);
});
test('real PostgreSQL terminates idle API and dispatcher sessions; same pool reconnects', {timeout:20000},async t=>{
  const admin=new pg.Pool({connectionString:process.env.TEST_MIGRATION_DATABASE_URL});
  const pools=[runtimePool({connectionString:process.env.TEST_DATABASE_URL,max:1,idleTimeoutMillis:0,connectionTimeoutMillis:5000},'api'),
    runtimePool({connectionString:process.env.TEST_DISPATCH_DATABASE_URL,max:1,idleTimeoutMillis:0,connectionTimeoutMillis:5000},'dispatcher')];
  t.after(async()=>{await Promise.all([...pools,admin].map(p=>p.end()));});
  const records=[],original=console.warn;console.warn=line=>records.push(String(line));
  try{
    for(const pool of pools){
      const pid=(await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      assert.equal(pool.idleCount,1);
      const event=new Promise(resolve=>pool.once('error',resolve));
      assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS stopped',[pid])).rows[0].stopped,true);
      assert.equal((await event).code,'57P01');
      const next=(await pool.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      assert.notEqual(next,pid);
    }
    assert.deepEqual(records.map(JSON.parse),[
      {event:'lego_db_pool_error',service:'api',code:'57P01'},
      {event:'lego_db_pool_error',service:'dispatcher',code:'57P01'}]);
  }finally{console.warn=original;}
});
test('dispatcher backs off on transient queue errors, resets on success, never retries permanent errors',{timeout:15000},async()=>{
  const stop=new AbortController(),records=[],original=console.warn,info=console.info;
  let calls=0;
  const queue={async quarantine(){
    calls++;
    if(calls<=2||calls===4)throw Object.assign(new Error('private database details'),{code:'57P01'});
    if(calls===5)stop.abort();
  },async claim(){return null;}};
  console.warn=line=>records.push(JSON.parse(line));console.info=()=>{};
  try{
    await new Dispatcher(queue,{}, {}, {}).run(stop.signal);
    assert.deepEqual(records.map(r=>r.delayMs),[1000,2000,1000]);
    assert.ok(records.every(r=>r.event==='lego_dispatch_db_retry'&&r.code==='57P01'));
    await assert.rejects(new Dispatcher({async quarantine(){throw Object.assign(new Error('denied'),{code:'42501'});}}, {}, {}, {}).run(new AbortController().signal),e=>e.code==='42501');
  }finally{console.warn=original;console.info=info;}
});
