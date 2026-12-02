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
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>{child.kill('SIGKILL');},15000);
      child.once('error',()=>{clearTimeout(timer);reject(new ModalError('MODAL_VERIFICATION_FAILED'));});
      child.once('close',code=>{clearTimeout(timer);if(code===0)resolve();else reject(new ModalError('MODAL_VERIFICATION_FAILED'));});
      child.stdin.on('error',()=>{child.kill('SIGKILL');});
      child.stdin.end(JSON.stringify(token));
    });
  }catch{throw new ModalError('MODAL_VERIFICATION_FAILED');}
  finally{await rm(home,{recursive:true,force:true}).catch(()=>{});}
}
