import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,cp,readdir,rm,appendFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {databaseUrls,dispatchDatabaseUrl,resolveBinding,quoteRole,assertSameEndpoint,assertRls} from '../dist/db-roles.js';
import {migrate,migrateWithReport} from '../dist/migrations.js';
import {resetLegacyDomain,CONFIRM} from '../dist/ops/reset-legacy-domain.js';
import {assertRuntimeRole,Repositories,owned} from '../dist/repositories.js';
import {assertAuthRole} from '../dist/auth/store.js';
import {assertModalRole} from '../dist/modal/accounts.js';
import {DispatchQueue,assertDispatchRole} from '../dist/jobs/queue.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL;
if(!adminUrl)throw Error('Real PostgreSQL required');
// Disposable, deliberately difficult credentials. Never use real secrets in CI.
const passwordFor=role=>'ci-$VAR @:/?#%2F %ZZ \'"\\ å '+role;
const release={image:'ghcr.io/example/fixture@sha256:'+'1'.repeat(64),rendererSourceSha256:'2'.repeat(64),ldrawSha256:'3'.repeat(64)};
function urlFor(role,db){
  const u=new URL(adminUrl);
  u.username=encodeURIComponent(role);u.password=encodeURIComponent(passwordFor(role));u.pathname='/'+db;
  return u.toString();
}
function runCli(env){
  // The legacy CI step sets MIGRATION_DATABASE_URL for its separate fixture CLI.
  // Never inherit another profile's credentials into a production-config test.
  const clean=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('DB_')&&!['DATABASE_URL','MIGRATION_DATABASE_URL','DISPATCH_DATABASE_URL','LEGO_ALLOW_LEGACY_RESET','LEGO_ENABLE_JOB_ADMISSION','LEGO_ENABLE_MODAL_DISPATCH'].includes(key)));
  return execFileSync(process.execPath,['dist/migrate-cli.js'],{env:{...clean,NODE_ENV:'production',...env},encoding:'utf8',stdio:['ignore','pipe','pipe']});
}
test('DB URL defaults and endpoint rejection',()=>{
  const base='postgresql://one:pass@db/lego';
  assert.deepEqual(databaseUrls({DATABASE_URL:base}),{runtime:base,migration:base,dispatch:base});
  assert.equal(quoteRole('a"b'),'"a""b"');
  assert.throws(()=>assertSameEndpoint([base,'postgresql://one:pass@db/other']));
  assert.throws(()=>assertSameEndpoint([base,'postgresql://one:pass@db/lego?user=other']));
});
test('split configuration defaults, literal credentials, strict conflict and validation',()=>{
  const base={DB_HOST:'postgres',DB_NAME:'lego renderer',DB_USER:'user@%2F',DB_PASSWORD:passwordFor('literal')};
  const u=databaseUrls(base);
  assert.equal(u.runtime,u.migration);assert.equal(u.runtime,u.dispatch);
  const parsed=new URL(u.runtime);
  assert.equal(parsed.port,'5432');assert.equal(parsed.searchParams.get('sslmode'),'disable');
  assert.equal(decodeURIComponent(parsed.username),base.DB_USER);
  assert.equal(decodeURIComponent(parsed.password),base.DB_PASSWORD);
  assert.equal(decodeURIComponent(parsed.pathname.slice(1)),base.DB_NAME);
  const sep=databaseUrls({...base,DB_MIGRATION_USER:'ddl user',DB_MIGRATION_PASSWORD:'ddl:secret',DB_DISPATCH_USER:'worker',DB_DISPATCH_PASSWORD:'worker#secret',DB_SSLMODE:'verify-full',DB_PORT:'5433'});
  assert.equal(new URL(sep.migration).username,'ddl%20user');
  assert.equal(decodeURIComponent(new URL(sep.dispatch).password),'worker#secret');
  assert.equal(new URL(sep.runtime).searchParams.get('sslmode'),'verify-full');
  assert.equal(dispatchDatabaseUrl({...base,DB_DISPATCH_PASSWORD:'another'}),databaseUrls({...base,DB_DISPATCH_PASSWORD:'another'}).dispatch);
  assert.equal(dispatchDatabaseUrl({DISPATCH_DATABASE_URL:'postgres://u:p@db/name'}),'postgres://u:p@db/name');
  assert.equal(new URL(databaseUrls({...base,DB_HOST:'2001:db8::1'}).runtime).hostname,'[2001:db8::1]');
  for(const extra of [{DATABASE_URL:'postgres://u:p@db/name'},{MIGRATION_DATABASE_URL:'postgres://u:p@db/name'},{DISPATCH_DATABASE_URL:'postgres://u:p@db/name'},{DB_MIGRATION_USER:'other'},{DB_DISPATCH_USER:'other'},{DB_PORT:'0'},{DB_PORT:'65536'},{DB_PORT:'abc'},{DB_HOST:'db?user=other'},{DB_SSLMODE:'prefer'},{DB_PASSWORD:''}]){
    assert.throws(()=>databaseUrls({...base,...extra}));
  }
  assert.throws(()=>databaseUrls({DATABASE_URL:'postgres://u:p@db/name',DB_PORT:'5432'}));
  assert.throws(()=>dispatchDatabaseUrl({DISPATCH_DATABASE_URL:'postgres://u:p@db/name',DB_HOST:'db'}));
  assert.throws(()=>databaseUrls({DB_HOST:'postgres'}));
});
for(const profile of ['one','two','three','migration-shared','dispatch-migration-shared']){
  test('real PostgreSQL profile: '+profile,async t=>{
    const admin=new pg.Pool({connectionString:adminUrl});
    const db='lego_flex_'+profile.replaceAll('-','_');
    const rt='Flex '+profile+' API';
    const mg=['one','migration-shared'].includes(profile)?rt:'Flex '+profile+' migrate';
    const dp=['one','two'].includes(profile)?rt:profile==='dispatch-migration-shared'?mg:'Flex '+profile+' dispatcher';
    const ids=[...new Set([rt,mg,dp])];
    const pools=[];
    const temp=await mkdtemp(join(tmpdir(),'lego-flex-prefix-'));
    let created=false;
    t.after(async()=>{
      await Promise.all(pools.map(p=>p.end()));
      if(created)await admin.query('DROP DATABASE '+quoteRole(db));
      for(const id of ids)await admin.query('DROP ROLE IF EXISTS '+quoteRole(id));
      await admin.end();await rm(temp,{recursive:true,force:true});
    });
    for(const id of ids){
      const literal=(await admin.query('SELECT quote_literal($1::text) AS value',[passwordFor(id)])).rows[0].value;
      await admin.query('CREATE ROLE '+quoteRole(id)+' LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD '+literal);
    }
    await admin.query('CREATE DATABASE '+quoteRole(db)+' OWNER '+quoteRole(mg));created=true;
    await admin.query('REVOKE ALL ON DATABASE '+quoteRole(db)+' FROM PUBLIC');
    await admin.query('GRANT CONNECT ON DATABASE '+quoteRole(db)+' TO '+ids.map(quoteRole).join(', '));
    const env={DATABASE_URL:urlFor(rt,db),MIGRATION_DATABASE_URL:mg===rt?'':urlFor(mg,db),DISPATCH_DATABASE_URL:dp===rt?'':urlFor(dp,db)};
    const base=new URL(adminUrl);
    const split={DB_HOST:base.hostname,DB_PORT:base.port,DB_NAME:db,DB_USER:rt,DB_PASSWORD:passwordFor(rt),DB_SSLMODE:'disable',
      ...(mg===rt?{}:{DB_MIGRATION_USER:mg,DB_MIGRATION_PASSWORD:passwordFor(mg)}),
      ...(dp===rt?{}:{DB_DISPATCH_USER:dp,DB_DISPATCH_PASSWORD:passwordFor(dp)})};
    const urls=databaseUrls(split),b=await resolveBinding(urls);
    assert.deepEqual(await resolveBinding(databaseUrls(env)),b);
    assert.throws(()=>runCli({...split,DATABASE_URL:env.DATABASE_URL}),e=>e.status===1&&!String(e.stderr).includes(passwordFor(rt)));
    const open=url=>{const p=new pg.Pool({connectionString:url,max:2});pools.push(p);return p;};
    const m=open(urls.migration);let api=open(urls.runtime),dispatch=open(urls.dispatch);
    // Initial version with actual historical migration prefix; retain a real row.
    const all=(await readdir(new URL('../migrations/',import.meta.url))).filter(x=>/^\d{3}_.*\.sql$/.test(x)).sort();
    for(const name of all.slice(0,4))await cp(new URL('../migrations/'+name,import.meta.url),join(temp,name));
    assert.deepEqual(await migrate(m,temp,b),all.slice(0,4));
    const owner=randomUUID(),other=randomUUID(),model=randomUUID();
    await owned(api,owner,c=>c.query("INSERT INTO lego.models(id,owner_id,name,source_sha256,source_bytes,validation_status,source_stored,validation_summary) VALUES($1,$2,'prior version',$3,100,'valid',true,'{}'::jsonb)",[model,owner,'a'.repeat(64)]));
    await owned(api,owner,c=>c.query("INSERT INTO lego.settings(owner_id,width,height,view) VALUES($1,640,480,'front')",[owner]));
    const before=(await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows;
    // The DDL owner is not a superuser in any of these profiles. The new
    // migration must see legacy rows even with FORCE RLS and no owner context.
    assert.throws(()=>runCli(split),e=>e.status===1&&String(e.stderr).includes('legacy model domain is not empty')&&!String(e.stderr).includes(passwordFor(rt)));
    assert.throws(()=>runCli({...split,LEGO_ALLOW_LEGACY_RESET:'1'}),e=>e.status===1&&String(e.stderr).includes('legacy model domain is not empty'));
    assert.deepEqual((await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows,before);
    assert.equal((await owned(api,owner,c=>c.query('SELECT name FROM lego.models WHERE id=$1',[model]))).rows[0].name,'prior version');
    assert.equal((await m.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='lego.models'::regclass")).rows[0].relforcerowsecurity,true);
    // Upgrade the disposable legacy DB to the exact final v1 prefix.
    for(const name of all.slice(4,8))await cp(new URL('../migrations/'+name,import.meta.url),join(temp,name));
    assert.deepEqual(await migrate(m,temp,b),all.slice(0,8));
    const jobId=randomUUID(),artifactId=randomUUID();
    await owned(api,owner,async c=>{
      await c.query("INSERT INTO lego.jobs(id,owner_id,model_id,source_sha256,kind,options,idempotency_key,request_sha256) VALUES($1,$2,$3,$4,'render','{}','reset-fixture',$5)",[jobId,owner,model,'a'.repeat(64),'b'.repeat(64)]);
      await c.query("INSERT INTO lego.artifacts(id,owner_id,job_id,file_name,media_type,bytes,sha256,provenance) VALUES($1,$2,$3,'model.json','application/json',1,$4,'{}')",[artifactId,owner,jobId,'c'.repeat(64)]);
    });
    const savedHistory=(await m.query('SELECT * FROM lego.schema_history ORDER BY name')).rows;
    const savedBinding=(await m.query('SELECT * FROM lego_config.role_binding')).rows;
    await owned(m,owner,c=>c.query("INSERT INTO lego_modal.accounts(owner_id,revision,status) VALUES($1,$2,'disconnected')",[owner,randomUUID()]));
    await m.query("INSERT INTO lego_auth.identities(owner_id,issuer,subject) VALUES($1,'fixture','reset-fixture')",[owner]);
    const savedModal=(await owned(m,owner,c=>c.query('SELECT * FROM lego_modal.accounts WHERE owner_id=$1',[owner]))).rows;
    const savedAuth=(await m.query('SELECT * FROM lego_auth.identities WHERE owner_id=$1',[owner])).rows;
    assert.throws(()=>runCli(split),e=>e.status===1&&String(e.stderr).includes('legacy model domain is not empty'));
    await assert.rejects(resetLegacyDomain(m,b,db,'wrong-confirmation'),/RESET_CONFIRMATION_REQUIRED/);
    await assert.rejects(resetLegacyDomain(m,b,db+'-wrong',CONFIRM),/RESET_DATABASE_MISMATCH/);
    await assert.rejects(resetLegacyDomain(m,b,db,CONFIRM),/RESET_OTHER_CONNECTIONS/);
    const allow={admissionDisabled:true,dispatchDisabled:true};
    await assert.rejects(migrateWithReport(m,undefined,b,allow),/RESET_OTHER_CONNECTIONS/);
    assert.throws(()=>runCli({...split,LEGO_ALLOW_LEGACY_RESET:'true'}),e=>e.status===1&&String(e.stderr).includes('must be 0 or 1'));
    // Close other pools without destroying test DB. Reconnect below via fresh pools.
    await Promise.all([api.end(),dispatch.end()]);pools.splice(pools.indexOf(api),1);pools.splice(pools.indexOf(dispatch),1);
    await assert.rejects(resetLegacyDomain(m,b,db,CONFIRM),/RESET_ACTIVE_JOBS/);
    for(const status of ['queued','running','needs_recovery']){
      await owned(m,owner,c=>c.query('UPDATE lego.jobs SET status=$2 WHERE id=$1',[jobId,status]));
      await assert.rejects(migrateWithReport(m,undefined,b,allow),/RESET_ACTIVE_JOBS/);
    }
    await assert.rejects(migrateWithReport(m,undefined,b,{...allow,admissionDisabled:false}),/RESET_RUNTIME_ENABLED/);
    await assert.rejects(migrateWithReport(m,undefined,b,{...allow,dispatchDisabled:false}),/RESET_RUNTIME_ENABLED/);
    assert.deepEqual((await m.query('SELECT * FROM lego.schema_history ORDER BY name')).rows,savedHistory);
    assert.equal((await m.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='lego.jobs'::regclass")).rows[0].relforcerowsecurity,true);
    await owned(m,owner,c=>c.query("UPDATE lego.jobs SET status='cancelled',phase='terminal',cancel_requested=true WHERE id=$1",[jobId]));
    // Inject a late failure after 009 DDL: deletion and DDL must both roll back.
    await cp(new URL('../migrations/'+all[8],import.meta.url),join(temp,all[8]));
    await appendFile(join(temp,all[8]),"\nSELECT 1/0;\n");
    await assert.rejects(migrateWithReport(m,temp,b,allow),e=>e.code==='22012');
    assert.deepEqual((await m.query('SELECT * FROM lego.schema_history ORDER BY name')).rows,savedHistory);
    assert.equal((await owned(m,owner,c=>c.query('SELECT id FROM lego.models WHERE id=$1',[model]))).rowCount,1);
    assert.equal((await owned(m,owner,c=>c.query('SELECT id FROM lego.jobs WHERE id=$1',[jobId]))).rowCount,1);
    assert.equal((await owned(m,owner,c=>c.query('SELECT id FROM lego.artifacts WHERE id=$1',[artifactId]))).rowCount,1);
    assert.equal((await m.query("SELECT relforcerowsecurity FROM pg_class WHERE oid='lego.models'::regclass")).rows[0].relforcerowsecurity,true);
    // Keep the manual success regression on one profile; automatic on four.
    if(profile==='one'){
      assert.deepEqual(await resetLegacyDomain(m,b,db,CONFIRM),{status:'ok',models:1,jobs:1,artifacts:1,filesystemChanged:false});
      assert.deepEqual((await m.query('SELECT * FROM lego.schema_history ORDER BY name')).rows,savedHistory);
    }else{
      assert.deepEqual(await migrateWithReport(m,undefined,b,allow),{files:all,legacyReset:{models:1,jobs:1,artifacts:1}});
      assert.deepEqual((await m.query('SELECT * FROM lego.schema_history ORDER BY name')).rows.slice(0,8),savedHistory);
    }
    assert.deepEqual((await m.query('SELECT * FROM lego_config.role_binding')).rows,savedBinding);
    assert.deepEqual((await m.query('SELECT * FROM lego_auth.identities WHERE owner_id=$1',[owner])).rows,savedAuth);
    assert.deepEqual((await owned(m,owner,c=>c.query('SELECT * FROM lego_modal.accounts WHERE owner_id=$1',[owner]))).rows,savedModal);
    assert.equal((await owned(m,owner,c=>c.query('SELECT id FROM lego.models WHERE id=$1',[model]))).rowCount,0);
    api=open(urls.runtime);dispatch=open(urls.dispatch);
    assert.deepEqual(JSON.parse(runCli(split)).files,all);
    assert.deepEqual((await owned(api,owner,c=>c.query('SELECT width,height,view FROM lego.settings WHERE owner_id=$1',[owner]))).rows[0],{width:640,height:480,view:'front'});
    const history=(await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows;
    await assert.rejects(resetLegacyDomain(m,b,db,CONFIRM),/RESET_HISTORY_MISMATCH/);
    assert.deepEqual(JSON.parse(runCli(env)).files,all);
    assert.deepEqual((await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows,history);
    await assertRuntimeRole(api);await assertAuthRole(api);await assertModalRole(api);await assertDispatchRole(dispatch);await assertModalRole(dispatch);
    await assertRls(api,['lego.settings'],rt===mg);
    const repo=new Repositories(api);
    assert.equal(await repo.getModel(owner,model),null);
    const v=await repo.createModel(owner,{name:'new version',sourceSha256:'a'.repeat(64),sourceBytes:100,validationStatus:'valid'});
    assert.equal(v.versionNumber,1);
    await owned(m,owner,c=>c.query("UPDATE lego.model_versions SET source_stored=true,validation_summary='{}'::jsonb WHERE owner_id=$1 AND id=$2",[owner,v.id]));
    assert.deepEqual(JSON.parse(runCli({...env,LEGO_ALLOW_LEGACY_RESET:'1'})),{status:'ok',files:all});
    assert.equal((await repo.getModel(owner,v.id)).name,'new version');
    assert.equal(await repo.getModel(other,v.id),null);
    const job=await repo.reserveJob(owner,{modelId:v.id,kind:'render',idempotencyKey:'flex',options:{views:['iso'],width:640,height:480}},release);
    assert.equal(await repo.getJob(other,job.id),null);
    assert.equal((await owned(api,other,c=>c.query('SELECT id FROM lego.jobs WHERE id=$1',[job.id]))).rowCount,0);
    const queue=new DispatchQueue(dispatch,release);
    const claim=await queue.claim();assert.equal(claim?.id,job.id);
    assert.equal(await queue.finish(claim,'failed','RENDER_FAILED'),'failed');
    if(rt!==mg){
      await assert.rejects(api.query('ALTER TABLE lego.models DISABLE ROW LEVEL SECURITY'),e=>e.code==='42501');
      await assert.rejects(api.query("UPDATE lego_config.role_binding SET binding='{}'"),e=>e.code==='42501');
    }
    if(dp!==rt&&dp!==mg){
      await assert.rejects(dispatch.query('SELECT * FROM lego_auth.identities'),e=>e.code==='42501');
      await assert.rejects(dispatch.query("UPDATE lego_modal.accounts SET status='disconnected'"),e=>e.code==='42501');
      await assert.rejects(assertDispatchRole(api));
    }
    // Changing the binding for an existing DB must fail without modifying grants/history.
    if(rt!==dp)await assert.rejects(migrate(m,undefined,{...b,dispatch:rt}),/binding changed/);
    await assert.rejects(resolveBinding({...urls,runtime:adminUrl}),/same host, port and database/);
    const superUrl=new URL(adminUrl);superUrl.pathname='/'+db;
    await assert.rejects(resolveBinding({...urls,runtime:superUrl.toString()}),/Restricted database login/);
    await assert.rejects(assertRuntimeRole(admin));
  });
}
