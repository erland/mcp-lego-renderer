import {setTimeout as sleep} from 'node:timers/promises';
import {sha256} from '../files/storage.js';
import {FileError} from '../files/errors.js';
import type {Transfers} from '../files/transfer.js';
import type {ModalAccounts} from '../modal/accounts.js';
import {ModalError} from '../modal/credentials.js';
import {DispatchFailure,abortCode,type ModalController,type SafeCode} from './controller.js';
import type {DispatchQueue} from './queue.js';
import {plan} from './contract.js';

export class Dispatcher{
  constructor(private readonly queue:DispatchQueue,private readonly accounts:ModalAccounts,private readonly files:Transfers,private readonly controller:ModalController,private readonly budgetMs=420000,private readonly pollMs=2000){}
  async once(stop?:AbortSignal){
    if(stop?.aborted)return {state:'idle'};
    await this.queue.quarantine();
    const j=await this.queue.claim();
    if(!j)return {state:'idle'};
    const abort=new AbortController();
    const halt=()=>abort.abort('CANCELLED');
    stop?.addEventListener('abort',halt,{once:true});
    if(stop?.aborted)halt();
    const timer=setTimeout(()=>abort.abort('TIMEOUT'),this.budgetMs);
    let accountRevision:string|undefined,checking=false;
    const check=async()=>{
      if(checking||abort.signal.aborted)return;
      checking=true;
      try{
        if(!await this.queue.beat(j)){abort.abort('CANCELLED');return;}
        if(accountRevision&&!await this.accounts.isVerifiedRevision(j.owner_id,accountRevision))abort.abort('ACCOUNT_CHANGED');
      }catch{abort.abort('DB_UNAVAILABLE');}
      finally{checking=false;}
    };
    const heartbeat=setInterval(()=>void check(),this.pollMs);
    try{
      const p=plan(j.kind,j.options);
      const model=await this.files.modelBytes(j.owner_id,j.model_id);
      if(sha256(model.data)!==j.source_sha256)throw new DispatchFailure('INTEGRITY_FAILED');
      const account=await this.accounts.verifiedSnapshot(j.owner_id);
      if(j.account_revision&&j.account_revision!==account.revision)throw new DispatchFailure('ACCOUNT_CHANGED');
      accountRevision=account.revision;
      const phase=async(p:string,id?:string)=>{
        if(!await this.queue.beat(j,p,id))abort.abort('CANCELLED');
        if(!await this.accounts.isVerifiedRevision(j.owner_id,account.revision))abort.abort('ACCOUNT_CHANGED');
        if(abort.signal.aborted)throw new DispatchFailure(abortCode(abort.signal));
      };
      await phase('preflight');
      const output=await this.controller.execute(j,model.data,account.credentials,abort.signal,phase);
      await phase('cleanup');
      // Atomically publish verified metadata and complete the still-current, uncancelled claim.
      await this.files.publishWorkerResult(j.owner_id,j.id,output.manifest,output.files,j.claim_id);
      return {state:'completed',jobId:j.id};
    }catch(e){
      let code:SafeCode=e instanceof DispatchFailure?e.code:e instanceof FileError&&['CANCELLED','NEEDS_RECOVERY','INTEGRITY_FAILED','RESOURCE_LIMIT'].includes(e.code)?e.code as SafeCode:e instanceof ModalError?'MODAL_NOT_CONNECTED':abort.signal.aborted?abortCode(abort.signal):'RENDER_FAILED';
      // A publication race or lost claim must never requeue; a cancelled known-stopped
      // run may be terminal only when cleanup has already succeeded.
      if(e instanceof Error&&e.message==='INTEGRITY_FAILED'&&code==='RENDER_FAILED')code='INTEGRITY_FAILED';
      const state=code==='NEEDS_RECOVERY'?'needs_recovery':code==='CANCELLED'?'cancelled':'failed';
      try{return {state:await this.queue.finish(j,state,code),jobId:j.id};}
      catch{return {state:'needs_recovery',jobId:j.id};}
    }finally{
      clearTimeout(timer);clearInterval(heartbeat);stop?.removeEventListener('abort',halt);
    }
  }
  async run(stop:AbortSignal){
    while(!stop.aborted){
      const r=await this.once(stop);
      if(r.state==='idle')await sleep(2000,undefined,{signal:stop}).catch(()=>{});
    }
  }
}
