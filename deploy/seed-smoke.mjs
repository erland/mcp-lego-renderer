import assert from 'node:assert/strict';
import pg from 'pg';
import {databaseUrls} from './dist/db-roles.js';
import {Repositories} from './dist/repositories.js';
import {PrivateStorage,sha256} from './dist/files/storage.js';
import {Transfers} from './dist/files/transfer.js';
import {localPreflight} from './dist/files/preflight.js';
import {Lifecycle} from './dist/jobs/lifecycle.js';
import {assertVolumeCapacity} from './dist/ops/volume.js';
const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',third='33333333-3333-4333-8333-333333333333';
const source='0 compose fixture\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n';
const db=new pg.Pool({connectionString:databaseUrls(process.env).runtime,max:2});
try{
  const repo=new Repositories(db),storage=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE);
  await assertVolumeCapacity(storage.root,process.env.LEGO_STORAGE_CAP_BYTES);
  await assert.rejects(assertVolumeCapacity(storage.root,'67108864'));
  const inspect=localPreflight(process.env.LEGO_PYTHON,process.env.LEGO_INSPECT_SCRIPT,process.env.LEGO_LDRAW_DIR);
  const files=new Transfers(db,repo,storage,inspect);
  const lifecycle=new Lifecycle(db,repo,storage,files,undefined,null);
  const release={image:'ghcr.io/example/fixture@sha256:'+'1'.repeat(64),rendererSourceSha256:'2'.repeat(64),ldrawSha256:'3'.repeat(64)};
  for(const [id,n] of [[owner,1],[other,2],[third,3]]){
    const model=await files.upload(id,{name:'Compose fixture',text:source});
    assert.equal(model.sourceSha256,sha256(Buffer.from(source)));
    const input={modelId:model.modelId,kind:'render',options:{views:['iso'],width:640,height:480},idempotencyKey:'compose-'+n};
    const job=await repo.reserveJob(id,input,release);
    if(n===1){
      assert.equal(await lifecycle.cancel(other,job.id),null);
      // The SECURITY DEFINER function is owned by the restricted migration login.
      assert.equal((await lifecycle.cancel(id,job.id)).status,'cancelled');
    }
  }
  console.log('actual preflight, capacity rejection and owner cancel: PASS');
}finally{await db.end();}
