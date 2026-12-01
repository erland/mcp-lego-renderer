import {createRemoteJWKSet,jwtVerify,type JWTVerifyGetKey} from 'jose';
import {challenge} from './store.js';

export const GOOGLE_ISSUER='https://accounts.google.com';
const authorizeEndpoint='https://accounts.google.com/o/oauth2/v2/auth';
const tokenEndpoint='https://oauth2.googleapis.com/token';
const jwksEndpoint='https://www.googleapis.com/oauth2/v3/certs';
export interface GoogleProvider {
  authorization(state:string,nonce:string,verifier:string):string;
  identity(code:string,nonce:string,verifier:string):Promise<{issuer:string;subject:string}>;
}
export type GoogleConfig={clientId:string;clientSecret:string;callback:string;allowedEmails:ReadonlySet<string>};
// Production endpoints are constants. Test endpoints and keys may only be supplied from trusted test code.
export function googleProvider(config:GoogleConfig,fixture?:{authorize:string;token:string;keys:JWTVerifyGetKey}):GoogleProvider{
  if(fixture&&process.env.NODE_ENV!=='test')throw Error('Fixture forbidden');
  const keys=fixture?.keys??createRemoteJWKSet(new URL(jwksEndpoint),{timeoutDuration:5000,cooldownDuration:30000});
  return {
    authorization(state,nonce,verifier){
      const u=new URL(fixture?.authorize??authorizeEndpoint);
      u.search=new URLSearchParams({client_id:config.clientId,redirect_uri:config.callback,response_type:'code',scope:'openid email',state,nonce,prompt:'select_account',code_challenge:challenge(verifier),code_challenge_method:'S256'}).toString();
      return u.href;
    },
    async identity(code,nonce,verifier){
      const res=await fetch(fixture?.token??tokenEndpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,client_id:config.clientId,client_secret:config.clientSecret,redirect_uri:config.callback,code_verifier:verifier})});
      if(!res.ok||!res.body)throw Error('OIDC exchange failed');
      const reader=res.body.getReader(), chunks:Uint8Array[]=[];let total=0;
      try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>65536)throw Error('OIDC response too large');chunks.push(value);}}
      finally{await reader.cancel().catch(()=>{});}
      const token=JSON.parse(Buffer.concat(chunks).toString('utf8')).id_token;
      if(typeof token!=='string'||token.length>32768)throw Error('OIDC invalid token');
      const {payload}=await jwtVerify(token,keys,{algorithms:['RS256'],issuer:[GOOGLE_ISSUER,'accounts.google.com'],audience:config.clientId,requiredClaims:['sub','iat','exp','nonce'],maxTokenAge:'10 minutes',clockTolerance:5});
      if(typeof payload.sub!=='string'||payload.sub.length<1||payload.sub.length>255||payload.nonce!==nonce
        ||(payload.azp!==undefined&&payload.azp!==config.clientId)
        ||(Array.isArray(payload.aud)&&payload.aud.length>1&&payload.azp!==config.clientId)
        ||payload.email_verified!==true||typeof payload.email!=='string'||!config.allowedEmails.has(payload.email.toLowerCase()))throw Error('OIDC identity denied');
      return {issuer:GOOGLE_ISSUER,subject:payload.sub};
    }
  };
}
