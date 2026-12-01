import {createHash,randomBytes,randomUUID} from 'node:crypto';
import type {Pool,PoolClient} from 'pg';
export const opaque=()=>randomBytes(32).toString('base64url');
export const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export const challenge=(s:string)=>createHash('sha256').update(s).digest('base64url');
export const opaquePattern=/^[A-Za-z0-9_-]{43}$/;
export type Authorization={client_id:string;redirect_uri:string;challenge:string;scope:string;resource:string;state:string};
type Grant={id:string;owner_id:string;client_id:string;scope:string;resource:string;expires_at:Date};
export async function assertAuthRole(pool:Pool) {
  const r=(await pool.query("SELECT current_user AS role,rolsuper,rolbypassrls,rolcreaterole,rolcreatedb FROM pg_roles WHERE rolname=current_user")).rows[0];
  if(!r||r.role!=='lego_auth_runtime'||r.rolsuper||r.rolbypassrls||r.rolcreaterole||r.rolcreatedb)throw Error('Restricted auth role required');
  const q=(await pool.query("SELECT count(*)::int AS n,count(*) FILTER (WHERE pg_has_role(current_user,c.relowner,'MEMBER'))::int AS owned FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='lego_auth' AND c.relkind='r'")).rows[0];
  if(q.n!==9||q.owned!==0)throw Error('Auth schema missing or auth role owns tables');
  const p=(await pool.query("SELECT has_schema_privilege(current_user,'lego','USAGE') AS metadata_access")).rows[0];
  if(p.metadata_access)throw Error('Auth role must not access metadata schema');
}
export class AuthStore {
  private epoch:string|null=null;
  constructor(private readonly pool:Pool,private readonly enforcePolicy=process.env.NODE_ENV!=='test'){
    if(!enforcePolicy&&process.env.NODE_ENV!=='test')throw Error('Policy enforcement required');
  }
  // Single API deployment: stop all old replicas before changing configuration.
  // An epoch (rather than only a hash) prevents resurrection on A -> B -> A.
  async initializePolicy(emails:ReadonlySet<string>,redirects:ReadonlySet<string>){
    if(!emails.size||!redirects.size)throw Error('Empty authorization policy');
    const digest=hash(JSON.stringify({version:1,emails:[...emails].sort(),redirects:[...redirects].sort()}));
    const epoch=await this.tx(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(17439001,12001)');
      const old=(await c.query('SELECT digest,epoch FROM lego_auth.policy WHERE singleton=true')).rows[0];
      if(old?.digest===digest)return old.epoch as string;
      const next=randomUUID();
      await c.query('DELETE FROM lego_auth.sessions');
      await c.query('DELETE FROM lego_auth.codes');
      await c.query('DELETE FROM lego_auth.flows');
      await c.query('UPDATE lego_auth.grants SET revoked_at=now() WHERE revoked_at IS NULL');
      await c.query('INSERT INTO lego_auth.policy(singleton,digest,epoch) VALUES(true,$1,$2) ON CONFLICT(singleton) DO UPDATE SET digest=EXCLUDED.digest,epoch=EXCLUDED.epoch',[digest,next]);
      return next;
    },true);
    this.epoch=epoch;
  }
  private async guard(c:PoolClient){
    if(!this.enforcePolicy)return;
    await c.query('SELECT pg_advisory_xact_lock_shared(17439001,12001)');
    if(!this.epoch||(await c.query('SELECT 1 FROM lego_auth.policy WHERE singleton=true AND epoch=$1',[this.epoch])).rowCount!==1)throw Error('Authorization policy changed');
  }
  async policyCurrent(){
    if(!this.enforcePolicy)return true;
    return !!this.epoch&&(await this.pool.query('SELECT 1 FROM lego_auth.policy WHERE singleton=true AND epoch=$1',[this.epoch])).rowCount===1;
  }
  private async tx<T>(fn:(c:PoolClient)=>Promise<T>,initialize=false):Promise<T>{
    const c=await this.pool.connect();let destroy=false;
    try{await c.query('BEGIN');await c.query("SET LOCAL statement_timeout='5s'");if(!initialize)await this.guard(c);const r=await fn(c);await c.query('COMMIT');return r;}
    catch(e){try{await c.query('ROLLBACK');}catch{destroy=true;}throw e;}
    finally{c.release(destroy);}
  }
  async register(uris:string[]){
    return this.tx(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(17439001,6001)');
      // Bound anonymous registration; no unbounded client creation.
      const count=(await c.query('SELECT count(*)::int AS n FROM lego_auth.clients')).rows[0].n;
      if(count>=256)return null;
      const id='lego_'+opaque();
      await c.query('INSERT INTO lego_auth.clients(id,redirect_uris) VALUES($1,$2)',[id,uris]);return id;
    });
  }
  async client(id:string){return (await this.pool.query('SELECT id,redirect_uris FROM lego_auth.clients WHERE id=$1',[id])).rows[0]??null;}
  async startFlow(req:Authorization|null){
    const state=opaque(),browser=opaque(),nonce=opaque(),verifier=opaque();
    await this.tx(async c=>{
      await c.query('SELECT pg_advisory_xact_lock(17439001,6002)');
      await c.query('DELETE FROM lego_auth.flows WHERE expires_at<=now()');
      const count=(await c.query('SELECT count(*)::int AS n FROM lego_auth.flows')).rows[0].n;
      if(count>=256)throw Error('Flow limit');
      await c.query("INSERT INTO lego_auth.flows VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",[hash(state),hash(browser),nonce,verifier,req]);
    });
    return {state,browser,nonce,verifier};
  }
  async consumeFlow(state:string,browser:string){
    return this.tx(async c=>(await c.query('DELETE FROM lego_auth.flows WHERE state_hash=$1 AND browser_hash=$2 AND expires_at>now() RETURNING nonce,upstream_verifier,request',[hash(state),hash(browser)])).rows[0]??null);
  }
  async login(issuer:string,subject:string,req:Authorization|null){
    const session=opaque(),consent=opaque();
    const owner=await this.tx(async c=>{
      // Serialize identity creation without using email as owner identity.
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,6003))',[issuer+'\n'+subject]);
      let r=(await c.query('SELECT owner_id FROM lego_auth.identities WHERE issuer=$1 AND subject=$2',[issuer,subject])).rows[0];
      if(!r)r=(await c.query('INSERT INTO lego_auth.identities VALUES($1,$2,$3) RETURNING owner_id',[randomUUID(),issuer,subject])).rows[0];
      await c.query('DELETE FROM lego_auth.sessions WHERE expires_at<=now()');
      await c.query('DELETE FROM lego_auth.consents WHERE expires_at<=now()');
      await c.query("INSERT INTO lego_auth.sessions VALUES($1,$2,now()+interval '8 hours')",[hash(session),r.owner_id]);
      if(req)await c.query("INSERT INTO lego_auth.consents VALUES($1,$2,$3,$4,now()+interval '10 minutes')",[hash(consent),hash(session),r.owner_id,req]);
      return r.owner_id as string;
    });
    return {owner,session,consent:req?consent:null};
  }
  async session(token:string){return (await this.pool.query('SELECT owner_id FROM lego_auth.sessions WHERE token_hash=$1 AND expires_at>now() AND (NOT $2::boolean OR EXISTS (SELECT 1 FROM lego_auth.policy WHERE singleton=true AND epoch=$3))',[hash(token),this.enforcePolicy,this.epoch])).rows[0]?.owner_id as string|undefined;}
  async logout(token:string){await this.pool.query('DELETE FROM lego_auth.sessions WHERE token_hash=$1',[hash(token)]);}
  async consent(token:string,session:string,owner:string,approve:boolean){
    return this.tx(async c=>{
      const row=(await c.query("DELETE FROM lego_auth.consents WHERE token_hash=$1 AND session_hash=$2 AND owner_id=$3 AND expires_at>now() RETURNING request",[hash(token),hash(session),owner])).rows[0];
      if(!row)return null;
      const req=row.request as Authorization;
      if(!approve)return {req,code:null};
      const code=opaque();
      await c.query('DELETE FROM lego_auth.codes WHERE expires_at<=now()');
      await c.query("INSERT INTO lego_auth.codes VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '2 minutes')",[hash(code),owner,req.client_id,req.redirect_uri,req.challenge,req.scope,req.resource]);
      return {req,code};
    });
  }
  async exchange(code:string,client:string,redirect:string,pkce:string,resource:string){
    return this.tx(async c=>{
      const row=(await c.query('DELETE FROM lego_auth.codes WHERE token_hash=$1 AND client_id=$2 AND redirect_uri=$3 AND challenge=$4 AND resource=$5 AND expires_at>now() RETURNING owner_id,client_id,scope,resource',[hash(code),client,redirect,pkce,resource])).rows[0];
      if(!row)return null;
      await c.query('DELETE FROM lego_auth.grants WHERE expires_at<=now()');
      const grant=(await c.query<Grant>("INSERT INTO lego_auth.grants(id,owner_id,client_id,scope,resource,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '30 days') RETURNING id,owner_id,client_id,scope,resource,expires_at",[randomUUID(),row.owner_id,row.client_id,row.scope,row.resource])).rows[0];
      return this.newRefresh(c,grant);
    });
  }
  private async newRefresh(c:PoolClient,grant:Grant){
    const refresh=opaque();
    await c.query('INSERT INTO lego_auth.refresh(token_hash,grant_id) VALUES($1,$2)',[hash(refresh),grant.id]);
    return {grant,refresh};
  }
  async rotate(token:string,client:string,resource:string,scope?:string){
    return this.tx(async c=>{
      // First lock the family; re-read used_at after acquiring lock. Replays revoke the full grant.
      const ref=(await c.query('SELECT grant_id FROM lego_auth.refresh WHERE token_hash=$1',[hash(token)])).rows[0];
      if(!ref)return null;
      const grant=(await c.query<Grant&{revoked_at:Date|null}>('SELECT * FROM lego_auth.grants WHERE id=$1 AND client_id=$2 AND resource=$3 AND expires_at>now() FOR UPDATE',[ref.grant_id,client,resource])).rows[0];
      if(!grant||grant.revoked_at)return null;
      const r=(await c.query('SELECT used_at FROM lego_auth.refresh WHERE token_hash=$1 AND grant_id=$2',[hash(token),grant.id])).rows[0];
      if(!r)return null;
      if(r.used_at){await c.query('UPDATE lego_auth.grants SET revoked_at=now() WHERE id=$1',[grant.id]);return null;}
      // Deliberately no scope changes on refresh.
      if(scope!==undefined&&scope!==grant.scope)return null;
      await c.query('UPDATE lego_auth.refresh SET used_at=now() WHERE token_hash=$1',[hash(token)]);
      return this.newRefresh(c,grant);
    });
  }
  async activeGrant(id:string,owner:string,client:string,scope:string,resource:string){
    return (await this.pool.query('SELECT id FROM lego_auth.grants WHERE id=$1 AND owner_id=$2 AND client_id=$3 AND scope=$4 AND resource=$5 AND revoked_at IS NULL AND expires_at>now() AND (NOT $6::boolean OR EXISTS (SELECT 1 FROM lego_auth.policy WHERE singleton=true AND epoch=$7))',[id,owner,client,scope,resource,this.enforcePolicy,this.epoch])).rowCount===1;
  }
  async revoke(token:string,client:string){
    await this.pool.query('UPDATE lego_auth.grants SET revoked_at=now() WHERE client_id=$1 AND revoked_at IS NULL AND id IN (SELECT grant_id FROM lego_auth.refresh WHERE token_hash=$2)',[client,hash(token)]);
  }
}
