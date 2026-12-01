import pg from 'pg';
import {configuration} from './auth/config.js';
import {AuthStore,assertAuthRole} from './auth/store.js';
import {Tokens} from './auth/tokens.js';
import {googleProvider} from './auth/google.js';
import {Settings} from './auth/settings.js';
import {oauthApp} from './auth/server.js';
import {assertRuntimeRole,Repositories} from './repositories.js';

async function main(){
  const cfg=configuration(process.env);
  if(process.env.LEGO_ENABLE_INTERNAL_TEST_AUTH==='1')throw Error('Internal mode not allowed');
  const db=process.env.DATABASE_URL,authDb=process.env.AUTH_DATABASE_URL;
  if(!db||!authDb||db===authDb)throw Error('Separate runtime and auth database role URLs required');
  const pool=new pg.Pool({connectionString:db,max:8,connectionTimeoutMillis:5000,statement_timeout:5000});
  const authPool=new pg.Pool({connectionString:authDb,max:8,connectionTimeoutMillis:5000,statement_timeout:5000});
  try{
    await assertRuntimeRole(pool);await assertAuthRole(authPool);
    const check=await pool.query("SELECT relrowsecurity,relforcerowsecurity,pg_has_role(current_user,relowner,'MEMBER') AS can_own FROM pg_class WHERE oid='lego.settings'::regclass");
    if(check.rowCount!==1||!check.rows[0].relrowsecurity||!check.rows[0].relforcerowsecurity||check.rows[0].can_own)throw Error('Settings isolation missing');
    const store=new AuthStore(authPool),tokens=await Tokens.create(store,cfg.origin,cfg.resource,cfg.key);
    const app=oauthApp(cfg,store,tokens,googleProvider(cfg.google),new Settings(pool),new Repositories(pool));
    const host=process.env.HOST??'127.0.0.1',port=Number(process.env.PORT??3000);
    if(!['127.0.0.1','0.0.0.0'].includes(host)||!Number.isInteger(port)||port<1||port>65535)throw Error('Invalid listener');
    if(host==='0.0.0.0'&&process.env.LEGO_TLS_PROXY_READY!=='1')throw Error('Explicit TLS proxy configuration required');
    await app.listen({host,port});console.log('LEGO OAuth service listening');
    let closing=false;const close=async()=>{if(closing)return;closing=true;await app.close();await Promise.all([pool.end(),authPool.end()]);};
    process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
  }catch{await Promise.all([pool.end(),authPool.end()]);throw Error('OAuth startup failed');}
}
main().catch(()=>{console.error('OAuth startup failed');process.exitCode=1;});
