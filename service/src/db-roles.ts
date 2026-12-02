import pg from 'pg';
import {isIP} from 'node:net';
import type {Pool,PoolClient} from 'pg';

export type RoleBinding={migration:string;runtime:string;auth:string;modal:string[];dispatch:string};
type Queryable=Pool|PoolClient;

const splitKeys=['DB_HOST','DB_PORT','DB_NAME','DB_USER','DB_PASSWORD','DB_SSLMODE','DB_MIGRATION_USER','DB_MIGRATION_PASSWORD','DB_DISPATCH_USER','DB_DISPATCH_PASSWORD'] as const;
const urlKeys=['DATABASE_URL','MIGRATION_DATABASE_URL','DISPATCH_DATABASE_URL'] as const;
const present=(value:string|undefined)=>value!==undefined&&value!=='';
export function hasSplitDatabaseConfig(env:NodeJS.ProcessEnv){
  return splitKeys.some(key=>present(env[key]));
}
function rejectMixed(env:NodeJS.ProcessEnv){
  if(hasSplitDatabaseConfig(env)&&urlKeys.some(key=>present(env[key])))throw Error('Use either database URLs or DB_* variables, not both');
}
// Encode exactly once. Never interpolate passwords into shell commands or log URLs.
// Do not use the URL password setter: a literal percent sequence must stay literal.
function encodePart(value:string){
  return encodeURIComponent(value).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
}
function splitUrls(env:NodeJS.ProcessEnv){
  const {DB_HOST:host,DB_NAME:name,DB_USER:user,DB_PASSWORD:password}=env;
  if(!host||!name||!user||!password)throw Error('DB_HOST, DB_NAME, DB_USER and DB_PASSWORD required');
  if([host,name,user,password,...splitKeys.map(k=>env[k]??'')].some(s=>s.includes('\0')))throw Error('Invalid database configuration');
  // Literal DNS names (including Docker aliases) or IPv4/IPv6, not a URI.
  const unbracketed=host.startsWith('[')&&host.endsWith(']')?host.slice(1,-1):host;
  const ipv6=isIP(unbracketed)===6;
  if(!ipv6&&!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(host))throw Error('Invalid DB_HOST');
  const port=env.DB_PORT||'5432';
  if(!/^[0-9]{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw Error('Invalid DB_PORT');
  const sslmode=env.DB_SSLMODE||'disable';
  if(!['disable','verify-full'].includes(sslmode))throw Error('DB_SSLMODE must be disable or verify-full');
  const make=(u:string,p:string)=>'postgresql://'+encodePart(u)+':'+encodePart(p)+'@'+(ipv6?'['+unbracketed+']':host)+':'+Number(port)+'/'+encodePart(name)+'?sslmode='+sslmode;
  function role(overrideUser:string|undefined,overridePassword:string|undefined){
    const u=overrideUser||user!;
    if(u!==user&&!present(overridePassword))throw Error('A different database user requires its own password');
    return make(u,overridePassword||password!);
  }
  return {runtime:make(user,password),migration:role(env.DB_MIGRATION_USER,env.DB_MIGRATION_PASSWORD),dispatch:role(env.DB_DISPATCH_USER,env.DB_DISPATCH_PASSWORD)};
}
export function databaseUrls(env:NodeJS.ProcessEnv){
  rejectMixed(env);
  if(hasSplitDatabaseConfig(env))return splitUrls(env);
  const runtime=env.DATABASE_URL;
  if(!runtime)throw Error('DATABASE_URL or DB_* configuration required');
  return {runtime,migration:env.MIGRATION_DATABASE_URL||runtime,dispatch:env.DISPATCH_DATABASE_URL||runtime};
}
// The worker receives only its effective credentials in Compose. Keep the
// existing direct DISPATCH_DATABASE_URL contract for recovery and CLI callers.
export function dispatchDatabaseUrl(env:NodeJS.ProcessEnv){
  rejectMixed(env);
  if(!hasSplitDatabaseConfig(env)&&!env.DATABASE_URL&&env.DISPATCH_DATABASE_URL&&!env.MIGRATION_DATABASE_URL)return env.DISPATCH_DATABASE_URL;
  return databaseUrls(env).dispatch;
}
// All deployment URLs refer to one database endpoint, never separate servers.
function endpoint(url:string){
  let u:URL;
  try{u=new URL(url);}catch{throw Error('Invalid database URL');}
  if(!['postgres:','postgresql:'].includes(u.protocol)||!u.hostname||!u.username||!u.pathname.slice(1)||u.hash)throw Error('Invalid database URL');
  for(const key of u.searchParams.keys()){
    if(!['sslmode','sslrootcert','sslcert','sslkey','application_name','connect_timeout'].includes(key))throw Error('Unsupported database URL option');
  }
  return JSON.stringify([u.hostname.toLowerCase(),u.port||'5432',decodeURIComponent(u.pathname.slice(1))]);
}
export function assertSameEndpoint(urls:string[]){
  if(new Set(urls.map(endpoint)).size!==1)throw Error('All database URLs must use the same host, port and database');
}
export async function identity(db:Queryable,allowTestAdmin=false):Promise<string>{
  const r=(await db.query("SELECT current_user::text AS role, session_user::text AS login, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication FROM pg_roles WHERE rolname=current_user")).rows[0];
  if(!r||r.role!==r.login||(!allowTestAdmin&&(r.rolsuper||r.rolbypassrls||r.rolcreaterole||r.rolcreatedb||r.rolreplication)))throw Error('Restricted database login required');
  if(!allowTestAdmin){
    const q=await db.query("SELECT 1 FROM pg_roles WHERE rolname<>current_user AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication OR rolname IN ('pg_read_all_data','pg_write_all_data','pg_read_server_files','pg_write_server_files','pg_execute_server_program')) AND pg_has_role(current_user,oid,'MEMBER')");
    if(q.rowCount)throw Error('Privileged role membership forbidden');
  }
  return r.role;
}
async function identifyUrl(url:string){
  const p=new pg.Pool({connectionString:url,max:1,connectionTimeoutMillis:5000,statement_timeout:5000});
  try{return await identity(p);}finally{await p.end();}
}
export async function resolveBinding(urls:ReturnType<typeof databaseUrls>):Promise<RoleBinding>{
  assertSameEndpoint([urls.migration,urls.runtime,urls.dispatch]);
  // Resolve serially so a rejected login never leaves another probe running
  // after resolveBinding returns. Reuse an identical URL within this startup.
  const migration=await identifyUrl(urls.migration);
  const runtime=urls.runtime===urls.migration?migration:await identifyUrl(urls.runtime);
  const dispatch=urls.dispatch===urls.migration?migration:urls.dispatch===urls.runtime?runtime:await identifyUrl(urls.dispatch);
  return {migration,runtime,auth:runtime,modal:[...new Set([runtime,dispatch])].sort(),dispatch};
}
// The existing regression suite retains its historical five-role fixture.
// No production fallback to these fixture URLs or role names.
export async function fixtureBinding(admin:Queryable):Promise<RoleBinding>{
  if(process.env.NODE_ENV!=='test')throw Error('Explicit role binding required');
  const env=process.env;
  const urls=[env.TEST_DATABASE_URL,env.TEST_AUTH_DATABASE_URL,env.TEST_MODAL_DATABASE_URL,env.TEST_DISPATCH_DATABASE_URL];
  if(urls.some(x=>!x))throw Error('Test role URLs required');
  const [runtime,auth,modal,dispatch]=await Promise.all(urls.map(x=>identifyUrl(x!)));
  return {migration:await identity(admin,true),runtime,auth,modal:[modal],dispatch};
}
export function roles(b:RoleBinding){return [...new Set([b.migration,b.runtime,b.auth,...b.modal,b.dispatch])];}
export function quoteRole(name:string){
  if(!name||name.includes('\0')||Buffer.byteLength(name)>63||name.toLowerCase()==='public')throw Error('Invalid role identifier');
  return '"'+name.replace(/"/g,'""')+'"';
}
export async function validateBinding(db:Queryable,b:RoleBinding,fixture=false){
  if(await identity(db,fixture)!==b.migration)throw Error('Migration identity mismatch');
  const names=roles(b);
  names.forEach(quoteRole);
  const r=await db.query("SELECT rolname,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication FROM pg_roles WHERE rolname=ANY($1::text[])",[names]);
  if(r.rowCount!==names.length||r.rows.some(x=>!(fixture&&x.rolname===b.migration)&&(x.rolsuper||x.rolbypassrls||x.rolcreaterole||x.rolcreatedb||x.rolreplication)))throw Error('Invalid database roles');
  for(const a of names)for(const z of names)if(a!==z&&!(fixture&&a===b.migration)&&(await db.query("SELECT pg_has_role($1::name,$2::name,'MEMBER') AS member",[a,z])).rows[0].member)throw Error('Configured distinct roles must not inherit or assume one another');
}
export async function boundRole(pool:Pool,kind:'runtime'|'auth'|'modal'|'dispatch'){
  const role=await identity(pool);
  const row=(await pool.query("SELECT binding FROM lego_config.role_binding WHERE singleton=true")).rows[0];
  if(!row)throw Error('Database role binding missing');
  const b=row.binding as RoleBinding;
  if(!(kind==='modal'?b.modal.includes(role):b[kind]===role))throw Error('Unexpected database role');
  for(const other of roles(b))if(other!==role&&(await pool.query("SELECT pg_has_role(current_user,$1::name,'MEMBER') AS member",[other])).rows[0].member)throw Error('Distinct role membership forbidden');
  return {role,b,sharedOwner:role===b.migration};
}
export async function assertRls(pool:Pool,tables:string[],sharedOwner:boolean){
  const q=await pool.query("SELECT relrowsecurity,relforcerowsecurity,pg_has_role(current_user,relowner,'MEMBER') AS can_own FROM pg_class WHERE oid=ANY($1::regclass[])",[tables]);
  if(q.rowCount!==tables.length||q.rows.some(x=>!x.relrowsecurity||!x.relforcerowsecurity||(!sharedOwner&&x.can_own)))throw Error('Row isolation missing');
}
