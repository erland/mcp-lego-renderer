import {createPrivateKey,createPublicKey,randomUUID} from 'node:crypto';
import {exportJWK,jwtVerify,SignJWT} from 'jose';
import {z} from 'zod';
import type {Principal} from '../test-auth.js';
import {AuthStore} from './store.js';

const uuid=z.string().uuid();
export const scopes=['lego:read','lego:write'] as const;
export function normalizeScope(value:string):string|null{
  const parts=value.split(' ');
  return parts.length>0&&parts.every(x=>scopes.some(s=>s===x))?[...new Set(parts)].sort().join(' '):null;
}
export class Tokens {
  private constructor(private readonly store:AuthStore,private readonly issuer:string,private readonly resource:string,private readonly key:ReturnType<typeof createPrivateKey>,private readonly publicKey:ReturnType<typeof createPublicKey>,readonly jwk:Record<string,unknown>,private readonly kid:string){}
  static async create(store:AuthStore,issuer:string,resource:string,der:string){
    const key=createPrivateKey({key:Buffer.from(der,'base64'),format:'der',type:'pkcs8'});
    if(key.asymmetricKeyType!=='ed25519')throw Error('Ed25519 signing key required');
    const publicKey=createPublicKey(key),pub=await exportJWK(publicKey);
    if(!pub.x)throw Error('Invalid public key');
    const kid=pub.x;
    return new Tokens(store,issuer,resource,key,publicKey,{...pub,kid,alg:'EdDSA',use:'sig'},kid);
  }
  async issue(record:{grant:{id:string;owner_id:string;client_id:string;scope:string;resource:string;expires_at:Date};refresh:string}){
    const g=record.grant,now=Math.floor(Date.now()/1000),exp=Math.min(now+900,Math.floor(g.expires_at.getTime()/1000));
    const access=await new SignJWT({scope:g.scope,client_id:g.client_id,grant_id:g.id})
      .setProtectedHeader({alg:'EdDSA',kid:this.kid,typ:'at+jwt'}).setIssuer(this.issuer).setAudience(this.resource)
      .setSubject(g.owner_id).setIssuedAt(now).setExpirationTime(exp).setJti(randomUUID()).sign(this.key);
    return {access_token:access,token_type:'Bearer',expires_in:exp-now,refresh_token:record.refresh,scope:g.scope};
  }
  async authenticate(header:string|undefined):Promise<Principal|null>{
    if(!header||header.length>8192||!/^Bearer [A-Za-z0-9_.-]+$/.test(header))return null;
    try{
      const {payload,protectedHeader}=await jwtVerify(header.slice(7),this.publicKey,{issuer:this.issuer,audience:this.resource,algorithms:['EdDSA'],typ:'at+jwt',requiredClaims:['sub','exp','iat','jti','client_id','grant_id','scope'],maxTokenAge:'15 minutes'});
      if(protectedHeader.kid!==this.kid||payload.aud!==this.resource||!uuid.safeParse(payload.sub).success||!uuid.safeParse(payload.grant_id).success||typeof payload.client_id!=='string'||typeof payload.scope!=='string'||normalizeScope(payload.scope)!==payload.scope)return null;
      if(!await this.store.activeGrant(payload.grant_id as string,payload.sub!,payload.client_id,payload.scope,this.resource))return null;
      return {ownerId:payload.sub!,scopes:new Set(payload.scope.split(' ')),oauthGrant:{id:payload.grant_id as string,clientId:payload.client_id,scope:payload.scope}};
    }catch{return null;}
  }
}
