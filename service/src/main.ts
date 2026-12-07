import {runtimePool} from './db-pool.js';
import {boundRole,assertRls,databaseUrls} from './db-roles.js';
import {configuration} from './auth/config.js';
import {AuthStore,assertAuthRole} from './auth/store.js';
import {Tokens} from './auth/tokens.js';
import {googleProvider} from './auth/google.js';
import {Settings} from './auth/settings.js';
import {oauthApp} from './auth/server.js';
import {assertRuntimeRole,Repositories} from './repositories.js';
import {PrivateStorage} from './files/storage.js';
import {storageLimits} from './ops/volume.js';
import {localPreflight} from './files/preflight.js';
import {NativeDownloader} from './files/native.js';
import {Transfers} from './files/transfer.js';
import {CredentialCipher} from './modal/credentials.js';
import {ModalAccounts,assertModalRole} from './modal/accounts.js';
import {verifyModal,verifyModalApp} from './modal/verifier.js';
import {modalAppName} from './modal/app.js';
import {Lifecycle} from './jobs/lifecycle.js';
import {dailyJobLimit} from './jobs/limits.js';
import {resolveRelease} from './jobs/release.js';

async function main(){
  const dailyLimit=dailyJobLimit(process.env.LEGO_MAX_DAILY_JOBS);
  const cfg=configuration(process.env);
  if(process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH==='1')throw Error('Internal mode not allowed');
  const db=databaseUrls(process.env).runtime;
  const cipher=new CredentialCipher(process.env.MODAL_CREDENTIAL_ENCRYPTION_KEY??'');
  const pool=runtimePool({connectionString:db,max:8,connectionTimeoutMillis:5000,statement_timeout:5000},'api');
  const authPool=pool,modalPool=pool;
  try{
    await assertRuntimeRole(pool);await assertAuthRole(authPool);await assertModalRole(modalPool);
    await assertRls(pool,['lego.settings'],(await boundRole(pool,'runtime')).sharedOwner);
    const store=new AuthStore(authPool,true);
    // Validate signing material before changing the persistent access policy.
    const tokens=await Tokens.create(store,cfg.origin,cfg.resource,cfg.key);
    await pool.query('SELECT source_stored,validation_summary FROM lego.model_versions LIMIT 0');
    await pool.query('SELECT stored FROM lego.artifacts LIMIT 0');
    const repo=new Repositories(pool);
    const storage=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE??'',storageLimits(process.env));
    await storage.check();
    const inspect=localPreflight(process.env.LEGO_PYTHON??'/usr/bin/python3',process.env.LEGO_INSPECT_SCRIPT??'',process.env.LEGO_LDRAW_DIR??'');
    const hosts=new Set((process.env.LEGO_NATIVE_ALLOWED_HOSTS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
    // Restrict production egress to explicitly configured file hosts. Empty means no native fetch.
    const downloader=new NativeDownloader(undefined,undefined,30000,hosts.size?hosts:new Set(['disabled.invalid']));
    const files=new Transfers(pool,repo,storage,inspect,downloader,cfg.origin);
    const name=modalAppName(process.env.LEGO_MODAL_APP);
    const modal=new ModalAccounts(modalPool,cipher,verifyModal,cfg.origin+'/settings/modal',(credentials,createIfMissing)=>verifyModalApp(credentials,name,createIfMissing));
    const release=process.env.LEGO_ENABLE_JOB_ADMISSION==='1'?await resolveRelease(process.env):null;
    const lifecycle=new Lifecycle(pool,repo,storage,files,modal,release,dailyLimit);
    const ready=async()=>{
      await Promise.all([pool.query('SELECT 1'),storage.check()]);
      if(!await store.policyCurrent())throw Error('Authorization policy changed');
    };
    await pool.query('SELECT deleted_at FROM lego.model_versions LIMIT 0');
    await pool.query('SELECT account_revision FROM lego.jobs LIMIT 0');
    const app=oauthApp(cfg,store,tokens,googleProvider(cfg.google),new Settings(pool),repo,files,modal,lifecycle,ready);
    const host=process.env.HOST??'127.0.0.1',port=Number(process.env.PORT??3000);
    if(!['127.0.0.1','0.0.0.0'].includes(host)||!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid listener');
    if(host==='0.0.0.0'&&process.env.LEGO_TLS_PROXY_READY!=='1')throw Error('Explicit TLS proxy configuration required');
    await store.initializePolicy(cfg.google.allowedEmails,cfg.redirects);
    await ready();
    await app.listen({host,port});console.log('LEGO OAuth service listening');
    let maintenance:Promise<unknown>|undefined;
    const sweep=()=>{if(!maintenance)maintenance=lifecycle.sweepBatch().then(r=>{if(r.failed)console.error('Retention cleanup needs retry');},()=>{console.error('Retention cleanup needs retry');}).finally(()=>{maintenance=undefined;});};
    const retention=setInterval(sweep,15*60*1000);sweep();
    let closing=false;const close=async()=>{if(closing)return;closing=true;clearInterval(retention);await maintenance;await app.close();await pool.end();};
    process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
  }catch{await pool.end();throw Error('OAuth startup failed');}
}
main().catch(()=>{console.error('OAuth startup failed');process.exitCode=1;});
