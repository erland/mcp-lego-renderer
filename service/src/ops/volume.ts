import {statfs} from 'node:fs/promises';
// A real bounded mount is required; application owner quotas do not cap a shared host disk.
export async function assertVolumeCapacity(root:string,value:string|undefined){
  if(!value||!/^[1-9]\d{0,12}$/.test(value))throw Error('Storage capacity required');
  const cap=BigInt(value);
  if(cap<64n*1024n*1024n||cap>1024n*1024n*1024n*1024n)throw Error('Invalid volume capacity');
  const s=await statfs(root,{bigint:true});
  if(s.blocks<=0n||s.bsize<=0n||s.blocks*s.bsize>cap)throw Error('Storage filesystem exceeds configured cap');
}
