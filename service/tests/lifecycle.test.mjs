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
import {dailyJobLimit} from '../dist/jobs/limits.js';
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
  let appChecks=0,appFails=false;
  const appModes=[];
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{},'',async(_credentials,create)=>{appChecks++;appModes.push(create);if(appFails)throw Error('private upstream text');});
  const lifecycle=new Lifecycle(db,repo,storage,files,accounts,release),disabled=new Lifecycle(db,repo,storage,files,accounts,null);
  async function setup(connect=true){
    const owner=randomUUID();
    if(connect)await accounts.connect(owner,{tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()});
    const model=await files.upload(owner,{name:'Fixture',text:source.toString()});
    return {owner,id:model.modelId,logicalModelId:model.logicalModelId};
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
    assert.equal(await lifecycle.deleteLogicalModel(a.owner,b.logicalModelId),null);
    await assert.rejects(lifecycle.deleteLogicalModel(b.owner,b.logicalModelId),/JOB_CONFLICT/);
    assert.equal((await lifecycle.cancel(b.owner,j.id)).status,'cancelled');
    assert.equal((await lifecycle.cancel(b.owner,j.id)).status,'cancelled');
    assert.equal((await lifecycle.deleteLogicalModel(b.owner,b.logicalModelId)).deleted,true);
    assert.equal(await repo.getModel(b.owner,b.id),null);
    await accounts.disconnect(b.owner);
    assert.equal((await lifecycle.queue(b.owner,'render',input(b,'first'))).id,j.id);
    assert.equal((await lifecycle.quota(b.owner)).jobsLast24h,1);
    assert.equal((await lifecycle.listJobs(b.owner)).jobs[0].modelDeleted,true);
  });
  await t.test('new admission checks app before reservation; failed check consumes no quota; replay bypasses RPC',async()=>{
    const a=await setup(),req=input(a,'app-check');
    appFails=true;const before=appChecks;
    await assert.rejects(lifecycle.queue(a.owner,'render',req),/MODAL_APP_UNAVAILABLE/);
    assert.equal(appChecks,before+1);
    assert.equal((await lifecycle.quota(a.owner)).jobsLast24h,0);
    appFails=false;
    const j=await lifecycle.queue(a.owner,'render',req);
    assert.equal(appChecks,before+2);
    appFails=true;
    assert.equal((await lifecycle.queue(a.owner,'render',req)).id,j.id);
    assert.equal(appChecks,before+2);
    assert.equal((await lifecycle.quota(a.owner)).jobsLast24h,1);
    await assert.rejects(lifecycle.queue(a.owner,'render',{...req,width:512}),/JOB_CONFLICT/);
    assert.equal(appChecks,before+2);
    await lifecycle.cancel(a.owner,j.id);appFails=false;
    assert.deepEqual(appModes.slice(before),[true,true]);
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
    assert.equal((await lifecycle.quota(a.owner)).limits.jobsPer24h,10);
    const raised=new Lifecycle(db,repo,storage,files,accounts,release,dailyJobLimit('50'));
    const extra=await raised.queue(a.owner,'render',input(a,'raised-quota'));
    assert.equal((await raised.quota(a.owner)).limits.jobsPer24h,50);
    assert.equal((await raised.quota(a.owner)).jobsLast24h,11);
    assert.equal((await raised.cancel(a.owner,extra.id)).status,'cancelled');
    await assert.rejects(lifecycle.queue(a.owner,'render',input(a)),/RESOURCE_LIMIT/);
    await lifecycle.deleteLogicalModel(a.owner,a.logicalModelId);
    const again=await files.upload(a.owner,{name:'Again',text:source.toString()});
    await assert.rejects(lifecycle.queue(a.owner,'render',input({id:again.modelId})),/RESOURCE_LIMIT/);
    await admin.query("UPDATE lego.jobs SET created_at=now()-interval '25 hours' WHERE owner_id=$1",[a.owner]);
    const j=await lifecycle.queue(a.owner,'render',input({id:again.modelId}));
    assert.equal((await lifecycle.cancel(a.owner,j.id)).status,'cancelled');
  });
  await t.test('configured low limit, shared render/instructions quota, active guard and owner isolation',async()=>{
    const a=await setup(),b=await setup();
    const seqFiles=new Transfers(db,repo,storage,async bytes=>({sha256:sha256(bytes),parts:2,steps:2,hasSequence:true}));
    const seq=await seqFiles.upload(a.owner,{name:'Sequence',text:source.toString()+'0 STEP\n1 4 0 -8 0 1 0 0 0 1 0 0 0 1 3020.dat\n'});
    const limited=new Lifecycle(db,repo,storage,seqFiles,accounts,release,dailyJobLimit('2'));
    const req=input(a,'first-limited');
    const j=await limited.queue(a.owner,'render',req);
    await assert.rejects(limited.queue(a.owner,'render',input(a)),/JOB_CONFLICT/);
    assert.equal((await limited.quota(a.owner)).limits.activeJobs,1);
    assert.equal((await limited.cancel(a.owner,j.id)).status,'cancelled');
    const pdfReq={modelId:seq.modelId,pageSize:'A4',confirmCost:true,idempotencyKey:'pdf-limited'};
    const k=await limited.queue(a.owner,'instructions',pdfReq);
    assert.equal((await limited.cancel(a.owner,k.id)).status,'cancelled');
    const q=await limited.quota(a.owner);
    assert.equal(q.limits.jobsPer24h,2);assert.equal(q.jobsLast24h,2);assert.equal(q.activeJobs,0);
    await assert.rejects(limited.queue(a.owner,'render',input(a)),/RESOURCE_LIMIT/);
    await assert.rejects(limited.queue(a.owner,'instructions',{...pdfReq,idempotencyKey:'another-pdf'}),/RESOURCE_LIMIT/);
    assert.equal((await limited.queue(a.owner,'render',req)).id,j.id);
    assert.equal((await limited.queue(a.owner,'instructions',pdfReq)).id,k.id);
    assert.equal((await limited.quota(a.owner)).jobsLast24h,2);
    assert.equal((await limited.quota(b.owner)).jobsLast24h,0);
    const other=await limited.queue(b.owner,'render',input(b));
    await limited.cancel(b.owner,other.id);
    for(const invalid of [0,1.5,1001,NaN,'2']){
      await assert.rejects(repo.reserveJob(a.owner,{modelId:a.id,kind:'render',options:{views:['iso'],width:512,height:512},idempotencyKey:'invalid-policy'},release,{accountRevision:null,dailyLimit:invalid}),/INVALID_INPUT/);
    }
    await admin.query("UPDATE lego.jobs SET created_at=now()-interval '25 hours' WHERE id=$1",[j.id]);
    const fresh=await limited.queue(a.owner,'render',input(a));
    assert.equal((await limited.quota(a.owner)).jobsLast24h,2);
    await limited.cancel(a.owner,fresh.id);
  });
  await t.test('B2 manual retention, last-version guard, dedup and explicit deletion',async()=>{
    const a=await setup(),b=await setup();
    const another=await files.uploadVersion(a.owner,{modelId:a.logicalModelId,comment:'same source',text:source.toString()});
    const path=join(storage.root,a.owner,sha256(source));
    const j=await lifecycle.queue(a.owner,'render',input(a));
    await admin.query("UPDATE lego.model_versions SET created_at=now()-interval '91 days' WHERE id=$1",[a.id]);
    assert.deepEqual(await lifecycle.collectOrphans(a.owner),{removed:0});
    assert.equal((await stat(path)).size,source.length);
    await assert.rejects(lifecycle.deleteVersion(a.owner,a.id),/JOB_CONFLICT/);
    await assert.rejects(lifecycle.deleteLogicalModel(a.owner,a.logicalModelId),/JOB_CONFLICT/);
    await lifecycle.cancel(a.owner,j.id);
    assert.deepEqual(await lifecycle.collectOrphans(a.owner),{removed:0});
    assert.ok(await repo.getModel(a.owner,a.id));
    const q=await lifecycle.quota(a.owner);
    assert.equal(q.models,1);assert.equal(q.versions,2);
    assert.equal(q.sourceBytes,2*source.length);assert.equal(q.physicalBytes,source.length);
    assert.equal(q.retentionPolicy,'manual');
    assert.deepEqual(await lifecycle.usageFor(a.owner,'model',a.logicalModelId),{versions:2,sourceBytes:2*source.length,artifactBytes:0});
    assert.deepEqual(await lifecycle.usageFor(a.owner,'version',another.versionId),{versions:1,sourceBytes:source.length,artifactBytes:0});
    assert.equal(await lifecycle.usageFor(b.owner,'model',a.logicalModelId),null);
    assert.equal(await lifecycle.deleteVersion(b.owner,a.id),null);
    assert.equal(await lifecycle.deleteLogicalModel(b.owner,a.logicalModelId),null);
    assert.equal((await lifecycle.deleteVersion(a.owner,a.id)).deleted,true);
    assert.equal(await repo.getModel(a.owner,a.id),null);
    assert.equal(await lifecycle.usageFor(a.owner,'version',a.id),null);
    assert.equal((await stat(path)).size,source.length); // still referenced by another version
    await assert.rejects(lifecycle.deleteVersion(a.owner,another.versionId),/JOB_CONFLICT/);
    const next=await files.uploadVersion(a.owner,{modelId:a.logicalModelId,text:source.toString()});
    assert.equal(next.versionNumber,3); // no reuse after delete
    const orphan='e'.repeat(64);
    await writeFile(join(storage.root,a.owner,orphan),'orphan',{mode:0o400});
    assert.equal((await lifecycle.quota(a.owner)).physicalBytes,source.length+6);
    assert.equal((await lifecycle.collectOrphans(a.owner)).removed,1);
    await assert.rejects(stat(join(storage.root,a.owner,orphan)),e=>e.code==='ENOENT');
    assert.equal((await lifecycle.deleteLogicalModel(a.owner,a.logicalModelId)).deleted,true);
    await assert.rejects(stat(path),e=>e.code==='ENOENT');
    assert.deepEqual((await files.modelBytes(b.owner,b.id)).data,source);
    const after=await lifecycle.quota(a.owner);
    assert.equal(after.models,0);assert.equal(after.versions,0);
    assert.equal(after.sourceBytes,0);assert.equal(after.physicalBytes,0);
    await assert.rejects(lifecycle.queue(a.owner,'render',input(a,'new-after-delete')),/NOT_FOUND/);
    await assert.rejects(files.uploadVersion(a.owner,{modelId:a.logicalModelId,text:source.toString()}),/NOT_FOUND/);
  });
  await t.test('B2 whole-model delete rolls back when any version has an active or uncertain job',async()=>{
    const a=await setup(),v=await files.uploadVersion(a.owner,{modelId:a.logicalModelId,text:source.toString()+'0 second\\n'});
    const j=await lifecycle.queue(a.owner,'render',input({id:v.versionId},'v2-active'));
    await assert.rejects(lifecycle.deleteLogicalModel(a.owner,a.logicalModelId),/JOB_CONFLICT/);
    assert.ok(await repo.getModel(a.owner,a.id));
    assert.ok(await repo.getModel(a.owner,v.versionId));
    await admin.query("UPDATE lego.jobs SET status='needs_recovery' WHERE id=$1",[j.id]);
    await assert.rejects(lifecycle.deleteLogicalModel(a.owner,a.logicalModelId),/JOB_CONFLICT/);
    assert.ok(await repo.getModel(a.owner,a.id));
    await admin.query("UPDATE lego.jobs SET status='failed' WHERE id=$1",[j.id]);
    assert.equal((await lifecycle.deleteLogicalModel(a.owner,a.logicalModelId)).deleted,true);
    assert.equal(await repo.getModel(a.owner,a.id),null);
    assert.equal(await repo.getModel(a.owner,v.versionId),null);
    assert.equal((await lifecycle.queue(a.owner,'render',input({id:v.versionId},'v2-active'))).id,j.id);
    assert.equal((await lifecycle.quota(a.owner)).activeJobs,0);
  });
  await t.test('physical quota counts sparse orphan; cleanup permits new uploads',async()=>{
    const a=await setup(),path=join(storage.root,a.owner,'f'.repeat(64));
    await writeFile(path,'x',{mode:0o600});await truncate(path,MAX_OWNER_DISK_BYTES);
    const text=source.toString()+'0 another model\n';
    await assert.rejects(files.upload(a.owner,{name:'Over quota',text}),/RESOURCE_LIMIT/);
    await lifecycle.collectOrphans(a.owner);
    assert.equal((await files.upload(a.owner,{name:'After cleanup',text})).sourceBytes,Buffer.byteLength(text));
  });
  await t.test('B2 manual retention preserves old artifacts; explicit delete and active guard',async()=>{
    const a=await setup(),b=await setup();
    const j=await lifecycle.queue(a.owner,'render',input(a));
    await lifecycle.cancel(a.owner,j.id);
    const active=await lifecycle.queue(b.owner,'render',input(b));
    async function artifact(owner,job,name,media,age,value){
      const bytes=Buffer.from(value),hash=sha256(bytes),id=randomUUID();
      await owned(db,owner,async c=>{
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
        await storage.put(owner,bytes,hash);
        await c.query("INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance,stored,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,'{}',true,now()-$8::interval)",[id,owner,job,name,media,bytes.length,hash,age]);
      });
      return {id,hash,bytes};
    }
    const expired=await artifact(a.owner,j.id,'bom.csv','text/csv','30 days 1 minute','part,color,quantity\n3020.dat,1,1\n');
    const fresh=await artifact(a.owner,j.id,'model.json','application/json','29 days 23 hours 59 minutes','{"fixture":true}');
    const protectedOld=await artifact(b.owner,active.id,'bom.csv','text/csv','31 days','part,color,quantity\n3020.dat,1,1\n');
    const r=await lifecycle.collectOrphans(a.owner);
    assert.equal(r.removed,0);
    assert.deepEqual((await files.artifactBytes(a.owner,expired.id)).data,expired.bytes);
    assert.equal((await lifecycle.usageFor(a.owner,'version',a.id)).artifactBytes,expired.bytes.length+fresh.bytes.length);
    assert.equal((await lifecycle.deleteArtifact(a.owner,expired.id)).deleted,true);
    assert.equal((await lifecycle.usageFor(a.owner,'model',a.logicalModelId)).artifactBytes,fresh.bytes.length);
    assert.equal(await files.artifactInfo(a.owner,expired.id),null);
    await assert.rejects(stat(join(storage.root,a.owner,expired.hash)),e=>e.code==='ENOENT');
    assert.deepEqual((await files.artifactBytes(a.owner,fresh.id)).data,fresh.bytes);
    assert.deepEqual((await files.modelBytes(a.owner,a.id)).data,source);
    assert.equal((await lifecycle.collectOrphans(b.owner)).removed,0);
    assert.deepEqual((await files.artifactBytes(b.owner,protectedOld.id)).data,protectedOld.bytes);
    await assert.rejects(lifecycle.deleteArtifact(b.owner,protectedOld.id),/JOB_CONFLICT/);
    await lifecycle.cancel(b.owner,active.id);
    assert.equal((await lifecycle.collectOrphans(b.owner)).removed,0);
    assert.equal((await lifecycle.deleteArtifact(b.owner,protectedOld.id)).deleted,true);
    assert.deepEqual((await files.modelBytes(b.owner,b.id)).data,source);
  });
  await t.test('E latest retained completed files are independent of newest-first bounded history',async()=>{
    const a=await setup(),b=await setup();
    const version=await files.uploadVersion(a.owner,{modelId:a.logicalModelId,text:source.toString()});
    // Metadata-only test fixtures exercise SQL selection, not actual rendering.
    // The real worker integration separately checks stored original bytes.
    const addJob=async(versionId,status,time)=>{
      const id=randomUUID();
      await owned(admin,a.owner,c=>c.query("INSERT INTO lego.jobs(id,owner_id,version_id,source_sha256,kind,options,idempotency_key,request_sha256,status,phase,created_at) VALUES($1,$2,$3,$4,'render','{}',$7,$4,$5,'terminal',$6)",[id,a.owner,versionId,sha256(source),status,time,id]));
      return id;
    };
    const addFile=async(jobId,name,media,stored,time,id=randomUUID())=>{
      await owned(admin,a.owner,c=>c.query("INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance,stored,created_at) VALUES($1,$2,$3,$4,$5,1,$6,'{}',$7,$8)",[id,a.owner,jobId,name,media,sha256(Buffer.from('x')),stored,time]));
      return id;
    };
    const t1='2026-01-01T00:00:00Z',t2='2026-01-02T00:00:00Z',t3='2026-01-03T00:00:00Z';
    const old=await addJob(a.id,'completed',t1),newer=await addJob(a.id,'completed',t2),failed=await addJob(a.id,'failed',t3);
    const original=await addFile(old,'model.png','image/png',true,t1);
    const newerFile=await addFile(newer,'model.png','image/png',true,t2);
    const pdf=await addFile(old,'instructions.pdf','application/pdf',true,t1);
    await addFile(failed,'model.png','image/png',true,t3);
    await addFile(newer,'bom.csv','text/csv',false,t2);
    const other=await addJob(version.versionId,'completed',t3);
    await addFile(other,'model.png','image/png',true,t3);
    const first=await lifecycle.versionHistory(a.owner,a.logicalModelId,a.id,undefined,1);
    assert.deepEqual(first.jobs.map(j=>j.id),[failed]);assert.equal(first.nextCursor,failed);
    assert.deepEqual(new Set(first.latest.map(f=>f.id)),new Set([newerFile,pdf]));
    const next=await lifecycle.versionHistory(a.owner,a.logicalModelId,a.id,first.nextCursor,1);
    assert.deepEqual(next.jobs.map(j=>j.id),[newer]);assert.equal(next.jobs[0].artifacts.length,2);
    assert.equal(next.jobs[0].artifacts.find(f=>f.fileName==='bom.csv').downloadPath,null);
    assert.deepEqual(new Set(next.latest.map(f=>f.id)),new Set([newerFile,pdf]));
    await assert.rejects(lifecycle.versionHistory(a.owner,a.logicalModelId,a.id,other),/NOT_FOUND/);
    await assert.rejects(lifecycle.versionHistory(b.owner,a.logicalModelId,a.id),/NOT_FOUND/);
    await owned(admin,a.owner,c=>c.query('DELETE FROM lego.artifacts WHERE owner_id=$1 AND id=$2',[a.owner,newerFile]));
    const fallback=await lifecycle.versionHistory(a.owner,a.logicalModelId,a.id);
    assert.deepEqual(new Set(fallback.latest.map(f=>f.id)),new Set([original,pdf]));
  });
  await t.test('production claim excludes unbound legacy admission',async()=>{
    const a=await setup(),old=await repo.reserveJob(a.owner,{modelId:a.id,kind:'render',options:{views:['iso'],width:1000,height:800},idempotencyKey:'unbound'},release);
    const q=new DispatchQueue(dispatchDb,release,true);
    assert.equal(await q.claim(),null);
    assert.equal((await lifecycle.cancel(a.owner,old.id)).status,'cancelled');
    await assert.rejects(owned(db,a.owner,c=>c.query("UPDATE lego.jobs SET status='running' WHERE id=$1",[old.id])),e=>e.code==='42501');
  });
});
