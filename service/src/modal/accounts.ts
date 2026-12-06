import {boundRole,assertRls} from '../db-roles.js';
import {randomUUID} from 'node:crypto';
import type {Pool} from 'pg';
import {owned} from '../repositories.js';
import {CredentialCipher,ModalError,parseCredentials,type ModalCredentials,type Sealed} from './credentials.js';

export type Verify=(credentials:ModalCredentials)=>Promise<void>;
type AppAccess=(credentials:ModalCredentials,createIfMissing:boolean)=>Promise<void>;
type Row=Sealed&{revision:string;status:'verified'|'verification_failed'|'disconnected';verified_at:Date|null;updated_at:Date};
export async function assertModalRole(pool:Pool){
  const {role,b,sharedOwner}=await boundRole(pool,'modal');
  const p=(await pool.query("SELECT has_schema_privilege(current_user,'lego','USAGE') AS metadata_access,has_schema_privilege(current_user,'lego_auth','USAGE') AS auth_access")).rows[0];
  if(!sharedOwner&&((role!==b.runtime&&role!==b.dispatch&&p.metadata_access)||(role!==b.auth&&p.auth_access)))throw Error('Unexpected Modal permissions');
  await assertRls(pool,['lego_modal.accounts'],sharedOwner);
}
export class ModalAccounts{
  private active=0;
  private readonly busy=new Set<string>();
  constructor(private readonly pool:Pool,private readonly cipher:CredentialCipher,private readonly verify:Verify,readonly settingsUrl:string,private readonly verifyApp?:AppAccess){}
  private async row(owner:string):Promise<Row|null>{
    return owned(this.pool,owner,async c=>(await c.query<Row>('SELECT revision,status,key_version,iv,ciphertext,auth_tag,token_fingerprint,verified_at,updated_at FROM lego_modal.accounts WHERE owner_id=$1',[owner])).rows[0]??null);
  }
  async status(owner:string){
    // Explicit projection; never decrypt or return encrypted material here.
    const r=await owned(this.pool,owner,async c=>(await c.query<Pick<Row,'status'|'verified_at'|'updated_at'>>('SELECT status,verified_at,updated_at FROM lego_modal.accounts WHERE owner_id=$1',[owner])).rows[0]);
    return {connected:!!r&&r.status!=='disconnected',verified:r?.status==='verified',status:r?.status??'disconnected',verifiedAt:r?.verified_at?.toISOString()??null,updatedAt:r?.updated_at?.toISOString()??null,settingsUrl:this.settingsUrl};
  }
  private async checked(owner:string,token:ModalCredentials,verify:Verify=this.verify,error:'MODAL_VERIFICATION_FAILED'|'MODAL_APP_UNAVAILABLE'='MODAL_VERIFICATION_FAILED'){
    if(this.active>=4||this.busy.has(owner))throw new ModalError('RESOURCE_LIMIT');
    this.active++;this.busy.add(owner);
    try{await verify(token);}
    catch{throw new ModalError(error);}
    finally{this.active--;this.busy.delete(owner);}
  }
  async connect(owner:string,input:unknown){
    const token=parseCredentials(input);
    const before=await this.row(owner);
    await this.checked(owner,token);
    const s=this.cipher.seal(owner,token);
    try{
      await owned(this.pool,owner,async c=>{
        // Compare-and-swap prevents a verification in flight from undoing a disconnect/replacement.
        const vals=[owner,randomUUID(),s.key_version,s.iv,s.ciphertext,s.auth_tag,s.token_fingerprint];
        const q=before
          ?await c.query("UPDATE lego_modal.accounts SET revision=$2,status='verified',key_version=$3,iv=$4,ciphertext=$5,auth_tag=$6,token_fingerprint=$7,verified_at=now(),updated_at=now() WHERE owner_id=$1 AND revision=$8",[...vals,before.revision])
          :await c.query("INSERT INTO lego_modal.accounts(owner_id,revision,status,key_version,iv,ciphertext,auth_tag,token_fingerprint,verified_at) VALUES($1,$2,'verified',$3,$4,$5,$6,$7,now()) ON CONFLICT(owner_id) DO NOTHING",vals);
        if(q.rowCount!==1)throw new ModalError('MODAL_ACCOUNT_CONFLICT');
      });
    }catch(e){if(typeof e==='object'&&e!==null&&'code' in e&&e.code==='23505')throw new ModalError('MODAL_ACCOUNT_CONFLICT');throw e;}
  }
  async retest(owner:string){
    const r=await this.row(owner);
    if(!r||r.status==='disconnected')throw new ModalError('MODAL_NOT_CONNECTED');
    let success=false;
    try{await this.checked(owner,this.cipher.open(owner,r));success=true;}
    catch(e){if(e instanceof ModalError&&e.code==='RESOURCE_LIMIT')throw e;}
    await owned(this.pool,owner,async c=>{
      const q=await c.query("UPDATE lego_modal.accounts SET revision=$3,status=$4,verified_at=CASE WHEN $4='verified' THEN now() ELSE verified_at END,updated_at=now() WHERE owner_id=$1 AND revision=$2",[owner,r.revision,randomUUID(),success?'verified':'verification_failed']);
      if(q.rowCount!==1)throw new ModalError('MODAL_ACCOUNT_CONFLICT');
    });
    if(!success)throw new ModalError('MODAL_VERIFICATION_FAILED');
  }
  async disconnect(owner:string){
    // Tombstone retains revision even if a first connect is still verifying.
    await owned(this.pool,owner,c=>c.query("INSERT INTO lego_modal.accounts(owner_id,revision,status) VALUES($1,$2,'disconnected') ON CONFLICT(owner_id) DO UPDATE SET revision=EXCLUDED.revision,status='disconnected',key_version=NULL,iv=NULL,ciphertext=NULL,auth_tag=NULL,token_fingerprint=NULL,verified_at=NULL,updated_at=now()",[owner,randomUUID()]));
  }
  // Internal only. DEV-009 must pass the owner from a claimed job, never user arguments.
  async isVerifiedRevision(owner:string,revision:string){
    return owned(this.pool,owner,async c=>(await c.query("SELECT revision FROM lego_modal.accounts WHERE owner_id=$1 AND revision=$2 AND status='verified'",[owner,revision])).rowCount===1);
  }
  async verifiedRevision(owner:string):Promise<string|null>{
    return owned(this.pool,owner,async c=>(await c.query("SELECT revision FROM lego_modal.accounts WHERE owner_id=$1 AND status='verified'",[owner])).rows[0]?.revision??null);
  }
  // Share the credential-verification concurrency guard. Ensure may create
  // only the configured app, not compute; lookup remains read-only.
  private async appRevision(owner:string,createIfMissing:boolean){
    const verifyApp=this.verifyApp;
    if(!verifyApp)throw new ModalError('MODAL_APP_CHECK_UNAVAILABLE');
    const snapshot=await this.verifiedSnapshot(owner);
    await this.checked(owner,snapshot.credentials,credentials=>verifyApp(credentials,createIfMissing),'MODAL_APP_UNAVAILABLE');
    if(!await this.isVerifiedRevision(owner,snapshot.revision))throw new ModalError('MODAL_NOT_CONNECTED');
    return snapshot.revision;
  }
  async checkAppRevision(owner:string){return this.appRevision(owner,false);}
  async ensureAppRevision(owner:string){return this.appRevision(owner,true);}
  async ensureApp(owner:string){
    await this.ensureAppRevision(owner);
    return {appAccessible:true,computeStarted:false,checkedAt:new Date().toISOString()};
  }
  async checkApp(owner:string){
    await this.checkAppRevision(owner);
    return {appAccessible:true,computeStarted:false,checkedAt:new Date().toISOString()};
  }
  async verifiedSnapshot(owner:string){
    const r=await this.row(owner);
    if(!r||r.status!=='verified')throw new ModalError('MODAL_NOT_CONNECTED');
    return {revision:r.revision,credentials:this.cipher.open(owner,r)};
  }
  async requireVerified(owner:string):Promise<ModalCredentials>{
    const r=await this.row(owner);
    if(!r||r.status!=='verified')throw new ModalError('MODAL_NOT_CONNECTED');
    return this.cipher.open(owner,r);
  }
}
