import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,lstat,open,link,unlink,realpath} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {z} from 'zod';
import {FileError} from './errors.js';
export const sha256=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const uuid=z.string().uuid();
const hex=/^[a-f0-9]{64}$/;
export const MAX_ARTIFACT=32*1024*1024;
function valid(owner:string,hash:string){
  if(!uuid.safeParse(owner).success||!hex.test(hash))throw new FileError('INVALID_INPUT');
}
async function privateDir(path:string){
  await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const s=await lstat(path);
  if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o777)!==0o700||s.uid!==process.getuid?.()||await realpath(path)!==path)throw new FileError('INTEGRITY_FAILED');
}
export class PrivateStorage{
  private constructor(readonly root:string){}
  static async create(root:string){
    if(!isAbsolute(root)||resolve(root)!==root||root==='/')throw new FileError('INVALID_INPUT');
    await privateDir(root);return new PrivateStorage(root);
  }
  private async dir(owner:string,hash:string){
    valid(owner,hash);await privateDir(this.root);
    const dir=join(this.root,owner);await privateDir(dir);return dir;
  }
  async put(owner:string,data:Buffer,expected:string){
    if(!data.length||data.length>MAX_ARTIFACT||sha256(data)!==expected)throw new FileError('INTEGRITY_FAILED');
    const dir=await this.dir(owner,expected),dest=join(dir,expected),stage=join(dir,'.stage-'+randomUUID());
    const fd=await open(stage,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o400);
    try{try{await fd.writeFile(data);await fd.sync();}finally{await fd.close();}
      // link is atomic and never replaces an existing object.
      try{await link(stage,dest);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
      await this.read(owner,expected,data.length);
      const d=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      try{await d.sync();}finally{await d.close();}
    }finally{await unlink(stage).catch(()=>{});}
  }
  async read(owner:string,expected:string,size:number):Promise<Buffer>{
    if(!Number.isInteger(size)||size<1||size>MAX_ARTIFACT)throw new FileError('INTEGRITY_FAILED');
    let fd;
    try{
      const dir=await this.dir(owner,expected);
      fd=await open(join(dir,expected),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      const info=await fd.stat();
      if(!info.isFile()||info.size!==size||info.uid!==process.getuid?.()||(info.mode&0o777)!==0o400)throw new FileError('INTEGRITY_FAILED');
      const buf=Buffer.alloc(size+1);let n=0;
      while(n<buf.length){const r=await fd.read(buf,n,buf.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
      const bytes=buf.subarray(0,n);
      if(n!==size||sha256(bytes)!==expected)throw new FileError('INTEGRITY_FAILED');
      return bytes;
    }catch{throw new FileError('INTEGRITY_FAILED');}
    finally{await fd?.close();}
  }
}
