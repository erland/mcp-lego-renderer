import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {Repositories,owned} from '../dist/repositories.js';
import {PrivateStorage,sha256} from '../dist/files/storage.js';
import {Transfers} from '../dist/files/transfer.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL,dbUrl=process.env.TEST_DATABASE_URL;
if(!adminUrl||!dbUrl)throw Error('Real PostgreSQL required');
const source='0 fixture\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n';
const hash=t=>sha256(Buffer.from(t,'utf8'));
test('CHANGE-001B1 real version identity, concurrent allocation, original bytes and exact job binding',async t=>{
  const admin=new pg.Pool({connectionString:adminUrl,max:2}),db=new pg.Pool({connectionString:dbUrl,max:4});
  const root=await mkdtemp(join(tmpdir(),'lego-versions-'));
  t.after(async()=>{await Promise.all([db.end(),admin.end()]);await rm(root,{recursive:true,force:true});});
  await migrate(admin);
  const repo=new Repositories(db),storage=await PrivateStorage.create(root);
  const files=new Transfers(db,repo,storage,async bytes=>({sha256:sha256(bytes),parts:1,steps:1,hasSequence:false}));
  const a=randomUUID(),b=randomUUID();
  const v1=await files.upload(a,{name:'Same name',text:source});
  const separate=await files.upload(a,{name:'Same name',text:source});
  const foreign=await files.upload(b,{name:'Same name',text:source});
  assert.equal(v1.versionNumber,1);assert.equal(separate.versionNumber,1);
  assert.notEqual(v1.logicalModelId,separate.logicalModelId);
  assert.notEqual(v1.logicalModelId,v1.versionId);
  assert.equal(v1.modelId,v1.versionId); // temporary v1 contract until C
  await assert.rejects(files.uploadVersion(a,{modelId:foreign.logicalModelId,text:source}),/NOT_FOUND/);
  await assert.rejects(files.uploadVersion(a,{modelId:v1.versionId,text:source}),/NOT_FOUND/);
  await assert.rejects(files.uploadVersion(a,{modelId:v1.logicalModelId,text:source,base64:'YQ=='}),/INVALID_INPUT/);
  const texts=[source+'0 revision A\n',source+'0 revision B\n'];
  const revisions=await Promise.all(texts.map((text,i)=>files.uploadVersion(a,{modelId:v1.logicalModelId,comment:'revision '+i,text})));
  assert.deepEqual(revisions.map(v=>v.versionNumber).sort((a,b)=>a-b),[2,3]);
  assert.equal(new Set(revisions.map(v=>v.versionId)).size,2);
  for(let i=0;i<revisions.length;i++){
    const v=revisions[i];
    assert.equal(v.logicalModelId,v1.logicalModelId);
    assert.equal(v.sourceSha256,hash(texts[i]));
    assert.equal((await files.modelBytes(a,v.versionId)).data.toString('utf8'),texts[i]);
    assert.equal(await repo.getModel(b,v.versionId),null);
  }
  assert.equal((await files.modelBytes(a,v1.versionId)).data.toString('utf8'),source);
  const group=(await owned(db,a,c=>c.query('SELECT next_version_number FROM lego.models WHERE id=$1',[v1.logicalModelId]))).rows[0];
  assert.equal(group.next_version_number,4);
  assert.equal((await owned(db,b,c=>c.query('SELECT id FROM lego.models WHERE id=$1',[v1.logicalModelId]))).rowCount,0);
  assert.equal((await db.query('SELECT id FROM lego.model_versions')).rowCount,0);
  // A foreign logical parent cannot be smuggled through a direct version row.
  await assert.rejects(owned(db,a,c=>c.query("INSERT INTO lego.model_versions(id,owner_id,model_id,version_number,name,source_sha256,source_bytes) VALUES($1,$2,$3,1,'cross',$4,1)",[randomUUID(),a,foreign.logicalModelId,hash(source)])),e=>e.code==='23503');
  const job=v=>({modelId:v.versionId,kind:'render',options:{views:['iso'],width:512,height:512},idempotencyKey:'version-binding'});
  const j=await repo.reserveJob(a,job(v1));
  assert.equal(j.modelId,v1.versionId);assert.equal(j.sourceSha256,hash(source));
  assert.equal((await repo.reserveJob(a,job(v1))).id,j.id);
  await assert.rejects(repo.reserveJob(a,job(revisions[0])),/JOB_CONFLICT/);
  const art=await repo.recordArtifact(a,{jobId:j.id,fileName:'model.png',mediaType:'image/png',bytes:1,sha256:'c'.repeat(64),provenance:{rendererSourceSha256:'a'.repeat(64),ldrawSha256:'b'.repeat(64),manifestVersion:1}});
  const proof=(await owned(db,a,c=>c.query('SELECT j.version_id,v.model_id,j.source_sha256 FROM lego.artifacts a JOIN lego.jobs j ON a.owner_id=j.owner_id AND a.job_id=j.id JOIN lego.model_versions v ON j.owner_id=v.owner_id AND j.version_id=v.id AND j.source_sha256=v.source_sha256 WHERE a.id=$1',[art.id]))).rows[0];
  assert.deepEqual(proof,{version_id:v1.versionId,model_id:v1.logicalModelId,source_sha256:hash(source)});
  await assert.rejects(owned(db,a,c=>c.query("INSERT INTO lego.jobs(id,owner_id,version_id,source_sha256,kind,options,idempotency_key,request_sha256,status) VALUES($1,$2,$3,$4,'render','{}','wrong-hash',$5,'failed')",[randomUUID(),a,v1.versionId,'f'.repeat(64),'e'.repeat(64)])),e=>e.code==='23503');
  await owned(db,a,c=>c.query('SELECT * FROM lego.cancel_owned_job($1)',[j.id]));
  const next=await repo.reserveJob(a,{...job(revisions[0]),idempotencyKey:'next-version'});
  assert.equal(next.modelId,revisions[0].versionId);assert.equal(next.sourceSha256,revisions[0].sourceSha256);
});
