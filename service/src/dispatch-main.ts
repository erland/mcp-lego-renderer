import {runtimePool} from './db-pool.js';
import {dispatchDatabaseUrl} from './db-roles.js';
import {modalAppName} from './modal/app.js';
let startupStage:'configuration'|'release'|'database_storage'|'dispatch_loop'='configuration';
import {CredentialCipher} from './modal/credentials.js';
import {ModalAccounts,assertModalRole} from './modal/accounts.js';
import {Repositories} from './repositories.js';
import {PrivateStorage} from './files/storage.js';
import {storageLimits} from './ops/volume.js';
import {Transfers} from './files/transfer.js';
import {resolveRelease} from './jobs/release.js';
import {DispatchQueue,assertDispatchRole} from './jobs/queue.js';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

async function main(){
  // No automatic paid work merely by launching the API or building an image.
  if(process.env.LEGO_ENABLE_MODAL_DISPATCH!=='1')throw Error('Dispatcher disabled');
  if(process.env.NODE_ENV==='test'||process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH==='1')throw Error('No live dispatch in test mode');
  if(Object.keys(process.env).some(k=>k.startsWith('MODAL_')&&k!=='MODAL_CREDENTIAL_ENCRYPTION_KEY'))throw Error('Global Modal configuration forbidden');
  const name=modalAppName(process.env.LEGO_MODAL_APP);
  startupStage='release';
  const release=await resolveRelease(process.env);
  startupStage='database_storage';
  const db=dispatchDatabaseUrl(process.env);
  const pool=runtimePool({connectionString:db,max:4,connectionTimeoutMillis:5000,statement_timeout:5000},'dispatcher');
  const modalPool=pool;
  const stop=new AbortController();
  process.once('SIGINT',()=>stop.abort());process.once('SIGTERM',()=>stop.abort());
  let home:string|undefined;
  try{
    home=await mkdtemp(join(tmpdir(),'lego-dispatch-profile-'));
    process.env.HOME=home;process.env.XDG_CONFIG_HOME=home;process.env.MODAL_CONFIG_PATH=join(home,'empty.toml');
    const {ModalController}=await import('./jobs/controller.js');
    const {Dispatcher}=await import('./jobs/dispatcher.js');
    await assertDispatchRole(pool);await assertModalRole(modalPool);
    const storage=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE??'',storageLimits(process.env));
    await storage.check();
    const files=new Transfers(pool,new Repositories(pool),storage,async()=>{throw Error('Upload disabled in worker');});
    const accounts=new ModalAccounts(modalPool,new CredentialCipher(process.env.MODAL_CREDENTIAL_ENCRYPTION_KEY??''),async()=>{throw Error('Verification disabled in worker');},'');
    const controller=new ModalController(undefined,name);
    startupStage='dispatch_loop';
    console.info(JSON.stringify({event:'lego_dispatcher_started'}));
    await new Dispatcher(new DispatchQueue(pool,release,true),accounts,files,controller).run(stop.signal);
    console.info(JSON.stringify({event:'lego_dispatcher_stopped',outcome:'success'}));
  }finally{await pool.end();if(home)await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
main().catch(()=>{console.error(JSON.stringify({event:'lego_dispatcher_stopped',outcome:'failure',stage:startupStage}));process.exitCode=1;});
