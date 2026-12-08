// Disposable Compose fixture only; executed in the actual dispatcher image.
import assert from 'node:assert/strict';
import pg from 'pg';
import {mkdtemp,cp,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {databaseUrls,resolveBinding} from './dist/db-roles.js';
import {migrate} from './dist/migrations.js';
import {owned,Repositories} from './dist/repositories.js';
import {PrivateStorage,sha256,lockStorage} from './dist/files/storage.js';
import {Transfers} from './dist/files/transfer.js';
import {Lifecycle} from './dist/jobs/lifecycle.js';
const mode=process.env.LEGO_RESET_FIXTURE_MODE;
const urls=databaseUrls(process.env);
const dbName=decodeURIComponent(new URL(urls.migration).pathname.slice(1));
assert.ok(['lego_legacy_reset','lego_legacy_rollback'].includes(dbName));
assert.ok(['seed','after-reset','after-repeat','restored'].includes(mode));
const owner='55555555-5555-4555-8555-555555555555',model='66666666-6666-4666-8666-666666666666',job='77777777-7777-4777-8777-777777777777',artifact='88888888-8888-4888-8888-888888888888';
const source=Buffer.from('0 legacy reset fixture\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n'),result=Buffer.from('{"legacy":true}');
const revision='99999999-9999-4999-8999-999999999999';
const admin=new pg.Pool({connectionString:urls.migration,max:1}),db=new pg.Pool({connectionString:urls.runtime,max:1});
const storage=await PrivateStorage.create('/private');
try{
  if(mode==='seed'){
    const prefix=await mkdtemp(join(tmpdir(),'lego-legacy-'));
    try{
      const names=(await readdir('migrations')).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort().slice(0,8);
      for(const name of names)await cp(join('migrations',name),join(prefix,name));
      assert.equal((await migrate(admin,prefix,await resolveBinding(urls))).length,8);
    }finally{await rm(prefix,{recursive:true,force:true});}
    await owned(db,owner,async c=>{
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);await lockStorage(c);
      await storage.put(owner,source,sha256(source));await storage.put(owner,result,sha256(result));
      await c.query("INSERT INTO lego.models(id,owner_id,name,source_sha256,source_bytes,validation_status,source_stored,validation_summary) VALUES($1,$2,'legacy fixture',$3,$4,'valid',true,'{}')",[model,owner,sha256(source),source.length]);
      await c.query("INSERT INTO lego.jobs(id,owner_id,model_id,source_sha256,kind,options,idempotency_key,request_sha256,status,phase) VALUES($1,$2,$3,$4,'render','{}','legacy-receipt',$5,'cancelled','terminal')",[job,owner,model,sha256(source),'a'.repeat(64)]);
      await c.query("INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance,stored) VALUES($1,$2,$3,'model.json','application/json',$4,$5,'{}',true)",[artifact,owner,job,result.length,sha256(result)]);
      await c.query("INSERT INTO lego.settings(owner_id,width,height,view) VALUES($1,640,480,'front')",[owner]);
    });
    await admin.query("INSERT INTO lego_auth.identities(owner_id,issuer,subject) VALUES($1,'fixture','legacy-reset')",[owner]);
    await owned(admin,owner,c=>c.query("INSERT INTO lego_modal.accounts(owner_id,revision,status) VALUES($1,$2,'disconnected')",[owner,revision]));
  }
  assert.deepEqual((await admin.query('SELECT issuer,subject FROM lego_auth.identities WHERE owner_id=$1',[owner])).rows,[{issuer:'fixture',subject:'legacy-reset'}]);
  assert.deepEqual((await owned(admin,owner,c=>c.query('SELECT revision,status FROM lego_modal.accounts WHERE owner_id=$1',[owner]))).rows,[{revision,status:'disconnected'}]);
  assert.deepEqual((await owned(db,owner,c=>c.query('SELECT width,height,view FROM lego.settings WHERE owner_id=$1',[owner]))).rows,[{width:640,height:480,view:'front'}]);
  if(mode==='after-repeat'){
    const repo=new Repositories(db),files=new Transfers(db,repo,storage,async b=>({sha256:sha256(b),parts:1,steps:1,hasSequence:false}));
    const rows=(await owned(db,owner,c=>c.query('SELECT id,source_sha256,version_number FROM lego.model_versions'))).rows;
    assert.equal(rows.length,1);assert.equal(rows[0].version_number,1);assert.equal(rows[0].source_sha256,sha256(source));
    assert.deepEqual((await files.modelBytes(owner,rows[0].id)).data,source);
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM lego.schema_history')).rows[0].n,9);
  }else if(mode==='after-reset'){
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM lego.schema_history')).rows[0].n,9);
    const repo=new Repositories(db),files=new Transfers(db,repo,storage,async b=>({sha256:sha256(b),parts:1,steps:1,hasSequence:false}));
    const lifecycle=new Lifecycle(db,repo,storage,files,undefined,null);
    assert.equal(await repo.getModel(owner,model),null);assert.equal(await repo.getJob(owner,job),null);
    assert.equal(await repo.getArtifact(owner,artifact),null);
    assert.deepEqual(await storage.read(owner,sha256(source),source.length),source);
    assert.deepEqual(await storage.read(owner,sha256(result),result.length),result);
    assert.deepEqual(await lifecycle.collectOrphans(owner),{removed:2});
    assert.equal((await lifecycle.quota(owner)).physicalBytes,0);
    const v=await files.upload(owner,{name:'new fixture',text:source.toString()});
    assert.equal(v.versionNumber,1);assert.notEqual(v.versionId,model);
    assert.deepEqual((await files.modelBytes(owner,v.versionId)).data,source);
    assert.equal(await repo.getJob(owner,job),null);
  }else{
    assert.equal((await admin.query('SELECT count(*)::int AS n FROM lego.schema_history')).rows[0].n,8);
    const m=(await owned(db,owner,c=>c.query('SELECT id,source_sha256,source_bytes FROM lego.models WHERE id=$1',[model]))).rows[0];
    assert.deepEqual(m,{id:model,source_sha256:sha256(source),source_bytes:source.length});
    assert.equal((await owned(db,owner,c=>c.query('SELECT status FROM lego.jobs WHERE id=$1',[job]))).rows[0].status,'cancelled');
    const a=(await owned(db,owner,c=>c.query('SELECT sha256,bytes FROM lego.artifacts WHERE id=$1',[artifact]))).rows[0];
    assert.deepEqual(a,{sha256:sha256(result),bytes:result.length});
    assert.deepEqual(await storage.read(owner,m.source_sha256,m.source_bytes),source);
    assert.deepEqual(await storage.read(owner,a.sha256,a.bytes),result);
  }
  console.log(JSON.stringify({status:'PASS',fixture:mode,liveModal:false}));
}finally{await Promise.all([db.end(),admin.end()]);}
