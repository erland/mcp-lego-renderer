import {z} from 'zod';
const email=z.string().email();
export function configuration(env:NodeJS.ProcessEnv){
  const origin=env.PUBLIC_ORIGIN??'';
  const u=new URL(origin);
  if(u.protocol!=='https:'||u.origin!==origin||u.username||u.password)throw Error('Canonical HTTPS PUBLIC_ORIGIN required');
  const redirectList=(env.OAUTH_ALLOWED_REDIRECT_URIS??'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!redirectList.length||redirectList.length>32)throw Error('Exact redirect allowlist required');
  for(const s of redirectList){
    const r=new URL(s);
    if(r.protocol!=='https:'||r.href!==s||r.username||r.password||r.hash||s.length>2048||['code','error','state','iss'].some(k=>r.searchParams.has(k)))throw Error('Invalid redirect allowlist');
  }
  const emails=(env.GOOGLE_ALLOWED_EMAILS??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  if(!emails.length||emails.length>128||emails.some(s=>!email.safeParse(s).success))throw Error('Explicit pilot email allowlist required');
  const clientId=env.GOOGLE_CLIENT_ID??'',clientSecret=env.GOOGLE_CLIENT_SECRET??'',key=env.OAUTH_SIGNING_KEY??'';
  if(!clientId||!clientSecret||!key)throw Error('Separate Google credentials and signing key required');
  return {origin,resource:origin+'/mcp',redirects:new Set(redirectList),google:{clientId,clientSecret,callback:origin+'/auth/google/callback',allowedEmails:new Set(emails)},key};
}
export type Config=ReturnType<typeof configuration>;
