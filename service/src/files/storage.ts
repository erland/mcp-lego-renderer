import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {mkdir,lstat,open,link,unlink,realpath,readdir} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {z} from 'zod';
import type {PoolClient} from 'pg';
import {storageLimits,assertUsableFilesystem,assertWriteCapacity,type StorageLimits} from '../ops/volume.js';
import {FileError} from './errors.js';
export const sha256=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const uuid=z.string().uuid();
const hex=/^[a-f0-9]{64}$/;
export const MAX_ARTIFACT=32*1024*1024;
export const MAX_OWNER_DISK_BYTES=384*1024*1024;
function valid(owner:string,hash:string){
  if(!uuid.safeParse(owner).success||!hex.test(hash))throw new FileError('INVALID_INPUT');
}
async function privateDir(path:string,create=true){
  if(create)await mkdir(path,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
  const s=await lstat(path);
  if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o777)!==0o700||s.uid!==process.getuid?.()||await realpath(path)!==path)throw new FileError('INTEGRITY_FAILED');
}
// All production file writes and GC acquire this transaction lock after the existing owner lock.
// A single database and shared volume are required; no cross-tenant database reads or new grants.
export async function lockStorage(c:PoolClient){await c.query('SELECT pg_advisory_xact_lock(5002,1)');}
export class PrivateStorage{
  private constructor(readonly root:string,readonly limits:StorageLimits){}
  static async create(root:string,limits:StorageLimits=storageLimits(),create=true){
    if(!isAbsolute(root)||resolve(root)!==root||root==='/')throw new FileError('INVALID_INPUT');
    await privateDir(root,create);return new PrivateStorage(root,limits);
  }
  async check(){await privateDir(this.root,false);await assertUsableFilesystem(this.root);}
  private async dir(owner:string,hash:string,create=true){
    valid(owner,hash);await privateDir(this.root,false);
    const dir=join(this.root,owner);await privateDir(dir,create);return dir;
  }
  // Called under the global transaction lock. Count all regular files, even sparse
  // or unreferenced files and crash staging; reject unexpected directories/links.
  async usage(){
    await privateDir(this.root,false);let used=0n;
    for(const entry of await readdir(this.root,{withFileTypes:true})){
      if(!entry.isDirectory()||!uuid.safeParse(entry.name).success)throw new FileError('INTEGRITY_FAILED');
      const dir=join(this.root,entry.name);await privateDir(dir,false);
      for(const item of await readdir(dir,{withFileTypes:true})){
        if(!item.isFile())throw new FileError('INTEGRITY_FAILED');
        const info=await lstat(join(dir,item.name),{bigint:true});
        if(!info.isFile()||info.uid!==BigInt(process.getuid?.()??-1))throw new FileError('INTEGRITY_FAILED');
        used+=info.size;
      }
    }
    return used;
  }
  // Physical bytes for the authenticated owner only, including staging/orphans.
  // No directory is created by a read. Caller holds the same owner lock as GC.
  async ownerUsage(owner:string){
    valid(owner,'0'.repeat(64));
    await privateDir(this.root,false);
    const dir=join(this.root,owner);
    const exists=await lstat(dir).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(!exists)return 0;
    await privateDir(dir,false);
    let used=0;
    for(const entry of await readdir(dir,{withFileTypes:true})){
      if(!entry.isFile())throw new FileError('INTEGRITY_FAILED');
      const info=await lstat(join(dir,entry.name));
      if(!info.isFile()||info.uid!==process.getuid?.())throw new FileError('INTEGRITY_FAILED');
      used+=info.size;
      if(!Number.isSafeInteger(used))throw new FileError('RESOURCE_LIMIT');
    }
    return used;
  }
  // Called only inside the same database owner lock as every production write.
  async owners(){
    await privateDir(this.root);
    return (await readdir(this.root,{withFileTypes:true})).filter(e=>e.isDirectory()&&uuid.safeParse(e.name).success).map(e=>e.name).sort();
  }
  async sweep(owner:string,refs:ReadonlySet<string>){
    const dir=await this.dir(owner,'0'.repeat(64));let removed=0;
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const stage=entry.name.startsWith('.stage-')&&uuid.safeParse(entry.name.slice(7)).success;
      if(!stage&&(!hex.test(entry.name)||refs.has(entry.name)))continue;
      // unlink a directory entry, never follow a link. Unknown/special entries fail closed.
      if(!entry.isFile()&&!entry.isSymbolicLink())throw new FileError('INTEGRITY_FAILED');
      await unlink(join(dir,entry.name));removed++;
    }
    const fd=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    try{await fd.sync();}finally{await fd.close();}
    return removed;
  }
  async put(owner:string,data:Buffer,expected:string){
    if(!data.length||data.length>MAX_ARTIFACT||sha256(data)!==expected)throw new FileError('INTEGRITY_FAILED');
    const dir=await this.dir(owner,expected),dest=join(dir,expected),stage=join(dir,'.stage-'+randomUUID());
    const existing=await lstat(dest).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
    if(existing){await this.read(owner,expected,data.length);return;}
    // Count even unreachable/staging files. Production calls serialize per owner in PostgreSQL.
    let used=0;
    for(const entry of await readdir(dir,{withFileTypes:true})){
      if(!entry.isFile())throw new FileError('INTEGRITY_FAILED');
      const s=await lstat(join(dir,entry.name));used+=s.size;
      if(used+data.length>MAX_OWNER_DISK_BYTES)throw new FileError('RESOURCE_LIMIT');
    }
    await assertWriteCapacity(this.root,await this.usage(),BigInt(data.length),this.limits);
    try{
      const fd=await open(stage,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o400);
      try{await fd.writeFile(data);await fd.sync();}finally{await fd.close();}
      // link is atomic and never replaces an existing object.
      try{await link(stage,dest);}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
      await this.read(owner,expected,data.length);
      const d=await open(dir,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
      try{await d.sync();}finally{await d.close();}
    }catch(e){if(['ENOSPC','EDQUOT'].includes((e as NodeJS.ErrnoException).code??''))throw new FileError('RESOURCE_LIMIT');throw e;}
    finally{await unlink(stage).catch(()=>{});}
  }
  async read(owner:string,expected:string,size:number):Promise<Buffer>{
    if(!Number.isInteger(size)||size<1||size>MAX_ARTIFACT)throw new FileError('INTEGRITY_FAILED');
    let fd;
    try{
      const dir=await this.dir(owner,expected,false);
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
