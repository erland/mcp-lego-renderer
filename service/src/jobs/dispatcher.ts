import {setTimeout as sleep} from 'node:timers/promises';
import {transientDatabaseCode} from '../db-pool.js';
import {sha256} from '../files/storage.js';
import {FileError} from '../files/errors.js';
import type {Transfers} from '../files/transfer.js';
import type {ModalAccounts} from '../modal/accounts.js';
import {ModalError} from '../modal/credentials.js';
import {DispatchFailure,abortCode,type ModalController,type SafeCode} from './controller.js';
import type {DispatchQueue} from './queue.js';
import {plan} from './contract.js';
import {jobDiagnostic,jobEvent,type Stage} from './diagnostics.js';

export class Dispatcher{
  constructor(private readonly queue:DispatchQueue,private readonly accounts:ModalAccounts,private readonly files:Transfers,private readonly controller:ModalController,private readonly budgetMs=420000,private readonly pollMs=2000){}
  async once(stop?:AbortSignal){
    if(stop?.aborted)return {state:'idle'};
    await this.queue.quarantine();
    if(stop?.aborted)return {state:'idle'};
    const j=await this.queue.claim();
    if(!j)return {state:'idle'};
    const started=performance.now();jobEvent(j.id,'lego_job_claimed',started);
    let stage:Stage='preflight',stageStart=performance.now(),fallback:SafeCode='INVALID_MODEL';
    jobDiagnostic(j.id,stage,'started',stageStart);
    const next=(s:Stage,code:SafeCode)=>{jobDiagnostic(j.id,stage,'success',stageStart);stage=s;fallback=code;stageStart=performance.now();jobDiagnostic(j.id,stage,'started',stageStart);};
    const abort=new AbortController();
    const halt=()=>abort.abort('CANCELLED');
    stop?.addEventListener('abort',halt,{once:true});
    if(stop?.aborted)halt();
    const timer=setTimeout(()=>abort.abort('TIMEOUT'),this.budgetMs);
    let accountRevision:string|undefined,checking=false,controllerOwnsStage=false;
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
      next('model_read','MODEL_READ_FAILED');
      const model=await this.files.modelBytes(j.owner_id,j.version_id);
      if(sha256(model.data)!==j.source_sha256)throw new DispatchFailure('INTEGRITY_FAILED');
      next('modal_account','MODAL_NOT_CONNECTED');
      const account=await this.accounts.verifiedSnapshot(j.owner_id);
      if(j.account_revision&&j.account_revision!==account.revision)throw new DispatchFailure('ACCOUNT_CHANGED');
      accountRevision=account.revision;
      const phase=async(p:string,id?:string)=>{
        if(!await this.queue.beat(j,p,id))abort.abort('CANCELLED');
        if(!await this.accounts.isVerifiedRevision(j.owner_id,account.revision))abort.abort('ACCOUNT_CHANGED');
        if(abort.signal.aborted)throw new DispatchFailure(abortCode(abort.signal));
      };
      await phase('preflight');
      jobDiagnostic(j.id,stage,'success',stageStart);
      controllerOwnsStage=true;
      const output=await this.controller.execute(j,model.data,account.credentials,abort.signal,phase);
      controllerOwnsStage=false;
      stage='artifact_publication';fallback='ARTIFACT_PUBLICATION_FAILED';stageStart=performance.now();jobDiagnostic(j.id,stage,'started',stageStart);
      await phase('cleanup');
      // Atomically publish verified metadata and complete the still-current, uncancelled claim.
      await this.files.publishWorkerResult(j.owner_id,j.id,output.manifest,output.files,j.claim_id);
      jobDiagnostic(j.id,stage,'success',stageStart);jobEvent(j.id,'lego_job_finished',started,'completed');
      return {state:'completed',jobId:j.id};
    }catch(e){
      let code:SafeCode=e instanceof DispatchFailure?e.code:e instanceof FileError&&['CANCELLED','NEEDS_RECOVERY','INTEGRITY_FAILED','RESOURCE_LIMIT'].includes(e.code)?e.code as SafeCode:e instanceof ModalError?(e.code==='MODAL_INTEGRITY_FAILED'?'INTEGRITY_FAILED':'MODAL_NOT_CONNECTED'):abort.signal.aborted?abortCode(abort.signal):fallback;
      // A publication race or lost claim must never requeue; a cancelled known-stopped
      // run may be terminal only when cleanup has already succeeded.
      if(e instanceof Error&&e.message==='INTEGRITY_FAILED')code='INTEGRITY_FAILED';
      // Controller failures already have a precise stage event. Do not mislabel them as account failures.
      if(!controllerOwnsStage)jobDiagnostic(j.id,stage,'failure',stageStart,code);
      const state=code==='NEEDS_RECOVERY'?'needs_recovery':code==='CANCELLED'?'cancelled':'failed';
      const finishStart=performance.now();jobDiagnostic(j.id,'job_finish','started',finishStart);
      try{const actual=await this.queue.finish(j,state,code);jobDiagnostic(j.id,'job_finish','success',finishStart);jobEvent(j.id,'lego_job_finished',started,actual,actual==='cancelled'?'CANCELLED':actual==='needs_recovery'?'NEEDS_RECOVERY':code);return {state:actual,jobId:j.id};}
      catch{jobDiagnostic(j.id,'job_finish','failure',finishStart,'DB_UNAVAILABLE');jobEvent(j.id,'lego_job_finished',started,'needs_recovery','NEEDS_RECOVERY');return {state:'needs_recovery',jobId:j.id};}
    }finally{
      clearTimeout(timer);clearInterval(heartbeat);stop?.removeEventListener('abort',halt);
    }
  }
  async run(stop:AbortSignal){
    let delay=1000;
    while(!stop.aborted){
      try{
        const r=await this.once(stop);
        if(delay!==1000)console.info(JSON.stringify({event:'lego_dispatch_db_recovered'}));
        delay=1000;
        if(r.state==='idle')await sleep(2000,undefined,{signal:stop}).catch(()=>{});
      }catch(error){
        const code=transientDatabaseCode(error);
        if(!code)throw error;
        if(stop.aborted)break;
        // Only resume the normal queue scan, never replay a claim or Modal call.
        // An ambiguous committed claim remains running and is quarantined by
        // the existing heartbeat fence; no transition back to queued exists.
        console.warn(JSON.stringify({event:'lego_dispatch_db_retry',code,delayMs:delay}));
        await sleep(delay,undefined,{signal:stop}).catch(()=>{});
        delay=Math.min(delay*2,30000);
      }
    }
  }
}
