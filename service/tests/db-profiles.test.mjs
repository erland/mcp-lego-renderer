import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,cp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import pg from 'pg';
import {databaseUrls,resolveBinding,quoteRole,assertSameEndpoint,assertRls} from '../dist/db-roles.js';
import {migrate} from '../dist/migrations.js';
import {assertRuntimeRole,Repositories,owned} from '../dist/repositories.js';
import {assertAuthRole} from '../dist/auth/store.js';
import {assertModalRole} from '../dist/modal/accounts.js';
import {DispatchQueue,assertDispatchRole} from '../dist/jobs/queue.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL;
if(!adminUrl)throw Error('Real PostgreSQL required');
const fixturePassword='local-ci-flex-only';
const release={image:'ghcr.io/example/fixture@sha256:'+'1'.repeat(64),rendererSourceSha256:'2'.repeat(64),ldrawSha256:'3'.repeat(64)};
function urlFor(role,db){
  const u=new URL(adminUrl);
  u.username=role;u.password=fixturePassword;u.pathname='/'+db;
  return u.toString();
}
function runCli(env){
  return execFileSync(process.execPath,['dist/migrate-cli.js'],{env:{...process.env,NODE_ENV:'production',...env},encoding:'utf8',stdio:['ignore','pipe','pipe']});
}
test('DB URL defaults and endpoint rejection',()=>{
  const base='postgresql://one:pass@db/lego';
  assert.deepEqual(databaseUrls({DATABASE_URL:base}),{runtime:base,migration:base,dispatch:base});
  assert.equal(quoteRole('a"b'),'"a""b"');
  assert.throws(()=>assertSameEndpoint([base,'postgresql://one:pass@db/other']));
  assert.throws(()=>assertSameEndpoint([base,'postgresql://one:pass@db/lego?user=other']));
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
      if(created)await admin.query('DROP DATABASE '+quoteRole(db)+' WITH (FORCE)');
      for(const id of ids)await admin.query('DROP ROLE IF EXISTS '+quoteRole(id));
      await admin.end();await rm(temp,{recursive:true,force:true});
    });
    for(const id of ids)await admin.query('CREATE ROLE '+quoteRole(id)+" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT PASSWORD '"+fixturePassword+"'");
    await admin.query('CREATE DATABASE '+quoteRole(db)+' OWNER '+quoteRole(mg));created=true;
    await admin.query('REVOKE ALL ON DATABASE '+quoteRole(db)+' FROM PUBLIC');
    await admin.query('GRANT CONNECT ON DATABASE '+quoteRole(db)+' TO '+ids.map(quoteRole).join(', '));
    const env={DATABASE_URL:urlFor(rt,db),MIGRATION_DATABASE_URL:mg===rt?'':urlFor(mg,db),DISPATCH_DATABASE_URL:dp===rt?'':urlFor(dp,db)};
    const urls=databaseUrls(env),b=await resolveBinding(urls);
    const open=url=>{const p=new pg.Pool({connectionString:url,max:2});pools.push(p);return p;};
    const m=open(urls.migration),api=open(urls.runtime),dispatch=open(urls.dispatch);
    // Initial version with actual historical migration prefix; retain a real row.
    const all=(await readdir(new URL('../migrations/',import.meta.url))).filter(x=>/^\d{3}_.*\.sql$/.test(x)).sort();
    for(const name of all.slice(0,4))await cp(new URL('../migrations/'+name,import.meta.url),join(temp,name));
    assert.deepEqual(await migrate(m,temp,b),all.slice(0,4));
    const owner=randomUUID(),other=randomUUID(),model=randomUUID();
    await owned(api,owner,c=>c.query("INSERT INTO lego.models(id,owner_id,name,source_sha256,source_bytes,validation_status,source_stored,validation_summary) VALUES($1,$2,'prior version',$3,100,'valid',true,'{}'::jsonb)",[model,owner,'a'.repeat(64)]));
    // Exercise actual production CLI to upgrade, then restart/idempotent run.
    assert.deepEqual(JSON.parse(runCli(env)).files,all);
    const history=(await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows;
    assert.deepEqual(JSON.parse(runCli(env)).files,all);
    assert.deepEqual((await m.query('SELECT name,sha256,applied_at FROM lego.schema_history ORDER BY name')).rows,history);
    await assertRuntimeRole(api);await assertAuthRole(api);await assertModalRole(api);await assertDispatchRole(dispatch);await assertModalRole(dispatch);
    await assertRls(api,['lego.settings'],rt===mg);
    const repo=new Repositories(api);
    assert.equal((await repo.getModel(owner,model)).name,'prior version');
    assert.equal(await repo.getModel(other,model),null);
    const job=await repo.reserveJob(owner,{modelId:model,kind:'render',idempotencyKey:'flex',options:{views:['iso'],width:640,height:480}},release);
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
