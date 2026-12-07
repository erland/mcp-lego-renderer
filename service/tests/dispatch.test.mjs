import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import pg from 'pg';
import {runtimePool} from '../dist/db-pool.js';
import {setTimeout as sleep} from 'node:timers/promises';
import {migrate} from '../dist/migrations.js';
import {Repositories,owned} from '../dist/repositories.js';
import {CredentialCipher} from '../dist/modal/credentials.js';
import {ModalAccounts} from '../dist/modal/accounts.js';
import {DispatchQueue,assertDispatchRole} from '../dist/jobs/queue.js';
import {ModalController} from '../dist/jobs/controller.js';
import {Dispatcher} from '../dist/jobs/dispatcher.js';
import {sha256} from '../dist/files/storage.js';
import {plan,checkManifest} from '../dist/jobs/contract.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL,dbUrl=process.env.TEST_DATABASE_URL,modalUrl=process.env.TEST_MODAL_DATABASE_URL,dispatchUrl=process.env.TEST_DISPATCH_DATABASE_URL;
if(!adminUrl||!dbUrl||!modalUrl||!dispatchUrl)throw Error('Real DB roles required');
const source=Buffer.from('0 fixture\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n');
const release={image:'ghcr.io/example/lego-worker@sha256:'+'a'.repeat(64),rendererSourceSha256:'b'.repeat(64),ldrawSha256:'c'.repeat(64)};
const fixture=()=>({tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()});
const options={views:['iso'],width:1000,height:800};
test('DEV-009 real DB claim, no replay, controller failure and cleanup',async t=>{
  const admin=new pg.Pool({connectionString:adminUrl,max:3}),db=new pg.Pool({connectionString:dbUrl,max:3}),modalDb=new pg.Pool({connectionString:modalUrl,max:2}),dispatchDb=new pg.Pool({connectionString:dispatchUrl,max:4});
  t.after(async()=>{await Promise.all([admin.end(),db.end(),modalDb.end(),dispatchDb.end()]);});
  await migrate(admin);await assertDispatchRole(dispatchDb);
  await assert.rejects(assertDispatchRole(admin));await assert.rejects(assertDispatchRole(db));
  await assert.rejects(dispatchDb.query('SELECT * FROM lego_modal.accounts'),e=>e.code==='42501');
  await assert.rejects(dispatchDb.query('SELECT * FROM lego_auth.identities'),e=>e.code==='42501');
  const repo=new Repositories(db),queue=new DispatchQueue(dispatchDb,release);
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{},'');
  async function setup(connect=true){
    const owner=randomUUID(),id=randomUUID(),credentials=fixture();
    const digest=sha256(source);
    await owned(db,owner,async c=>{
      const group=randomUUID();
      await c.query("INSERT INTO lego.models(id,owner_id,name) VALUES($1,$2,'test')",[group,owner]);
      await c.query("INSERT INTO lego.model_versions(id,owner_id,model_id,version_number,name,source_sha256,source_bytes,validation_status,source_stored,validation_summary) VALUES($1,$2,$3,1,'test',$4,$5,'valid',true,$6)",[id,owner,group,digest,source.length,{sha256:digest,parts:1,steps:1,hasSequence:false}]);
    });
    if(connect)await accounts.connect(owner,credentials);
    return {owner,id,credentials};
  }
  async function reserve(x,opts=options,key=randomUUID(),r=release){
    return repo.reserveJob(x.owner,{modelId:x.id,kind:'render',options:opts,idempotencyKey:key},r);
  }
  async function row(id){return (await admin.query('SELECT * FROM lego.jobs WHERE id=$1',[id])).rows[0];}
  await t.test('explicit dispatch admission, immutable release and concurrent SKIP LOCKED claim',async()=>{
    const a=await setup(),b=await setup(),c=await setup(),d=await setup();
    const legacy=await repo.reserveJob(c.owner,{modelId:c.id,kind:'render',options,idempotencyKey:'legacy'});
    assert.equal(await queue.claim(),null);
    const key='same';
    const j=await reserve(a,options,key);
    assert.deepEqual(await reserve(a,options,key),j);
    await assert.rejects(reserve(a,{...options,width:512},key),/JOB_CONFLICT/);
    await assert.rejects(reserve(b,{...options,views:['iso','top']}),/INVALID_INPUT/);
    await assert.rejects(repo.reserveJob(b.owner,{modelId:b.id,kind:'instructions',options:{pageSize:'A4'},idempotencyKey:'no-sequence'},release),/INVALID_INPUT/);
    const k=await reserve(b),pinned=await reserve(d,options,'pinned',{...release,rendererSourceSha256:'d'.repeat(64)});
    const claims=await Promise.all([queue.claim(),queue.claim(),queue.claim()]);
    assert.equal(claims.filter(Boolean).length,2);
    assert.deepEqual(new Set(claims.filter(Boolean).map(x=>x.id)),new Set([j.id,k.id]));
    assert.equal((await row(legacy.id)).status,'queued');assert.equal((await row(pinned.id)).status,'queued');
    for(const claim of claims.filter(Boolean))await queue.finish(claim,'failed','RENDER_FAILED');
    assert.equal(await queue.claim(),null);
    assert.equal(await queue.cancel(b.owner,pinned.id),null);
    assert.equal((await queue.cancel(d.owner,pinned.id)).status,'cancelled');
    assert.equal(await queue.claim(),null);
    await assert.rejects(owned(db,a.owner,x=>x.query("UPDATE lego.jobs SET status='running' WHERE id=$1",[j.id])),e=>e.code==='42501');
  });
  await t.test('stale claim quarantined, operator acknowledgement never requeues',async()=>{
    const a=await setup(),j=await reserve(a),claim=await queue.claim();
    assert.equal(claim.id,j.id);
    await admin.query("UPDATE lego.jobs SET heartbeat_at=now()-interval '2 minutes' WHERE id=$1",[j.id]);
    assert.equal(await queue.quarantine(),1);
    assert.equal((await row(j.id)).status,'needs_recovery');
    assert.equal(await queue.claim(),null);
    assert.equal(await queue.beat(claim),undefined);
    assert.equal(await queue.acknowledgeRecovery(a.owner,j.id,randomUUID(),'confirmed_stopped'),null);
    await assert.rejects(queue.acknowledgeRecovery(a.owner,j.id,claim.claim_id,'not_confirmed'));
    assert.equal(await queue.acknowledgeRecovery(a.owner,j.id,claim.claim_id,'confirmed_stopped'),'failed');
    assert.equal(await queue.claim(),null);
    assert.equal((await row(j.id)).safe_error,'NEEDS_RECOVERY');
  });
  // Fake SDK exposes exactly the operations the production controller uses.
  let mode='render-error',created=0,terminated=0,received=[],started,go;
  const factory=credential=>{
    received.push(credential);
    return {
      apps:{async fromName(name,opts){assert.equal(name,'lego-renderer');assert.deepEqual(opts,{createIfMissing:true});if(mode==='app-error')throw Error('raw-private-provider-error');return {};}},images:{fromRegistry(image){assert.equal(image,release.image);if(mode==='image-error')throw Error('raw-private-image-error');return {};}},
      sandboxes:{async create(_app,_image,opts){
        created++;assert.equal(opts.blockNetwork,true);assert.equal(opts.runtime,'gvisor');assert.equal(opts.cpuLimit,2);assert.equal(opts.memoryLimitMiB,2048);
        assert.equal(opts.timeoutMs,480000);assert.deepEqual(opts.secrets,[]);assert.deepEqual(opts.volumes,{});assert.equal(opts.includeOidcIdentityToken,false);
        if(mode==='ambiguous-create')throw Error('simulated RPC failure');
        return {sandboxId:'sb-'+randomUUID(),filesystem:{async writeBytes(data,path){assert.equal(path,'/tmp/lego-job/in/model.mpd');assert.deepEqual(Buffer.from(data),source);if(mode==='write-error'||mode==='receive-error')throw Error('raw-private-write-error');}},
          async exec(cmd,opts){
            assert.equal(cmd[0],'python3');assert.equal(cmd[1],'-m');
            if(cmd[2]==='renderer.modal_io'&&cmd[3]!=='run'){
              assert.ok(['init','input'].includes(cmd[3]));
              return {stdout:{async readText(){return JSON.stringify({bytes:source.length,sha256:mode==='verify-mismatch'?'d'.repeat(64):sha256(source)});}},async wait(){return cmd[3]==='input'&&mode==='verify-error'?2:0;}};
            }
            assert.equal(cmd[2],'renderer.modal_io');assert.equal(cmd[3],'run');assert.equal(cmd[4],'render');
            return {async wait(){if(mode==='hold'){started?.();return new Promise(r=>go=r);}return 2;}};
          },
          async terminate(opts){terminated++;assert.deepEqual(opts,{wait:true});go?.(137);if(mode==='cleanup-error')throw Error('simulated failure');return 137;}
        };
      }},close(){}
    };
  };
  const files={async modelBytes(){return {data:source};},async publishWorkerResult(){throw Error('Unexpected publication');}};
  const run=new Dispatcher(queue,accounts,files,new ModalController(factory),1000,25);
  await t.test('no account means no sandbox; owner credential routing and confirmed cleanup',async()=>{
    const a=await setup(false),j=await reserve(a);
    assert.equal((await run.once()).state,'failed');assert.equal(created,0);assert.equal((await row(j.id)).safe_error,'MODAL_NOT_CONNECTED');
    const b=await setup(),k=await reserve(b);
    assert.equal((await run.once()).state,'failed');assert.equal(created,1);assert.equal(terminated,1);
    assert.deepEqual(received[0],b.credentials);assert.equal((await row(k.id)).safe_error,'RENDER_FAILED');
    assert.equal(await queue.claim(),null);
  });
  await t.test('early failures are phase-specific, sanitized and never create sandboxes',async()=>{
    const records=[],original=console.info;console.info=line=>records.push(String(line));
    const prior=created;
    try{
      for(const [m,stage,code] of [['app-error','modal_app_ensure','MODAL_APP_UNAVAILABLE'],['image-error','image_reference','IMAGE_REFERENCE_FAILED']]){
        mode=m;const a=await setup(),j=await reserve(a);
        assert.equal((await run.once()).state,'failed');
        assert.equal((await row(j.id)).safe_error,code);
        const logs=records.map(x=>JSON.parse(x));
        assert.ok(logs.some(x=>x.jobId===j.id&&x.stage===stage&&x.outcome==='failure'&&x.code===code));
        assert.ok(logs.some(x=>x.jobId===j.id&&x.event==='lego_job_finished'&&x.state==='failed'&&x.code===code));
        assert.ok(!records.join('\n').includes(a.credentials.tokenSecret));
      }
      assert.equal(created,prior);
      assert.doesNotMatch(records.join('\n'),/raw-private|ak-|as-|ghcr\.io/);
      assert.ok(records.map(x=>JSON.parse(x)).every(x=>Object.keys(x).every(k=>['event','jobId','stage','outcome','durationMs','code','state'].includes(k))));
    }finally{mode='render-error';console.info=original;}
  });
  await t.test('cancel and account changes terminate, timeout does not replay',async()=>{
    for(const action of ['cancel','disconnect','timeout']){
      const a=await setup(),j=await reserve(a);mode='hold';go=undefined;
      const ready=new Promise(r=>started=r);
      const pending=run.once();await ready;
      if(action==='cancel')assert.equal((await queue.cancel(a.owner,j.id)).status,'running');
      if(action==='disconnect')await accounts.disconnect(a.owner);
      const outcome=await pending;
      assert.equal(outcome.state,action==='cancel'?'cancelled':'failed');
      assert.equal((await row(j.id)).safe_error,action==='cancel'?'CANCELLED':action==='disconnect'?'ACCOUNT_CHANGED':'TIMEOUT');
      assert.equal(await queue.claim(),null);
    }
    assert.equal(terminated,4);
  });
  await t.test('transfer write, SDK error, verification exit and digest failure are separately logged; cleanup confirmed',async()=>{
    const records=[],original=console.info;console.info=line=>records.push(String(line));
    const prior=terminated;
    try{
      for(const [m,stage,code] of [['write-error','model_write','MODEL_TRANSFER_FAILED'],['receive-error','model_write','MODEL_TRANSFER_FAILED'],['verify-error','model_verify','MODEL_TRANSFER_FAILED'],['verify-mismatch','model_verify','INTEGRITY_FAILED']]){
        mode=m;const a=await setup(),j=await reserve(a);
        assert.equal((await run.once()).state,'failed');
        assert.equal((await row(j.id)).safe_error,code);
        const logs=records.map(x=>JSON.parse(x)).filter(x=>x.jobId===j.id);
        assert.ok(logs.some(x=>x.stage===stage&&x.outcome==='failure'&&x.code===code));
        assert.ok(logs.some(x=>x.stage==='sandbox_cleanup'&&x.outcome==='success'));
        assert.ok(!logs.some(x=>x.stage==='rendering'));
        assert.equal(await queue.claim(),null);
      }
      assert.equal(terminated,prior+4);
      assert.doesNotMatch(records.join('\n'),/raw-private|ak-|as-|ghcr\.io/);
    }finally{mode='render-error';console.info=original;}
  });
  await t.test('uncertain create and uncertain termination quarantine without replay',async()=>{
    for(const m of ['ambiguous-create','cleanup-error']){
      mode=m;const a=await setup(),j=await reserve(a);
      assert.equal((await run.once()).state,'needs_recovery');
      const r=await row(j.id);assert.equal(r.safe_error,'NEEDS_RECOVERY');
      assert.equal(await queue.claim(),null);
      assert.equal(await queue.acknowledgeRecovery(a.owner,j.id,r.claim_id,'confirmed_stopped'),'failed');
    }
  });
  await t.test('real connection termination in queue scan resumes only new queued work, never stale claims',{timeout:20000},async()=>{
    mode='render-error';
    const old=await setup(),oldJob=await reserve(old),oldClaim=await queue.claim();
    assert.equal(oldClaim.id,oldJob.id);
    await admin.query("UPDATE lego.jobs SET heartbeat_at=now()-interval '2 minutes' WHERE id=$1",[oldJob.id]);
    const fresh=await setup(),key='db-recovery',freshJob=await reserve(fresh,options,key);
    const pool=runtimePool({connectionString:dispatchUrl,max:1,connectionTimeoutMillis:5000,statement_timeout:5000},'dispatcher');
    const stop=new AbortController(),records=[],original=console.warn;
    let first=true;
    class InterruptedQueue extends DispatchQueue{
      async quarantine(){
        if(first){first=false;await pool.query('SELECT pg_sleep(30) /* lego_db_recovery_fixture */');}
        return super.quarantine();
      }
      async finish(...args){const result=await super.finish(...args);stop.abort();return result;}
    }
    const before=created;
    console.warn=line=>records.push(String(line));
    const pending=new Dispatcher(new InterruptedQueue(pool,release),accounts,files,new ModalController(factory),1000,25).run(stop.signal);
    // Attach rejection handler immediately, even if the test fails before await.
    pending.catch(()=>{});
    try{
      let pid;
      for(let i=0;i<100&&!pid;i++){
        pid=(await admin.query("SELECT pid FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND state='active' AND query=$1",['SELECT pg_sleep(30) /* lego_db_recovery_fixture */'])).rows[0]?.pid;
        if(!pid)await sleep(20);
      }
      assert.ok(pid,'fixture query must be active before terminating it');
      assert.equal((await admin.query('SELECT pg_terminate_backend($1) AS stopped',[pid])).rows[0].stopped,true);
      await pending;
      assert.equal((await row(oldJob.id)).status,'needs_recovery');
      assert.equal((await row(oldJob.id)).claim_id,oldClaim.claim_id);
      assert.equal((await row(freshJob.id)).status,'failed');
      assert.equal(created,before+1);
      assert.equal((await reserve(fresh,options,key)).id,freshJob.id);
      assert.equal(await queue.claim(),null);
      assert.ok(records.map(JSON.parse).some(x=>x.event==='lego_dispatch_db_retry'&&x.code==='57P01'&&x.delayMs===1000));
      assert.equal(await queue.acknowledgeRecovery(old.owner,oldJob.id,oldClaim.claim_id,'confirmed_stopped'),'failed');
    }finally{stop.abort();await pending.catch(()=>{});console.warn=original;await pool.end();}
  });
  await t.test('manifest release, options and file allowlist are validated',()=>{
    const p=plan('render',options),digest=sha256(source);
    const m={schema_version:1,source_sha256:digest,command:'render',options:{width:1000,height:800,view:'iso',step:null},provenance:{renderer_source_sha256:release.rendererSourceSha256,ldraw_sha256:release.ldrawSha256},artifacts:[{file:'model.png',bytes:100,sha256:digest,width:1000,height:800},{file:'model.json',bytes:10,sha256:digest}]};
    assert.doesNotThrow(()=>checkManifest(m,p,release,digest));
    for(const v of [{...m,options:{...m.options,width:800}},{...m,provenance:{...m.provenance,renderer_source_sha256:'e'.repeat(64)}},{...m,artifacts:[...m.artifacts,{...m.artifacts[0],file:'extra.txt'}]},{...m,source_sha256:'e'.repeat(64)}])assert.throws(()=>checkManifest(v,p,release,digest));
  });
});
