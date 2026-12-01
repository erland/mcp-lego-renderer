import pg from 'pg';
import {z} from 'zod';
import {CredentialCipher} from './modal/credentials.js';
import {ModalAccounts,assertModalRole} from './modal/accounts.js';
import {Repositories} from './repositories.js';
import {PrivateStorage} from './files/storage.js';
import {assertVolumeCapacity} from './ops/volume.js';
import {Transfers} from './files/transfer.js';
import {releaseSchema} from './jobs/contract.js';
import {DispatchQueue,assertDispatchRole} from './jobs/queue.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

async function main(){
  // No automatic paid work merely by launching the API or building an image.
  if(process.env.LEGO_ENABLE_MODAL_DISPATCH!=='1')throw Error('Dispatcher disabled');
  if(process.env.NODE_ENV==='test'||process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH==='1')throw Error('No live dispatch in test mode');
  if(Object.keys(process.env).some(k=>k.startsWith('MODAL_')&&!['MODAL_DATABASE_URL','MODAL_CREDENTIAL_ENCRYPTION_KEY'].includes(k)))throw Error('Global Modal configuration forbidden');
  const release=releaseSchema.parse({image:process.env.LEGO_WORKER_IMAGE,rendererSourceSha256:process.env.LEGO_RENDERER_SOURCE_SHA256,ldrawSha256:process.env.LEGO_LDRAW_SHA256});
  const db=process.env.DISPATCH_DATABASE_URL,modalDb=process.env.MODAL_DATABASE_URL;
  if(!db||!modalDb||db===modalDb)throw Error('Separate dispatcher and Modal roles required');
  const pool=new pg.Pool({connectionString:db,max:4,connectionTimeoutMillis:5000,statement_timeout:5000});
  const modalPool=new pg.Pool({connectionString:modalDb,max:2,connectionTimeoutMillis:5000,statement_timeout:5000});
  const stop=new AbortController();
  process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort());
  let home:string|undefined;
  try{
    home=await mkdtemp(join(tmpdir(),'lego-dispatch-profile-'));
    process.env.HOME=home;process.env.XDG_CONFIG_HOME=home;process.env.MODAL_CONFIG_PATH=join(home,'empty.toml');
    const {ModalController}=await import('./jobs/controller.js');
    const {Dispatcher}=await import('./jobs/dispatcher.js');
    await assertDispatchRole(pool);await assertModalRole(modalPool);
    const storage=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE??'');
    await assertVolumeCapacity(storage.root,process.env.LEGO_STORAGE_CAP_BYTES);
    const files=new Transfers(pool,new Repositories(pool),storage,async()=>{throw Error('Upload disabled in worker');});
    const accounts=new ModalAccounts(modalPool,new CredentialCipher(process.env.MODAL_CREDENTIAL_ENCRYPTION_KEY??''),async()=>{throw Error('Verification disabled in worker');},'');
    const controller=new ModalController(undefined,process.env.LEGO_MODAL_APP??'lego-renderer');
    await new Dispatcher(new DispatchQueue(pool,release,true),accounts,files,controller).run(stop.signal);
  }finally{await Promise.all([pool.end(),modalPool.end()]);if(home)await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
main().catch(()=>{console.error('Dispatcher stopped');process.exitCode=1;});
