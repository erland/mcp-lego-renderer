import {readdir,lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {z} from 'zod';
import {PrivateStorage,MAX_ARTIFACT,MAX_OWNER_DISK_BYTES} from '../files/storage.js';
import {storageLimits,assertWriteCapacity} from './volume.js';

const ref=z.strictObject({owner:z.string().uuid(),digest:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().min(1).max(MAX_ARTIFACT)});
type Ref=z.infer<typeof ref>;
const key=(r:Ref)=>r.owner+'/'+r.digest;
async function inventory(store:PrivateStorage){
  await store.check();await store.usage();const result=new Map<string,Ref>();
  for(const owner of await readdir(store.root,{withFileTypes:true})){
    if(!owner.isDirectory()||!z.string().uuid().safeParse(owner.name).success)throw Error('Invalid storage directory');
    for(const item of await readdir(join(store.root,owner.name),{withFileTypes:true})){
      if(!item.isFile()||!/^[a-f0-9]{64}$/.test(item.name))throw Error('Unexpected legacy file; reconcile staging offline before copying');
      const s=await lstat(join(store.root,owner.name,item.name));
      const r=ref.parse({owner:owner.name,digest:item.name,bytes:s.size});
      await store.read(r.owner,r.digest,r.bytes); // validates owner, 0400 mode, SHA-256 and no links
      result.set(key(r),r);
    }
  }
  return result;
}
// Offline operator utility, no DB credentials or network needed. All metadata
// references come from an offline administrator's consistent DB snapshot.
export async function copyStorage(source:PrivateStorage,target:PrivateStorage,raw:unknown){
  const refs=z.array(ref).max(50000).parse(raw);
  const before=await inventory(source),existing=await inventory(target);
  const totals=new Map<string,number>();let bytes=0n,missing=0n;
  for(const r of refs)if(before.get(key(r))?.bytes!==r.bytes)throw Error('Database reference missing or mismatched in legacy storage');
  for(const [k,r] of existing)if(before.get(k)?.bytes!==r.bytes)throw Error('Target contains unrelated files');
  for(const [k,r] of before){
    const used=(totals.get(r.owner)??0)+r.bytes;totals.set(r.owner,used);
    if(used>MAX_OWNER_DISK_BYTES)throw Error('Legacy owner exceeds budget');
    bytes+=BigInt(r.bytes);if(!existing.has(k))missing+=BigInt(r.bytes);
  }
  if(bytes>target.limits.maxBytes)throw Error('Legacy data exceeds global budget');
  if(missing>0n)await assertWriteCapacity(target.root,bytes-missing,missing,target.limits);
  for(const [k,r] of before)if(!existing.has(k))await target.put(r.owner,await source.read(r.owner,r.digest,r.bytes),r.digest);
  const after=await inventory(target);
  if(after.size!==before.size||[...before].some(([k,r])=>after.get(k)?.bytes!==r.bytes))throw Error('Copied inventory mismatch');
  return {status:'PASS',files:after.size,bytes:Number(bytes),references:refs.length};
}
async function cli(){
  if(process.argv.length!==3||process.argv[2]!=='confirmed_offline'||
     (process.env.LEGO_ENABLE_JOB_ADMISSION??'0')!=='0'||(process.env.LEGO_ENABLE_MODAL_DISPATCH??'0')!=='0')
    throw Error('Offline confirmation and disabled admission/dispatch required');
  let size=0;const chunks:Buffer[]=[];
  for await(const chunk of process.stdin){
    const b=Buffer.from(chunk);size+=b.length;if(size>8*1024*1024)throw Error('Reference export too large');chunks.push(b);
  }
  const limits=storageLimits(process.env);
  const source=await PrivateStorage.create('/legacy',limits,false);
  const target=await PrivateStorage.create('/private',limits,false);
  const report=await copyStorage(source,target,JSON.parse(Buffer.concat(chunks).toString('utf8')));
  console.log(JSON.stringify(report));
}
// Importable for tests, run only as the explicit offline CLI.
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  cli().catch(()=>{console.error('Storage migration refused; keep source and backup, inspect offline');process.exitCode=1;});
