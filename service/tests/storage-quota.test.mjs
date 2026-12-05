import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {mkdtemp,rm,mkdir,writeFile,truncate,chmod,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {PrivateStorage,sha256,lockStorage} from '../dist/files/storage.js';
import {storageLimits,checkWriteCapacity} from '../dist/ops/volume.js';
import {copyStorage} from '../dist/ops/migrate-storage.js';
import {owned} from '../dist/repositories.js';

const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333';
const cap=64n*1024n*1024n;
const limits={maxBytes:cap,minFreeBytes:cap};
test('storage budget, block reserve and inode reserve are independent of total filesystem size',()=>{
  const fs={blocks:1000000000n,bsize:4096n,bavail:1000000n,files:100000n,ffree:10000n};
  checkWriteCapacity(fs,cap-2n,2n,limits);
  assert.throws(()=>checkWriteCapacity(fs,cap-1n,2n,limits),/RESOURCE_LIMIT/);
  assert.throws(()=>checkWriteCapacity({...fs,bavail:1n},0n,1n,limits),/RESOURCE_LIMIT/);
  assert.throws(()=>checkWriteCapacity({...fs,ffree:100n},0n,1n,limits),/RESOURCE_LIMIT/);
  assert.equal(storageLimits().maxBytes,2147483648n);
  assert.throws(()=>storageLimits({LEGO_STORAGE_MAX_BYTES:'0'}));
});
test('global quota across two owners and database roles serializes concurrent writers, including orphan bytes',async()=>{
  assert.ok(process.env.TEST_DATABASE_URL&&process.env.TEST_DISPATCH_DATABASE_URL);
  const root=await mkdtemp(join(tmpdir(),'lego-global-'));
  const api=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
  const dispatcher=new pg.Pool({connectionString:process.env.TEST_DISPATCH_DATABASE_URL});
  try{
    const first=await PrivateStorage.create(join(root,'private'),limits);
    const second=await PrivateStorage.create(first.root,limits);
    await mkdir(join(first.root,c),{mode:0o700});
    const orphan=join(first.root,c,'f'.repeat(64));
    await writeFile(orphan,'x',{mode:0o600});await truncate(orphan,Number(cap)-3);await chmod(orphan,0o400);
    const data=Buffer.from('ab'),hash=sha256(data);
    const results=await Promise.allSettled([[api,a,first],[dispatcher,b,second]].map(([pool,owner,store])=>owned(pool,owner,async db=>{
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5001))',[owner]);
      await lockStorage(db);await store.put(owner,data,hash);
    })));
    assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
    assert.match(results.find(x=>x.status==='rejected').reason.message,/RESOURCE_LIMIT/);
    assert.equal(await first.usage(),cap-1n);
    const winner=results[0].status==='fulfilled'?a:b;
    await owned(api,winner,async db=>{await lockStorage(db);await first.put(winner,data,hash);});
    assert.deepEqual(await first.read(winner,hash,data.length),data);
    await owned(api,c,async db=>{await lockStorage(db);await first.sweep(c,new Set());});
    const loser=winner===a?b:a;
    await owned(dispatcher,loser,async db=>{await lockStorage(db);await second.put(loser,data,hash);});
    assert.equal(await first.usage(),4n);
  }finally{await Promise.all([api.end(),dispatcher.end()]);await rm(root,{recursive:true,force:true});}
});
test('offline copy checks references and hashes, rejects conflicts, resumes without modifying legacy data',async()=>{
  const root=await mkdtemp(join(tmpdir(),'lego-copy-'));
  try{
    const source=await PrivateStorage.create(join(root,'old'),limits);
    const target=await PrivateStorage.create(join(root,'new'),limits);
    const bytes=Buffer.from('model'),digest=sha256(bytes),refs=[{owner:a,digest,bytes:bytes.length}];
    await source.put(a,bytes,digest);
    await assert.rejects(copyStorage(source,target,[{owner:b,digest,bytes:bytes.length}]),/reference/);
    assert.equal(await target.usage(),0n);
    const stray=Buffer.from('unrelated');await target.put(b,stray,sha256(stray));
    await assert.rejects(copyStorage(source,target,refs),/unrelated/);
    await target.sweep(b,new Set());
    assert.equal((await copyStorage(source,target,refs)).files,1);
    assert.equal((await copyStorage(source,target,refs)).files,1);
    assert.deepEqual(await target.read(a,digest,bytes.length),bytes);
    assert.deepEqual(await readFile(join(source.root,a,digest)),bytes);
    assert.equal((await stat(join(target.root,a,digest))).mode&0o777,0o400);
    // Same-size corruption must be caught before a retry can write anything.
    const oldFile=join(source.root,a,digest);
    await chmod(oldFile,0o600);await writeFile(oldFile,Buffer.from('other'));await chmod(oldFile,0o400);
    await assert.rejects(copyStorage(source,target,refs),/INTEGRITY_FAILED/);
    assert.deepEqual(await target.read(a,digest,bytes.length),bytes);
  }finally{await rm(root,{recursive:true,force:true});}
});
