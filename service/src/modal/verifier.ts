import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ModalError,parseCredentials,type ModalCredentials} from './credentials.js';

// Child isolates credentials from process-global Modal configuration and SDK logs.
// No production fallback to env tokens or shared profile.
export async function verifyModal(credentials:ModalCredentials):Promise<void>{
  const token=parseCredentials(credentials);
  const home=await mkdtemp(join(tmpdir(),'lego-modal-verify-'));
  try{
    const child=spawn(process.execPath,[fileURLToPath(new URL('./verify-child.js',import.meta.url))],{
      cwd:home,env:{HOME:home,MODAL_CONFIG_PATH:join(home,'empty.toml'),PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},stdio:['pipe','ignore','ignore']
    });
    const started=performance.now();
    console.info(JSON.stringify({event:'modal_verification_started'}));
    await new Promise<void>((resolve,reject)=>{
      let outcome='child_failed',finished=false;
      const finish=(result:string)=>{
        if(finished)return;
        finished=true;clearTimeout(timer);
        console.info(JSON.stringify({event:'modal_verification_finished',outcome:result,durationMs:Math.round(performance.now()-started)}));
        if(result==='success')resolve();else reject(new ModalError('MODAL_VERIFICATION_FAILED'));
      };
      const timer=setTimeout(()=>{outcome='timeout';child.kill('SIGKILL');},15000);
      child.once('error',()=>finish('spawn_failed'));
      child.once('close',code=>finish(code===0?'success':outcome));
      child.stdin.on('error',()=>{outcome='stdin_failed';child.kill('SIGKILL');});
      child.stdin.end(JSON.stringify(token));
    });
  }catch{throw new ModalError('MODAL_VERIFICATION_FAILED');}
  finally{await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
