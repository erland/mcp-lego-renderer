import { createHash,timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const configSchema=z.array(z.strictObject({ownerId:z.string().uuid(),token:z.string().min(43).max(128).regex(/^[A-Za-z0-9_-]+$/)})).min(1).max(16);
export type Principal=Readonly<{ownerId:string;scopes:ReadonlySet<string>;oauthGrant?:Readonly<{id:string;clientId:string;scope:string}>}>;
export function createTestAuth(raw:unknown) {
  // Internal test auth deliberately cannot start in a production environment.
  if(process.env.NODE_ENV==='production')throw new Error('Test authentication forbidden in production');
  const records=configSchema.parse(raw);
  if(new Set(records.map(r=>r.token)).size!==records.length)throw new Error('Duplicate test credentials');
  const keys=records.map(r=>({ownerId:r.ownerId,hash:createHash('sha256').update(r.token).digest()}));
  return (header:string|undefined):Principal|null=>{
    if(!header||!/^Bearer [A-Za-z0-9_-]{43,128}$/.test(header))return null;
    const hash=createHash('sha256').update(header.slice(7)).digest();
    let ownerId:string|undefined;
    for(const k of keys)if(timingSafeEqual(hash,k.hash))ownerId=k.ownerId;
    return ownerId?{ownerId,scopes:new Set(['lego:read'])}:null;
  };
}
