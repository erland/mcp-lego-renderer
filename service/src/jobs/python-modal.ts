import {spawn} from 'node:child_process';
import {z} from 'zod';
import {mkdtempSync,rmSync} from 'node:fs';
import {writeFile,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {ModalCredentials} from '../modal/credentials.js';

type ExecOptions={mode:'text';stdout:'pipe'|'ignore';stderr:'ignore';timeoutMs:number;workdir:string};
type SandboxOptions={command:string[];blockNetwork:boolean;runtime:string;cpu:number;cpuLimit:number;memoryMiB:number;memoryLimitMiB:number;timeoutMs:number;secrets:unknown[];volumes:object;includeOidcIdentityToken:boolean;workdir:string;name:string};
type Sandbox={sandboxId:string;exec(cmd:string[],opts:ExecOptions):Promise<{stdout:{readText():Promise<string>};wait():Promise<number>}>;filesystem:{writeBytes(data:Uint8Array,path:string):Promise<void>;readBytes(path:string):Promise<Uint8Array>};terminate(opts:{wait:true}):Promise<unknown>};
export interface ModalTransport{
  apps:{fromName(name:string,opts:{createIfMissing:true}):Promise<unknown>};
  images:{fromRegistry(image:string):unknown|Promise<unknown>};
  sandboxes:{create(app:unknown,image:unknown,opts:SandboxOptions):Promise<Sandbox>};
  close():void;
}
export type TransportFactory=(credentials:ModalCredentials,jobId?:string)=>ModalTransport;
type Pending={op:string;resolve:(value:unknown)=>void;reject:(error:Error)=>void};
const failure=()=>new Error('MODAL_PYTHON_OPERATION_FAILED');
const reasons=new Set(['permission','not_found','invalid','timeout','quota','sdk','process_exit','protocol']);
const exceptionType=z.enum(["FileNotFoundError","PermissionError","NotADirectoryError","IsADirectoryError","OSError","ValueError","TypeError","RuntimeError","TimeoutError","ConnectionError","NotFoundError","ServiceError","SandboxFilesystemError","SandboxFilesystemNotFoundError","SandboxFilesystemPermissionError","SandboxFilesystemNotADirectoryError","SandboxFilesystemIsADirectoryError","SandboxFilesystemFileTooLargeError","SandboxTerminatedError","SandboxTimeoutError","ExecTimeoutError","PermissionDeniedError","AuthError","InvalidError","ResourceExhaustedError","ExecutionError","InternalError","InternalFailure","ClientClosed","UnimplementedError","FilesystemExecutionError","GRPCError","OtherError"]);
const exceptionTypes=z.array(exceptionType).min(1).max(4);
const diagnosticReason=z.enum(['permission','not_found','invalid','timeout','quota','sdk']);
const idNumber=z.number().int().min(0).max(4294967295);
const exitCode=z.number().int().min(-255).max(255);
const when=z.enum(['before_upload','after_upload_error']);
const fields={reason:diagnosticReason,exceptionTypes};
const diagnosticSchema=z.discriminatedUnion('kind',[
  z.object({kind:z.literal('local_source'),readable:z.literal(true),regular:z.literal(true),bytes:z.number().int().min(1).max(8*1024*1024),uid:idNumber,gid:idNumber}),
  z.object({kind:z.literal('sandbox_poll'),when,state:z.enum(['running','terminated']),exitCode:exitCode.optional()}),
  z.object({kind:z.literal('remote_probe'),uid:idNumber,gid:idNumber,targetDirectory:z.boolean(),targetSymlink:z.boolean(),targetWritable:z.boolean(),targetFileExists:z.boolean(),helperExists:z.boolean(),helperRegular:z.boolean(),helperExecutable:z.boolean(),writeProbe:z.boolean()}),
  z.object({kind:z.literal('probe_error'),probe:z.enum(['before_upload','after_upload_error','remote']),...fields}),
  z.object({kind:z.literal('probe_exit'),exitCode}),
  z.object({kind:z.literal('upload_error'),step:z.enum(['local_source','sdk_copy']),...fields})
]);
/** A second allowlist at the process boundary; never forward raw remote output. */
export function sanitizedModalDiagnostic(value:unknown){
  const result=diagnosticSchema.safeParse(value);
  return result.success?result.data:undefined;
}
const script=fileURLToPath(new URL('../../modal_controller.py',import.meta.url));
/** One private subprocess per claim; no inherited DB/OAuth/Modal profile secrets.
 *  Only small control JSON crosses pipes. Model and artifacts use SDK file copy.
 */
export class PythonModalClient implements ModalTransport{
  private readonly dir=mkdtempSync(join(tmpdir(),'lego-modal-'));
  private readonly child;
  private readonly done:Promise<boolean>;
  private pending:Pending|undefined;
  private cleanup=false;
  private stopping=false;
  private closed=false;
  private buffer='';
  constructor(credentials:ModalCredentials,python='/opt/modal/bin/python',runner=script,private readonly jobId?:string){
    this.child=spawn(python,['-I','-u',runner,this.dir],{
      env:{PATH:'/usr/bin:/bin',HOME:this.dir,XDG_CONFIG_HOME:this.dir,MODAL_CONFIG_PATH:join(this.dir,'empty.toml'),
        MODAL_TOKEN_ID:credentials.tokenId,MODAL_TOKEN_SECRET:credentials.tokenSecret,MODAL_FUNCTION_RUNTIME:'gvisor',
        LANG:'C.UTF-8',PYTHONUNBUFFERED:'1'},stdio:['pipe','pipe','ignore']});
    this.done=new Promise(resolve=>{
      this.child.once('close',()=>{
        this.closed=true;this.reject();try{rmSync(this.dir,{recursive:true,force:true});}catch{}
        resolve(this.cleanup);
      });
    });
    this.child.on('error',()=>this.reject());
    this.child.stdin.on('error',()=>this.reject());
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data',(chunk:string)=>{
      this.buffer+=chunk;
      if(this.buffer.length>128*1024){this.reject();this.close();return;}
      let i:number;
      while((i=this.buffer.indexOf('\n'))>=0){
        const line=this.buffer.slice(0,i);this.buffer=this.buffer.slice(i+1);
        try{
          const reply=JSON.parse(line);
          if(typeof reply.cleanup==='boolean'){this.cleanup=reply.cleanup;continue;}
          if(Object.hasOwn(reply,'diagnostic')){
            const diagnostic=sanitizedModalDiagnostic(reply.diagnostic);
            if(diagnostic&&this.pending?.op==='upload')console.info(JSON.stringify({event:'lego_modal_diagnostic',jobId:this.jobId,...diagnostic}));
            continue;
          }
          const p=this.pending;this.pending=undefined;
          if(!p)throw failure();
          if(reply.ok===true)p.resolve(reply.value);
          else{
            const reason=reasons.has(reply.reason)?reply.reason:'protocol';
            const types=exceptionTypes.safeParse(reply.exceptionTypes);
            console.info(JSON.stringify({event:'lego_modal_operation',jobId:this.jobId,operation:p.op,reason,...(types.success?{exceptionTypes:types.data}:{})}));
            p.reject(failure());
          }
        }catch{this.reject();this.close();return;}
      }
    });
  }
  private reject(){const p=this.pending;this.pending=undefined;p?.reject(failure());}
  private send(op:string,params:object={}):Promise<unknown>{
    if(this.closed||this.stopping||this.pending)return Promise.reject(failure());
    return new Promise((resolve,reject)=>{
      this.pending={op,resolve,reject};
      this.child.stdin.write(JSON.stringify({op,...params})+'\n',error=>{if(error)this.reject();});
    });
  }
  readonly apps={fromName:async(name:string,_opts:{createIfMissing:true})=>this.send('app',{name})};
  readonly images={fromRegistry:async(image:string)=>this.send('image',{image})};
  readonly sandboxes={create:async(_app:unknown,_image:unknown,opts:SandboxOptions):Promise<Sandbox>=>{
    // All remaining security and resource settings are fixed in the trusted Python controller.
    const sandboxId=await this.send('create',{name:opts.name});
    if(typeof sandboxId!=='string')throw failure();
    return {sandboxId,exec:async(cmd,options)=>{
      const result=await this.send('exec',{cmd,capture:options.stdout==='pipe'});
      if(!result||typeof result!=='object'||!('code' in result)||!('text' in result)||typeof result.code!=='number'||typeof result.text!=='string'||result.text.length>16384)throw failure();
      const {code,text}=result;
      return {stdout:{readText:async()=>text},wait:async()=>code};
    },filesystem:{
      writeBytes:async(data,path)=>{
        if(path!=='/tmp/lego-job/in/model.mpd'||data.byteLength<1||data.byteLength>8*1024*1024)throw failure();
        await writeFile(join(this.dir,'source.mpd'),data,{mode:0o600,flag:'wx'});
        await this.send('upload');
      },
      readBytes:async(path)=>{
        const match=/^\/tmp\/lego-job\/out\/result\/(manifest\.json|model\.json|model\.png|step\.png|instructions\.pdf|bom\.csv)$/.exec(path);
        if(!match)throw failure();
        await this.send('download',{name:match[1]});
        const local=join(this.dir,match[1]);const s=await stat(local);
        if(!s.isFile()||s.size<1||s.size>(match[1]==='manifest.json'?65536:32*1024*1024))throw failure();
        return readFile(local);
      }},terminate:async()=>{
        this.stop();if(!await this.done)throw failure();
      }};
  }};
  private stop(){
    if(this.closed||this.stopping)return;
    this.stopping=true;
    // SIGTERM interrupts a pending SDK call; Python finally attempts termination.
    // If idle, EOF is enough. Never claim cleanup from process exit alone.
    if(this.pending)this.child.kill('SIGTERM');else this.child.stdin.end();
    const timer=setTimeout(()=>{if(!this.closed)this.child.kill('SIGKILL');},90000);timer.unref();
    void this.done.then(()=>clearTimeout(timer));
  }
  close(){this.stop();}
}
