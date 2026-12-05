import {statfs} from 'node:fs/promises';
import {FileError} from '../files/errors.js';

const MiB=1024n*1024n;
export type StorageLimits={maxBytes:bigint;minFreeBytes:bigint};
function bytes(value:string|undefined,fallback:string,name:string){
  const v=value===undefined||value===''?fallback:value;
  if(!/^[1-9]\d{0,12}$/.test(v))throw Error('Invalid '+name);
  const n=BigInt(v);
  if(n<64n*MiB||n>1024n*1024n*MiB)throw Error('Invalid '+name);
  return n;
}
export function storageLimits(env:Record<string,string|undefined>={}):StorageLimits{
  return {maxBytes:bytes(env.LEGO_STORAGE_MAX_BYTES,'2147483648','storage budget'),
          minFreeBytes:bytes(env.LEGO_STORAGE_MIN_FREE_BYTES,'268435456','storage reserve')};
}
type Filesystem={bsize:bigint;blocks:bigint;bavail:bigint;files:bigint;ffree:bigint};
export function verifyFilesystem(s:Filesystem){
  if(s.blocks<=0n||s.bsize<=0n||s.bavail<0n||s.files<0n||s.ffree<0n)throw Error('Storage filesystem unavailable');
}
export async function assertUsableFilesystem(root:string){
  verifyFilesystem(await statfs(root,{bigint:true}));
}
// Budget is logical bytes (including staging and orphans), not a kernel disk quota.
// Reserve physical free blocks and inodes before each new write; concurrent external
// writers can still fill the disk, so callers also handle ENOSPC/EDQUOT.
export function checkWriteCapacity(s:Filesystem,used:bigint,incoming:bigint,limits:StorageLimits){
  verifyFilesystem(s);
  const allocation=((incoming+s.bsize-1n)/s.bsize+2n)*s.bsize;
  if(used+incoming>limits.maxBytes||s.bavail*s.bsize<limits.minFreeBytes+allocation||
     (s.files>0n&&s.ffree<1024n))throw new FileError('RESOURCE_LIMIT');
}
export async function assertWriteCapacity(root:string,used:bigint,incoming:bigint,limits:StorageLimits){
  checkWriteCapacity(await statfs(root,{bigint:true}),used,incoming,limits);
}
