import {z} from 'zod';
const email=z.string().email();
// The configured policy may contain a canonical HTTPS origin (no trailing
// slash) or an exact canonical HTTPS URI. Incoming redirect URIs must always
// be complete, safe and canonical, even when an origin is allowed.
function safeRedirect(value:string):URL|null{
  if(value.length>2048||/[\u0000-\u0020\u007f\\#*]/.test(value))return null;
  try{
    const r=new URL(value);
    if(r.protocol!=='https:'||r.href!==value||r.username||r.password||
       ['code','error','state','iss'].some(k=>r.searchParams.has(k)))return null;
    return r;
  }catch{return null;}
}
export function redirectAllowed(redirects:ReadonlySet<string>,value:string):boolean{
  const r=safeRedirect(value);
  return r!==null&&(redirects.has(value)||redirects.has(r.origin));
}
export function configuration(env:NodeJS.ProcessEnv){
  const origin=env.PUBLIC_ORIGIN??'';
  const u=new URL(origin);
  if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('Canonical HTTPS PUBLIC_ORIGIN required');
  const redirectList=(env.OAUTH_ALLOWED_REDIRECT_URIS??'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!redirectList.length||redirectList.length>32)throw Error('Explicit HTTPS redirect allowlist required');
  for(const s of redirectList){
    // A bare origin is deliberately distinct from the exact root URI (/).
    // No wildcard, userinfo, fragment, ambiguous normalization or HTTP.
    const r=new URL(s);
    if(!safeRedirect(s===r.origin?s+'/':s))throw Error('Invalid redirect allowlist');
  }
  const emails=(env.GOOGLE_ALLOWED_EMAILS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  if(!emails.length||emails.length>128||emails.some(s=>!email.safeParse(s).success))throw Error('Explicit pilot email allowlist required');
  const clientId=env.GOOGLE_CLIENT_ID??'',clientSecret=env.GOOGLE_CLIENT_SECRET??'',key=env.OAUTH_SIGNING_KEY??'';
  if(!clientId||!clientSecret||!key)throw Error('Separate Google credentials and signing key required');
  return {origin,resource:origin+'/mcp',redirects:new Set(redirectList),google:{clientId,clientSecret,callback:origin+'/auth/google/callback',allowedEmails:new Set(emails)},key};
}
export type Config=ReturnType<typeof configuration>;
