import {spawn} from 'node:child_process';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
import {FileError,type FileErrorCode} from './errors.js';
import {sha256} from './storage.js';
const summary=z.strictObject({sha256:z.string().regex(/^[a-f0-9]{64}$/),parts:z.number().int().min(1).max(10000),steps:z.number().int().min(1).max(200),hasSequence:z.boolean()});
export type Summary=z.infer<typeof summary>;
export type Inspect=(data:Buffer)=>Promise<Summary>;
export function localPreflight(python:string,script:string,library:string):Inspect{
  if(![python,script,library].every(isAbsolute))throw Error('Absolute trusted preflight paths required');
  return async data=>{
    // Fixed script only; untrusted bytes on stdin. No inherited secrets.
    const child=spawn(python,['-I','-B',script,library],{stdio:['pipe','pipe','ignore'],env:{PATH:'/usr/bin:/bin',LANG:'C.UTF-8',PYTHONDONTWRITEBYTECODE:'1'}});
    const result=await new Promise<{code:number|null;text:string}>((resolve,reject)=>{
      let output='',done=false;
      const finish=(e?:Error,value?:{code:number|null;text:string})=>{
        if(done)return;done=true;clearTimeout(timer);if(e)reject(e);else resolve(value!);
      };
      const timer=setTimeout(()=>{child.kill('SIGKILL');finish(new FileError('RESOURCE_LIMIT'));},15000);
      child.once('error',()=>finish(new FileError('RENDER_FAILED')));
      child.stdout.on('data',b=>{output+=b.toString();if(output.length>4096){child.kill('SIGKILL');finish(new FileError('RESOURCE_LIMIT'));}});
      child.stdin.on('error',()=>{});child.once('close',code=>finish(undefined,{code,text:output}));
      child.stdin.end(data);
    });
    let parsed;try{parsed=JSON.parse(result.text);}catch{throw new FileError('RENDER_FAILED');}
    if(result.code!==0){
      const allowed=['INVALID_MODEL','MISSING_PARTS','UNSUPPORTED_META','RESOURCE_LIMIT','BUILD_SEQUENCE_REQUIRED','RENDER_FAILED'];
      throw new FileError(allowed.includes(parsed.code)?parsed.code as FileErrorCode:'RENDER_FAILED');
    }
    const s=summary.safeParse(parsed);
    if(!s.success||s.data.sha256!==sha256(data))throw new FileError('INTEGRITY_FAILED');
    return s.data;
  };
}
