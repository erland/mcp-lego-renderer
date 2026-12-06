import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ModalError,parseCredentials,type ModalCredentials} from './credentials.js';
import {modalAppName} from './app.js';

// Child isolates credentials from process-global Modal configuration and SDK logs.
// No production fallback to env tokens or shared profile.
export const verifyModal=(credentials:ModalCredentials)=>verify(credentials);
export const verifyModalApp=(credentials:ModalCredentials,name:string,createIfMissing=false)=>verify(credentials,modalAppName(name),createIfMissing);
async function verify(credentials:ModalCredentials,name?:string,createIfMissing=false):Promise<void>{
  const event=name===undefined?'modal_verification':createIfMissing?'modal_app_ensure':'modal_app_verification';
  const error=name===undefined?'MODAL_VERIFICATION_FAILED':'MODAL_APP_UNAVAILABLE';
  const token=parseCredentials(credentials);
  const home=await mkdtemp(join(tmpdir(),'lego-modal-verify-'));
  try{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./verify-child.js',import.meta.url)),...(name===undefined?[]:[name,createIfMissing?'ensure':'lookup'])],{
      cwd:home,env:{HOME:home,MODAL_CONFIG_PATH:join(home,'empty.toml'),PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},stdio:['pipe','ignore','ignore']
    });
    const started=performance.now();
    console.info(JSON.stringify({event:event+'_started'}));
    await new Promise<void>((resolve,reject)=>{
      let outcome='child_failed',finished=false;
      const finish=(result:string)=>{
        if(finished)return;
        finished=true;clearTimeout(timer);
        console.info(JSON.stringify({event:event+'_finished',outcome:result,durationMs:Math.round(performance.now()-started)}));
        if(result==='success')resolve();else reject(new ModalError(error));
      };
      const timer=setTimeout(()=>{outcome='timeout';child.kill('SIGKILL');},15000);
      child.once('error',()=>finish('spawn_failed'));
      child.once('close',code=>finish(code===0?'success':outcome));
      child.stdin.on('error',()=>{outcome='stdin_failed';child.kill('SIGKILL');});
      child.stdin.end(JSON.stringify(token));
    });
  }catch{throw new ModalError(error);}
  finally{await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
