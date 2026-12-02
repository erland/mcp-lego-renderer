import assert from 'node:assert/strict';
import pg from 'pg';
import {dispatchDatabaseUrl} from './dist/db-roles.js';
import {Repositories} from './dist/repositories.js';
import {PrivateStorage,sha256} from './dist/files/storage.js';
import {assertDispatchRole} from './dist/jobs/queue.js';
import {assertModalRole} from './dist/modal/accounts.js';
import {assertVolumeCapacity} from './dist/ops/volume.js';
const owner='11111111-1111-4111-8111-111111111111';
const url=dispatchDatabaseUrl(process.env);
const db=new pg.Pool({connectionString:url,max:1}),modal=new pg.Pool({connectionString:url,max:1});
try{
  await assertDispatchRole(db);await assertModalRole(modal);
  const repo=new Repositories(db),s=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE);
  await assertVolumeCapacity(s.root,process.env.LEGO_STORAGE_CAP_BYTES);
  const models=await repo.listModels(owner);
  assert.equal(models.models.length,1);
  const m=models.models[0];
  const b=await s.read(owner,m.sourceSha256,m.sourceBytes);
  assert.equal(sha256(b),m.sourceSha256);
  assert.match(b.toString(),/compose fixture/);
  console.log('dispatcher role, private shared volume and source bytes: PASS');
}finally{await Promise.all([db.end(),modal.end()]);}
