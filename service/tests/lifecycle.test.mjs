import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,rm,stat,writeFile,truncate} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {owned,Repositories} from '../dist/repositories.js';
import {PrivateStorage,sha256,MAX_OWNER_DISK_BYTES} from '../dist/files/storage.js';
import {Transfers} from '../dist/files/transfer.js';
import {ModalAccounts} from '../dist/modal/accounts.js';
import {CredentialCipher} from '../dist/modal/credentials.js';
import {Lifecycle} from '../dist/jobs/lifecycle.js';
import {DispatchQueue} from '../dist/jobs/queue.js';
const env=['TEST_MIGRATION_DATABASE_URL','TEST_DATABASE_URL','TEST_MODAL_DATABASE_URL','TEST_DISPATCH_DATABASE_URL'];
for(const name of env)if(!process.env[name])throw Error('Required test environment '+name);
const release={image:'ghcr.io/example/lego-lifecycle-fixture@sha256:'+'e'.repeat(64),rendererSourceSha256:'f'.repeat(64),ldrawSha256:'c'.repeat(64)};
const source=Buffer.from('0 fixture\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n');
test('DEV-010 real PostgreSQL lifecycle, daily quota and owner-safe retention',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lego-lifecycle-'));
  const [admin,db,modalDb,dispatchDb]=env.map(name=>new pg.Pool({connectionString:process.env[name],max:3}));
  t.after(async()=>{await Promise.all([admin.end(),db.end(),modalDb.end(),dispatchDb.end()]);await rm(dir,{recursive:true,force:true});});
  await migrate(admin);
  const repo=new Repositories(db),storage=await PrivateStorage.create(join(dir,'private'));
  // Stub preflight only in this suite; real parser/renderer in dispatch.integration.mjs.
  const files=new Transfers(db,repo,storage,async b=>({sha256:sha256(b),parts:1,steps:1,hasSequence:false}));
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{},'');
  const lifecycle=new Lifecycle(db,repo,storage,files,accounts,release),disabled=new Lifecycle(db,repo,storage,files,accounts,null);
  async function setup(connect=true){
    const owner=randomUUID();
    if(connect)await accounts.connect(owner,{tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()});
    const model=await files.upload(owner,{name:'Fixture',text:source.toString()});
    return {owner,id:model.modelId};
  }
  const input=(x,key=randomUUID())=>({modelId:x.id,view:'iso',width:1000,height:800,idempotencyKey:key,confirmCost:true});
  await t.test('admission defaults off; confirmation, account, sequence and scope of cancellation',async()=>{
    const a=await setup(false),b=await setup();
    await assert.rejects(disabled.queue(b.owner,'render',input(b)),/JOB_ADMISSION_DISABLED/);
    await assert.rejects(lifecycle.queue(a.owner,'render',input(a)),/MODAL_NOT_CONNECTED/);
    await assert.rejects(lifecycle.queue(b.owner,'render',{...input(b),confirmCost:false}),/INVALID_INPUT/);
    await assert.rejects(lifecycle.queue(b.owner,'instructions',{modelId:b.id,pageSize:'A4',confirmCost:true,idempotencyKey:'no-seq'}),/BUILD_SEQUENCE_REQUIRED/);
    const j=await lifecycle.queue(b.owner,'render',input(b,'first'));
    assert.equal(await lifecycle.cancel(a.owner,j.id),null);
    assert.equal(await lifecycle.deleteModel(a.owner,b.id),null);
    await assert.rejects(lifecycle.deleteModel(b.owner,b.id),/JOB_CONFLICT/);
    assert.equal((await lifecycle.cancel(b.owner,j.id)).status,'cancelled');
    assert.equal((await lifecycle.cancel(b.owner,j.id)).status,'cancelled');
    assert.equal((await lifecycle.deleteModel(b.owner,b.id)).deleted,true);
    assert.equal(await repo.getModel(b.owner,b.id),null);
    await accounts.disconnect(b.owner);
    assert.equal((await lifecycle.queue(b.owner,'render',input(b,'first'))).id,j.id);
    assert.equal((await lifecycle.quota(b.owner)).jobsLast24h,1);
    assert.equal((await lifecycle.listJobs(b.owner)).jobs[0].modelDeleted,true);
  });
  await t.test('persistent rolling admission quota survives cancellations and deletion',async()=>{
    const a=await setup();
    for(let i=0;i<10;i++){
      const req=input(a,'quota-'+i);
      const j=await lifecycle.queue(a.owner,'render',req);
      assert.equal((await lifecycle.cancel(a.owner,j.id)).status,'cancelled');
      assert.equal((await lifecycle.queue(a.owner,'render',req)).id,j.id);
    }
    await assert.rejects(lifecycle.queue(a.owner,'render',input(a)),/RESOURCE_LIMIT/);
    assert.equal((await lifecycle.quota(a.owner)).jobsLast24h,10);
    await lifecycle.deleteModel(a.owner,a.id);
    const again=await files.upload(a.owner,{name:'Again',text:source.toString()});
    await assert.rejects(lifecycle.queue(a.owner,'render',input({id:again.modelId})),/RESOURCE_LIMIT/);
    await admin.query("UPDATE lego.jobs SET created_at=now()-interval '25 hours' WHERE owner_id=$1",[a.owner]);
    const j=await lifecycle.queue(a.owner,'render',input({id:again.modelId}));
    assert.equal((await lifecycle.cancel(a.owner,j.id)).status,'cancelled');
  });
  await t.test('retention protects active jobs and shared digest; committed GC removes only unreferenced bytes',async()=>{
    const a=await setup(),b=await setup();
    const another=await files.upload(a.owner,{name:'Same source',text:source.toString()});
    const path=join(storage.root,a.owner,sha256(source));
    const j=await lifecycle.queue(a.owner,'render',input(a));
    await admin.query("UPDATE lego.models SET created_at=now()-interval '91 days' WHERE id=$1",[a.id]);
    assert.equal((await lifecycle.expireOwner(a.owner)).models,0);
    assert.equal((await stat(path)).size,source.length);
    await lifecycle.cancel(a.owner,j.id);
    assert.equal((await lifecycle.expireOwner(a.owner)).models,1);
    assert.equal(await repo.getModel(a.owner,a.id),null);
    assert.equal((await stat(path)).size,source.length); // still referenced by another model
    const orphan='e'.repeat(64);
    await writeFile(join(storage.root,a.owner,orphan),'orphan',{mode:0o400});
    assert.equal((await lifecycle.expireOwner(a.owner)).removed,1);
    await assert.rejects(stat(join(storage.root,a.owner,orphan)),e=>e.code==='ENOENT');
    await lifecycle.deleteModel(a.owner,another.modelId);
    await assert.rejects(stat(path),e=>e.code==='ENOENT');
    assert.deepEqual((await files.modelBytes(b.owner,b.id)).data,source);
    assert.equal((await lifecycle.quota(a.owner)).sourceBytes,0);
  });
  await t.test('physical quota counts sparse orphan; cleanup permits new uploads',async()=>{
    const a=await setup(),path=join(storage.root,a.owner,'f'.repeat(64));
    await writeFile(path,'x',{mode:0o600});await truncate(path,MAX_OWNER_DISK_BYTES);
    const text=source.toString()+'0 another model\n';
    await assert.rejects(files.upload(a.owner,{name:'Over quota',text}),/RESOURCE_LIMIT/);
    await lifecycle.expireOwner(a.owner);
    assert.equal((await files.upload(a.owner,{name:'After cleanup',text})).sourceBytes,Buffer.byteLength(text));
  });
  await t.test('production claim excludes unbound legacy admission',async()=>{
    const a=await setup(),old=await repo.reserveJob(a.owner,{modelId:a.id,kind:'render',options:{views:['iso'],width:1000,height:800},idempotencyKey:'unbound'},release);
    const q=new DispatchQueue(dispatchDb,release,true);
    assert.equal(await q.claim(),null);
    assert.equal((await lifecycle.cancel(a.owner,old.id)).status,'cancelled');
    await assert.rejects(owned(db,a.owner,c=>c.query("UPDATE lego.jobs SET status='running' WHERE id=$1",[old.id])),e=>e.code==='42501');
  });
});
