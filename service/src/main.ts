import pg from 'pg';
import {configuration} from './auth/config.js';
import {AuthStore,assertAuthRole} from './auth/store.js';
import {Tokens} from './auth/tokens.js';
import {googleProvider} from './auth/google.js';
import {Settings} from './auth/settings.js';
import {oauthApp} from './auth/server.js';
import {assertRuntimeRole,Repositories} from './repositories.js';
import {PrivateStorage} from './files/storage.js';
import {assertVolumeCapacity} from './ops/volume.js';
import {localPreflight} from './files/preflight.js';
import {NativeDownloader} from './files/native.js';
import {Transfers} from './files/transfer.js';
import {CredentialCipher} from './modal/credentials.js';
import {ModalAccounts,assertModalRole} from './modal/accounts.js';
import {verifyModal} from './modal/verifier.js';
import {Lifecycle} from './jobs/lifecycle.js';
import {releaseSchema} from './jobs/contract.js';

async function main(){
  const cfg=configuration(process.env);
  if(process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH==='1')throw Error('Internal mode not allowed');
  const db=process.env.DATABASE_URL,authDb=process.env.AUTH_DATABASE_URL,modalDb=process.env.MODAL_DATABASE_URL;
  if(!db||!authDb||!modalDb||new Set([db,authDb,modalDb]).size!==3)throw Error('Separate runtime, auth and Modal database role URLs required');
  const cipher=new CredentialCipher(process.env.MODAL_CREDENTIAL_ENCRYPTION_KEY??'');
  const pool=new pg.Pool({connectionString:db,max:8,connectionTimeoutMillis:5000,statement_timeout:5000});
  const authPool=new pg.Pool({connectionString:authDb,max:8,connectionTimeoutMillis:5000,statement_timeout:5000});
  const modalPool=new pg.Pool({connectionString:modalDb,max:4,connectionTimeoutMillis:5000,statement_timeout:5000});
  try{
    await assertRuntimeRole(pool);await assertAuthRole(authPool);await assertModalRole(modalPool);
    const check=await pool.query("SELECT relrowsecurity,relforcerowsecurity,pg_has_role(current_user,relowner,'MEMBER') AS can_own FROM pg_class WHERE oid='lego.settings'::regclass");
    if(check.rowCount!==1||!check.rows[0].relrowsecurity||!check.rows[0].relforcerowsecurity||check.rows[0].can_own)throw Error('Settings isolation missing');
    const store=new AuthStore(authPool,true);
    // Validate signing material before changing the persistent access policy.
    const tokens=await Tokens.create(store,cfg.origin,cfg.resource,cfg.key);
    await pool.query('SELECT source_stored,validation_summary FROM lego.models LIMIT 0');
    await pool.query('SELECT stored FROM lego.artifacts LIMIT 0');
    const repo=new Repositories(pool);
    const storage=await PrivateStorage.create(process.env.LEGO_PRIVATE_STORAGE??'');
    await assertVolumeCapacity(storage.root,process.env.LEGO_STORAGE_CAP_BYTES);
    const inspect=localPreflight(process.env.LEGO_PYTHON??'/usr/bin/python3',process.env.LEGO_INSPECT_SCRIPT??'',process.env.LEGO_LDRAW_DIR??'');
    const hosts=new Set((process.env.LEGO_NATIVE_ALLOWED_HOSTS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
    // Restrict production egress to explicitly configured file hosts. Empty means no native fetch.
    const downloader=new NativeDownloader(undefined,undefined,30000,hosts.size?hosts:new Set(['disabled.invalid']));
    const files=new Transfers(pool,repo,storage,inspect,downloader,cfg.origin);
    const modal=new ModalAccounts(modalPool,cipher,verifyModal,cfg.origin+'/settings/modal');
    const release=process.env.LEGO_ENABLE_JOB_ADMISSION==='1'?releaseSchema.parse({image:process.env.LEGO_WORKER_IMAGE,rendererSourceSha256:process.env.LEGO_RENDERER_SOURCE_SHA256,ldrawSha256:process.env.LEGO_LDRAW_SHA256}):null;
    const lifecycle=new Lifecycle(pool,repo,storage,files,modal,release);
    const ready=async()=>{
      await Promise.all([pool.query('SELECT 1'),authPool.query('SELECT 1'),modalPool.query('SELECT 1'),assertVolumeCapacity(storage.root,process.env.LEGO_STORAGE_CAP_BYTES)]);
      if(!await store.policyCurrent())throw Error('Authorization policy changed');
    };
    await pool.query('SELECT deleted_at FROM lego.models LIMIT 0');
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
    let closing=false;const close=async()=>{if(closing)return;closing=true;clearInterval(retention);await maintenance;await app.close();await Promise.all([pool.end(),authPool.end(),modalPool.end()]);};
    process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
  }catch{await Promise.all([pool.end(),authPool.end(),modalPool.end()]);throw Error('OAuth startup failed');}
}
main().catch(()=>{console.error('OAuth startup failed');process.exitCode=1;});
