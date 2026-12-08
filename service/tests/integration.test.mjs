import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {mkdtemp,cp,appendFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {assertRuntimeRole,Repositories,owned} from '../dist/repositories.js';
import {createInternalApp} from '../dist/app.js';
import {createTestAuth} from '../dist/test-auth.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL;
const runtimeUrl=process.env.TEST_DATABASE_URL;
if(!adminUrl||!runtimeUrl)throw new Error('Real PostgreSQL URLs required; no skipped integration gate');
const hash='a'.repeat(64), library='b'.repeat(64);
const A=randomUUID(),B=randomUUID(),ta=randomBytes(32).toString('base64url'),tb=randomBytes(32).toString('base64url');
const model=(name,validationStatus='valid')=>({name,sourceSha256:hash,sourceBytes:123,validationStatus});
const artifact=jobId=>({jobId,fileName:'model.png',mediaType:'image/png',bytes:100,sha256:hash,provenance:{rendererSourceSha256:hash,ldrawSha256:library,manifestVersion:1}});
const job=(id,key)=>({modelId:id,kind:'render',idempotencyKey:key,options:{views:['iso'],width:1000,height:800}});
test('DEV-005 real PostgreSQL and HTTP MCP',async t=>{
  const admin=new pg.Pool({connectionString:adminUrl,max:3});
  const pool=new pg.Pool({connectionString:runtimeUrl,max:1});
  let app;
  t.after(async()=>{if(app)await app.close();await pool.end();await admin.end();});
  const repo=new Repositories(pool);
  await t.test('migration idempotence, concurrent migration, drift detection and restricted role',async()=>{
    assert.deepEqual(await Promise.all([migrate(admin),migrate(admin)]),[['001_private_metadata.sql','002_oauth_settings.sql','003_private_files.sql','004_modal_accounts.sql','005_dispatch.sql','006_portal_lifecycle.sql','007_auth_policy.sql','008_dispatch_diagnostics.sql','009_model_versions.sql'],['001_private_metadata.sql','002_oauth_settings.sql','003_private_files.sql','004_modal_accounts.sql','005_dispatch.sql','006_portal_lifecycle.sql','007_auth_policy.sql','008_dispatch_diagnostics.sql','009_model_versions.sql']]);
    await assertRuntimeRole(pool);
    await assert.rejects(assertRuntimeRole(admin));
    const temp=await mkdtemp(join(tmpdir(),'lego-migrate-'));
    try{
      await cp(new URL('../migrations/001_private_metadata.sql',import.meta.url),join(temp,'001_private_metadata.sql'));
      await cp(new URL('../migrations/002_oauth_settings.sql',import.meta.url),join(temp,'002_oauth_settings.sql'));
      await cp(new URL('../migrations/003_private_files.sql',import.meta.url),join(temp,'003_private_files.sql'));
      await cp(new URL('../migrations/004_modal_accounts.sql',import.meta.url),join(temp,'004_modal_accounts.sql'));
      await cp(new URL('../migrations/005_dispatch.sql',import.meta.url),join(temp,'005_dispatch.sql'));
      await cp(new URL('../migrations/006_portal_lifecycle.sql',import.meta.url),join(temp,'006_portal_lifecycle.sql'));
      await cp(new URL('../migrations/007_auth_policy.sql',import.meta.url),join(temp,'007_auth_policy.sql'));
      await cp(new URL('../migrations/008_dispatch_diagnostics.sql',import.meta.url),join(temp,'008_dispatch_diagnostics.sql'));
      await cp(new URL('../migrations/009_model_versions.sql',import.meta.url),join(temp,'009_model_versions.sql'));
      await appendFile(join(temp,'001_private_metadata.sql'),'\n-- drift\n');
      await assert.rejects(migrate(admin,temp),/checksum drift/);
    }finally{await rm(temp,{recursive:true,force:true});}
    await assert.rejects(pool.query('DELETE FROM lego.models'),e=>e.code==='42501');
    await assert.rejects(pool.query('SELECT * FROM lego.schema_history'),e=>e.code==='42501');
  });
  let ma,mb,ja,jb,aa,ab;
  await t.test('owner scoped reads, pagination and no context leakage through pool reuse',async()=>{
    ma=await repo.createModel(A,model('Alpha'));
    mb=await repo.createModel(B,model('Bravo'));
    const extra=await repo.createModel(A,model('Other','pending'));
    assert.equal(await repo.getModel(B,ma.id),null);
    assert.equal(await repo.getModel(A,mb.id),null);
    assert.equal((await repo.getModel(A,ma.id)).name,'Alpha');
    const page=await repo.listModels(A,undefined,1);
    assert.equal(page.models.length,1);assert.ok(page.nextCursor);
    const next=await repo.listModels(A,page.nextCursor,1);
    assert.deepEqual(new Set([page.models[0].id,next.models[0].id]),new Set([ma.id,extra.id]));
    assert.equal(next.nextCursor,null);
    assert.equal((await pool.query('SELECT * FROM lego.models')).rowCount,0);
    assert.equal((await repo.listModels(B)).models.length,1);
    await assert.rejects(repo.reserveJob(A,job(extra.id,'pending')),/NOT_FOUND/);
    await assert.rejects(owned(pool,A,async()=>{throw new Error('rollback');}),/rollback/);
    assert.equal((await pool.query('SELECT * FROM lego.models')).rowCount,0);
  });
  await t.test('job idempotency, one active per owner and cross-owner reservation rejection',async()=>{
    await assert.rejects(repo.reserveJob(A,job(mb.id,'foreign')),/NOT_FOUND/);
    const [one,two]=await Promise.all([repo.reserveJob(A,job(ma.id,'same')),repo.reserveJob(A,job(ma.id,'same'))]);
    ja=one;assert.equal(one.id,two.id);
    await assert.rejects(repo.reserveJob(A,{...job(ma.id,'same'),options:{views:['top'],width:800,height:600}}),/JOB_CONFLICT/);
    await assert.rejects(repo.reserveJob(A,job(ma.id,'second')),/JOB_CONFLICT/);
    jb=await repo.reserveJob(B,job(mb.id,'same'));
    assert.notEqual(ja.id,jb.id);
    assert.equal(await repo.getJob(B,ja.id),null);
  });
  await t.test('artifact owner scope, immutable metadata and database enforcement',async()=>{
    await assert.rejects(repo.recordArtifact(B,artifact(ja.id)),/NOT_FOUND/);
    aa=await repo.recordArtifact(A,artifact(ja.id));
    ab=await repo.recordArtifact(B,artifact(jb.id));
    assert.equal(await repo.getArtifact(B,aa.id),null);
    assert.deepEqual((await repo.getJob(A,ja.id)).artifactIds,[aa.id]);
    await assert.rejects(repo.recordArtifact(A,{...artifact(ja.id),fileName:'../escape.png'}),/INVALID_INPUT/);
    assert.equal((await owned(pool,A,c=>c.query('SELECT * FROM lego.models WHERE owner_id=$1',[B]))).rowCount,0);
    await assert.rejects(owned(pool,A,c=>c.query("INSERT INTO lego.models(id,owner_id,name) VALUES($1,$2,'x')",[randomUUID(),B])),e=>e.code==='42501');
    await assert.rejects(owned(pool,A,c=>c.query("INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance) VALUES($1,$2,$3,'bom.csv','text/csv',1,$4,'{}')",[randomUUID(),A,jb.id,hash])),e=>e.code==='23503');
    assert.equal((await pool.query('SELECT * FROM lego.artifacts')).rowCount,0);
  });
  await t.test('test auth denies malformed, duplicate and production configuration',()=>{
    assert.throws(()=>createTestAuth([{ownerId:A,token:'short'}]));
    assert.throws(()=>createTestAuth([{ownerId:A,token:ta},{ownerId:B,token:ta}]));
    const previous=process.env.NODE_ENV;
    try{process.env.NODE_ENV='production';assert.throws(()=>createTestAuth([{ownerId:A,token:ta}]),/forbidden/);}
    finally{if(previous===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=previous;}
  });
  await t.test('real SDK transport: initialize, tool discovery, owner isolation, read-only boundaries',async()=>{
    app=createInternalApp(repo,[{ownerId:A,token:ta},{ownerId:B,token:tb}]);
    const address=await app.listen({host:'127.0.0.1',port:0});
    const url=address+'/mcp';
    let id=0;
    async function rpc(token,method,params={},headers={}){
      const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json','accept':'application/json, text/event-stream',...(token?{authorization:'Bearer '+token}:{}),...headers},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});
      const text=await response.text();
      if(response.status!==200)return {status:response.status,text};
      const line=text.split('\n').find(x=>x.startsWith('data:'));
      return JSON.parse(line?line.slice(5).trim():text);
    }
    const init=await rpc(ta,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'integration-test',version:'1'}});
    assert.equal(init.result.serverInfo.name,'mcp-lego-renderer');
    assert.ok(init.result.protocolVersion);
    const notification=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+ta,'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})});
    assert.equal(notification.status,202);
    const tools=(await rpc(ta,'tools/list')).result.tools;
    assert.deepEqual(tools.map(x=>x.name).sort(),['lego_check_renderer','lego_get_artifact','lego_get_job','lego_get_model','lego_get_version','lego_list_models','lego_list_versions']);
    assert.ok(tools.every(x=>x.annotations.readOnlyHint));
    async function call(token,name,args={}){
      const r=await rpc(token,'tools/call',{name,arguments:args});
      assert.ok(r.result,JSON.stringify(r));
      return {error:r.result.isError??false,data:JSON.parse(r.result.content[0].text)};
    }
    assert.equal((await call(ta,'lego_check_renderer')).data.renderingAvailable,false);
    assert.equal((await call(ta,'lego_get_model',{modelId:ma.logicalModelId})).data.name,'Alpha');
    assert.equal((await call(tb,'lego_get_model',{modelId:mb.logicalModelId})).data.name,'Bravo');
    assert.equal((await call(tb,'lego_list_models')).data.models.length,1);
    assert.equal((await call(ta,'lego_get_model',{modelId:ma.id})).data.code,'NOT_FOUND');
    assert.equal((await call(ta,'lego_get_version',{versionId:ma.id})).data.modelId,ma.logicalModelId);
    assert.equal((await call(tb,'lego_list_versions',{modelId:ma.logicalModelId})).data.code,'NOT_FOUND');
    assert.equal((await call(ta,'lego_list_versions',{modelId:ma.logicalModelId})).data.versions[0].versionId,ma.id);
    const artifact=(await call(ta,'lego_get_artifact',{artifactId:aa.id})).data;
    assert.equal(artifact.availability,'metadata_only');
    assert.equal(artifact.modelId,ma.logicalModelId);assert.equal(artifact.versionId,ma.id);
    assert.equal(artifact.versionNumber,1);assert.equal(artifact.jobId,ja.id);
    const job=(await call(ta,'lego_get_job',{jobId:ja.id})).data;
    assert.equal(job.modelId,ma.logicalModelId);assert.equal(job.versionId,ma.id);
    assert.equal(job.jobId,ja.id);assert.equal(job.versionNumber,1);
    assert.equal(job.sourceSha256,artifact.sourceSha256);
    for(const [name,key,foreign] of [['lego_get_model','modelId',ma.logicalModelId],['lego_get_job','jobId',ja.id],['lego_get_artifact','artifactId',aa.id]]){
      const cross=await call(tb,name,{[key]:foreign});
      const absent=await call(tb,name,{[key]:randomUUID()});
      assert.deepEqual(cross,{error:true,data:{code:'NOT_FOUND'}});
      assert.deepEqual(cross,absent);
    }
    assert.equal((await call(tb,'lego_get_artifact',{artifactId:ab.id})).data.id,ab.id);
    const spoof=await rpc(tb,'tools/call',{name:'lego_get_model',arguments:{modelId:ma.logicalModelId,ownerId:A}},{'x-owner-id':A});
    assert.ok(spoof.error||spoof.result?.isError);
    assert.equal((await rpc(null,'tools/list')).status,401);
    assert.equal((await rpc(randomBytes(32).toString('base64url'),'tools/list')).status,401);
    assert.equal((await rpc(ta,'tools/list',{},{origin:'https://evil.example'})).status,403);
    const big=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+ta,'content-type':'application/json','accept':'application/json, text/event-stream'},body:JSON.stringify({x:'x'.repeat(270000)})});
    assert.equal(big.status,413);
    assert.equal((await fetch(url,{headers:{authorization:'Bearer '+ta}})).status,405);
    assert.equal((await pool.query('SELECT * FROM lego.jobs')).rowCount,0);
    assert.equal((await repo.getJob(A,ja.id)).status,'queued');
  });
});
