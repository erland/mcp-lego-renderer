import {ModalClient} from 'modal';
import {z} from 'zod';
import {sha256} from '../files/storage.js';
import type {ModalCredentials} from '../modal/credentials.js';
import {args,checkManifest,plan,releaseSchema} from './contract.js';
import type {Claim} from './queue.js';
import {modalAppName,ensureModalApp} from '../modal/app.js';
import {DispatchFailure,jobDiagnostic,type SafeCode,type Stage} from './diagnostics.js';
export {DispatchFailure,type SafeCode} from './diagnostics.js';

export const ROOT='/tmp/lego-job';
export type Phase='creating'|'transferring'|'rendering'|'collecting'|'cleanup';

type Client=Pick<ModalClient,'apps'|'images'|'sandboxes'|'close'>;
type Factory=(credentials:ModalCredentials)=>Client;
const defaultFactory:Factory=c=>new ModalClient({tokenId:c.tokenId,tokenSecret:c.tokenSecret,timeoutMs:60000,maxRetries:0});
type Sandbox=Awaited<ReturnType<Client['sandboxes']['create']>>;
export function abortCode(signal:AbortSignal):SafeCode{
  return ['CANCELLED','TIMEOUT','ACCOUNT_CHANGED','DB_UNAVAILABLE'].includes(signal.reason)?signal.reason:'CANCELLED';
}
export async function bounded<T>(p:Promise<T>,signal:AbortSignal):Promise<T>{
  return new Promise((resolve,reject)=>{
    const stop=()=>reject(new DispatchFailure(abortCode(signal)));
    if(signal.aborted){p.catch(()=>{});stop();return;}
    signal.addEventListener('abort',stop,{once:true});
    p.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop)).catch(()=>{});
  });
}
const fileInfo=z.strictObject({bytes:z.number().int().min(1).max(32*1024*1024),sha256:z.string().regex(/^[a-f0-9]{64}$/)});
function verified(data:Uint8Array,info:z.infer<typeof fileInfo>){
  const b=Buffer.from(data);
  if(b.length!==info.bytes||sha256(b)!==info.sha256)throw new DispatchFailure('INTEGRITY_FAILED');
  return b;
}
export class ModalController {
  constructor(private readonly factory:Factory=defaultFactory,private readonly appName='lego-renderer') {
    modalAppName(appName);
  }
  async execute(job:Claim,source:Buffer,credentials:ModalCredentials,signal:AbortSignal,onPhase:(p:Phase,id?:string)=>Promise<void>){
    let client:Client|undefined,sandbox:Sandbox|undefined,attempted=false,stopped=false,pending:Promise<Sandbox>|undefined;
    let output:{manifest:unknown;files:Map<string,Buffer>}|undefined,error:unknown;
    let stage:Stage='controller_preflight',stageStart=performance.now(),fallback:SafeCode='INVALID_MODEL';
    jobDiagnostic(job.id,stage,'started',stageStart);
    const next=(s:Stage,code:SafeCode)=>{
      jobDiagnostic(job.id,stage,'success',stageStart);
      stage=s;fallback=code;stageStart=performance.now();
      jobDiagnostic(job.id,stage,'started',stageStart);
    };
    const classify=(e:unknown):SafeCode=>e instanceof DispatchFailure?e.code:
      signal.aborted?abortCode(signal):e instanceof z.ZodError||e instanceof SyntaxError||
      (e instanceof Error&&e.message==='INTEGRITY_FAILED')?'INTEGRITY_FAILED':fallback;
    const run=async(cmd:string[],capture=false)=>{
      if(signal.aborted)throw new DispatchFailure(abortCode(signal));
      const proc=await bounded(sandbox!.exec(cmd,{mode:'text',stdout:capture?'pipe':'ignore',stderr:'ignore',timeoutMs:370000,workdir:'/app'}),signal);
      const text=capture?await bounded(proc.stdout.readText(),signal):'';
      if(text.length>16384)throw new DispatchFailure('INTEGRITY_FAILED');
      if(await bounded(proc.wait(),signal)!==0)throw new DispatchFailure(fallback);
      return text;
    };
    try{
      const p=plan(job.kind,job.options),release=releaseSchema.parse(job.release);
      if(!source.length||source.length>8*1024*1024||sha256(source)!==job.source_sha256)throw new DispatchFailure('INTEGRITY_FAILED');
      if(signal.aborted)throw new DispatchFailure(abortCode(signal));
      next('modal_client','MODAL_CLIENT_FAILED');
      client=this.factory(credentials);
      next('modal_app_ensure','MODAL_APP_UNAVAILABLE');
      const app=await bounded(ensureModalApp(client,this.appName),signal);
      next('image_reference','IMAGE_REFERENCE_FAILED');
      const image=client.images.fromRegistry(release.image);
      next('sandbox_create','SANDBOX_CREATE_FAILED');
      await onPhase('creating');
      if(signal.aborted)throw new DispatchFailure(abortCode(signal));
      attempted=true;
      pending=client.sandboxes.create(app,image,{command:['/bin/sleep','480'],blockNetwork:true,runtime:'gvisor',cpu:2,cpuLimit:2,memoryMiB:2048,memoryLimitMiB:2048,timeoutMs:480000,secrets:[],volumes:{},includeOidcIdentityToken:false,workdir:'/app',name:'lego-'+job.claim_id});
      sandbox=await bounded(pending,signal);
      if(!/^sb-[A-Za-z0-9_-]{1,128}$/.test(sandbox.sandboxId))throw new DispatchFailure('INTEGRITY_FAILED');
      next('sandbox_init','MODEL_TRANSFER_FAILED');
      await onPhase('transferring',sandbox.sandboxId);
      await run(['python3','-m','renderer.modal_io','init']);
      // Use the same exec/UID path as init and verification. Avoid the SDK
      // filesystem helper (a separate provider-injected executable/stream).
      // No model content in argv, shell, environment or logs.
      next('model_write','MODEL_TRANSFER_FAILED');
      const receiver=await bounded(sandbox.exec(['python3','-m','renderer.modal_io','receive'],{mode:'binary',stdout:'ignore',stderr:'ignore',timeoutMs:370000,workdir:'/app'}),signal);
      for(let offset=0;offset<source.length;offset+=256*1024){
        if(signal.aborted)throw new DispatchFailure(abortCode(signal));
        await bounded(receiver.stdin.writeBytes(source.subarray(offset,offset+256*1024)),signal);
      }
      if(signal.aborted)throw new DispatchFailure(abortCode(signal));
      await bounded(receiver.stdin.close(),signal);
      if(await bounded(receiver.wait(),signal)!==0)throw new DispatchFailure('MODEL_TRANSFER_FAILED');
      next('model_verify','MODEL_TRANSFER_FAILED');
      const input=fileInfo.parse(JSON.parse(await run(['python3','-m','renderer.modal_io','input'],true)));
      verified(source,input);
      next('rendering','RENDER_FAILED');
      await onPhase('rendering');
      await run(['python3','-m','renderer.modal_io','run',...args(p)]);
      next('artifact_collection','ARTIFACT_COLLECTION_FAILED');
      await onPhase('collecting');
      const listing=z.record(z.string(),fileInfo).parse(JSON.parse(await run(['python3','-m','renderer.modal_io','output'],true)));
      const names=['manifest.json',...p.names].sort();
      if(Object.keys(listing).sort().join(',')!==names.join(',')||listing['manifest.json'].bytes>65536||Object.values(listing).reduce((n,a)=>n+a.bytes,0)>64*1024*1024)throw new DispatchFailure('INTEGRITY_FAILED');
      next('artifact_read','ARTIFACT_COLLECTION_FAILED');
      const read=async(name:string)=>{
        if(signal.aborted)throw new DispatchFailure(abortCode(signal));
        // Names come only from the fixed plan and checked manifest, never a path from model input.
        const proc=await bounded(sandbox!.exec(['python3','-m','renderer.modal_io','read',name],{mode:'binary',stdout:'pipe',stderr:'ignore',timeoutMs:370000,workdir:'/app'}),signal);
        if(await bounded(proc.wait(),signal)!==0)throw new DispatchFailure('ARTIFACT_COLLECTION_FAILED');
        const reader=proc.stdout.getReader();
        const chunks:Buffer[]=[];let total=0;
        try{
          while(true){
            if(signal.aborted)throw new DispatchFailure(abortCode(signal));
            const part=await bounded(reader.read(),signal);
            if(part.done)break;
            total+=part.value.byteLength;
            if(total>listing[name].bytes)throw new DispatchFailure('INTEGRITY_FAILED');
            chunks.push(Buffer.from(part.value));
          }
        }finally{
          // On abort/oversize stop consuming; sandbox cleanup is still mandatory.
          // A pending read can prevent releaseLock; cancel first, best effort.
          if(signal.aborted||total!==listing[name].bytes)void reader.cancel().catch(()=>{});
          try{reader.releaseLock();}catch{}
        }
        return verified(Buffer.concat(chunks,total),listing[name]);
      };
      const manifest:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await read('manifest.json')));
      const m=checkManifest(manifest,p,release,job.source_sha256);
      const files=new Map<string,Buffer>();
      for(const a of m.artifacts){
        if(a.bytes!==listing[a.file].bytes||a.sha256!==listing[a.file].sha256)throw new DispatchFailure('INTEGRITY_FAILED');
        files.set(a.file,await read(a.file));
      }
      output={manifest,files};
      jobDiagnostic(job.id,stage,'success',stageStart);
    }catch(e){const code=classify(e);error=new DispatchFailure(code);jobDiagnostic(job.id,stage,'failure',stageStart,code);}
    finally{
      if(sandbox){
        // Cleanup ignores the job abort signal, but has a separate bounded deadline.
        const start=performance.now();jobDiagnostic(job.id,'sandbox_cleanup','started',start);
        try{await onPhase('cleanup').catch(()=>{});await bounded(sandbox.terminate({wait:true}),AbortSignal.timeout(20000));stopped=true;jobDiagnostic(job.id,'sandbox_cleanup','success',start);}
        catch{stopped=false;jobDiagnostic(job.id,'sandbox_cleanup','failure',start,'NEEDS_RECOVERY');}
      }else if(pending){
        // Unknown create result is never retried. Best-effort cleanup of a late handle.
        const start=performance.now();jobDiagnostic(job.id,'sandbox_cleanup','started',start);
        const late=pending.then(async s=>{await bounded(s.terminate({wait:true}),AbortSignal.timeout(20000));}).catch(()=>{});
        await bounded(late,AbortSignal.timeout(2000)).catch(()=>{});
        jobDiagnostic(job.id,'sandbox_cleanup','failure',start,'NEEDS_RECOVERY');
      }
      try{client?.close();}catch{}
    }
    if(attempted&&!stopped)throw new DispatchFailure('NEEDS_RECOVERY');
    if(signal.aborted)throw new DispatchFailure(abortCode(signal));
    if(error)throw error;
    if(!output)throw new DispatchFailure('RENDER_FAILED');
    return output;
  }
}
