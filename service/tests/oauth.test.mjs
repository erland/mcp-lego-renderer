import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,randomBytes,createHash} from 'node:crypto';
import {createServer,request} from 'node:http';
import pg from 'pg';
import {SignJWT,exportJWK,createRemoteJWKSet,decodeJwt} from 'jose';
import {migrate} from '../dist/migrations.js';
import {Repositories,owned} from '../dist/repositories.js';
import {AuthStore,assertAuthRole,hash,challenge} from '../dist/auth/store.js';
import {googleProvider,GOOGLE_ISSUER} from '../dist/auth/google.js';
import {configuration,redirectAllowed} from '../dist/auth/config.js';
import {Tokens} from '../dist/auth/tokens.js';
import {Settings} from '../dist/auth/settings.js';
import {oauthApp} from '../dist/auth/server.js';

const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL, dbUrl=process.env.TEST_DATABASE_URL,authUrl=process.env.TEST_AUTH_DATABASE_URL;
if(!adminUrl||!dbUrl||!authUrl)throw Error('Real PostgreSQL and separate auth role required');
const origin='https://lego.example.test', resource=origin+'/mcp', redirect='https://client.example.test/callback', redirect2='https://client.example.test/other';
const nonce=()=>randomBytes(32).toString('base64url');
function http(base,path,{method='GET',headers={},body}={}){
  return new Promise((resolve,reject)=>{
    const req=request(new URL(path,base),{method,headers},res=>{
      const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text:Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error',reject);req.setTimeout(15000,()=>req.destroy(Error('timeout')));
    req.end(body);
  });
}
const parse=r=>JSON.parse(r.text);
function cookie(r,name){
  const c=(r.headers['set-cookie']??[]).find(x=>x.startsWith(name+'=')&&!x.includes('Max-Age=0'));
  assert.ok(c,'cookie required');assert.match(c,/; Secure; HttpOnly; SameSite=Lax/);
  return c.split(';')[0];
}
function hidden(r,name){const m=r.text.match(new RegExp('name="'+name+'" value="([^"]+)"'));assert.ok(m,name);return m[1];}
test('DEV-006 real OAuth, PostgreSQL and simulated upstream OIDC',async t=>{
  const admin=new pg.Pool({connectionString:adminUrl,max:3});
  const db=new pg.Pool({connectionString:dbUrl,max:2});
  const authDb=new pg.Pool({connectionString:authUrl,max:4});
  let app,google;
  t.after(async()=>{if(app)await app.close();if(google)await new Promise(r=>google.close(r));await Promise.all([admin.end(),db.end(),authDb.end()]);});
  await migrate(admin);await assertAuthRole(authDb);await assert.rejects(assertAuthRole(admin));
  await assert.rejects(authDb.query('SELECT * FROM lego.models'),e=>e.code==='42501');
  await assert.rejects(db.query('SELECT * FROM lego_auth.identities'),e=>e.code==='42501');
  const signing=generateKeyPairSync('ed25519'),rsa=generateKeyPairSync('rsa',{modulusLength:2048}),badRsa=generateKeyPairSync('rsa',{modulusLength:2048});
  const publicJwk={...await exportJWK(rsa.publicKey),kid:'google-fixture',alg:'RS256',use:'sig'};
  const env={PUBLIC_ORIGIN:origin,OAUTH_ALLOWED_REDIRECT_URIS:redirect+','+redirect2,GOOGLE_ALLOWED_EMAILS:'alpha@example.test,bravo@example.test',GOOGLE_CLIENT_ID:'fixture-client',GOOGLE_CLIENT_SECRET:'fixture-secret',OAUTH_SIGNING_KEY:signing.privateKey.export({format:'der',type:'pkcs8'}).toString('base64')};
  const cfg=configuration(env);
  const codes=new Map();
  let providerCalls=0,mode='alpha';
  google=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://fixture');
      if(url.pathname==='/jwks'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({keys:[publicJwk]}));}
      if(url.pathname==='/authorize'){
        const p=url.searchParams;
        assert.equal(p.get('client_id'),cfg.google.clientId);
        assert.equal(p.get('redirect_uri'),cfg.google.callback);
        assert.equal(p.get('code_challenge_method'),'S256');
        assert.equal(p.get('scope'),'openid email');
        const code=nonce();codes.set(code,{nonce:p.get('nonce'),challenge:p.get('code_challenge'),mode});
        const u=new URL(cfg.google.callback);u.searchParams.set('code',code);u.searchParams.set('state',p.get('state'));
        res.writeHead(302,{location:u.href});return res.end();
      }
      if(url.pathname==='/token'){
        providerCalls++;
        let text='';for await(const chunk of req)text+=chunk;
        const p=new URLSearchParams(text),r=codes.get(p.get('code'));
        assert.ok(r);assert.equal(p.get('client_id'),cfg.google.clientId);assert.equal(p.get('client_secret'),cfg.google.clientSecret);
        assert.equal(p.get('redirect_uri'),cfg.google.callback);assert.equal(challenge(p.get('code_verifier')),r.challenge);
        codes.delete(p.get('code'));
        const subject=r.mode==='bravo'?'google-bravo':'google-alpha';
        const email=r.mode==='unlisted'?'nobody@example.test':r.mode==='bravo'?'bravo@example.test':'alpha@example.test';
        const now=Math.floor(Date.now()/1000);
        const jwt=await new SignJWT({nonce:r.mode==='bad-nonce'?nonce():r.nonce,email,email_verified:r.mode!=='unverified'})
          .setProtectedHeader({alg:'RS256',kid:'google-fixture'}).setIssuer(r.mode==='bad-issuer'?'https://other.example.test':GOOGLE_ISSUER)
          .setAudience(r.mode==='bad-aud'?'other-client':cfg.google.clientId).setSubject(subject).setIssuedAt(r.mode==='expired'?now-700:now)
          .setExpirationTime(r.mode==='expired'?now-600:now+300).sign(r.mode==='bad-signature'?badRsa.privateKey:rsa.privateKey);
        res.setHeader('content-type','application/json');return res.end(JSON.stringify({id_token:jwt,access_token:'not-stored-google-token'}));
      }
      res.writeHead(404);res.end();
    }catch{res.writeHead(400);res.end('fixture rejected');}
  });
  await new Promise(r=>google.listen(0,'127.0.0.1',r));
  const upstream='http://127.0.0.1:'+google.address().port;
  const provider=googleProvider(cfg.google,{authorize:upstream+'/authorize',token:upstream+'/token',keys:createRemoteJWKSet(new URL(upstream+'/jwks'))});
  const store=new AuthStore(authDb,true);await store.initializePolicy(cfg.google.allowedEmails,cfg.redirects);
  const tokens=await Tokens.create(store,origin,resource,cfg.key),settings=new Settings(db),repo=new Repositories(db);
  app=oauthApp(cfg,store,tokens,provider,settings,repo);
  let base=await app.listen({host:'127.0.0.1',port:0});
  function call(path,opts={}){return http(base,path,{...opts,headers:{host:new URL(origin).host,...opts.headers}});}
  function form(path,values,headers={}){return call(path,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(values).toString()});}
  function json(path,values,headers={}){return call(path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(values)});}
  let client,client2;
  await t.test('discovery and explicit client redirect allowlist',async()=>{
    assert.throws(()=>configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:'http://evil.example/'}));
    assert.throws(()=>configuration({...env,GOOGLE_ALLOWED_EMAILS:''}));
    const m=parse(await call('/.well-known/oauth-authorization-server'));
    assert.equal(m.issuer,origin);assert.deepEqual(m.code_challenge_methods_supported,['S256']);
    const p=parse(await call('/.well-known/oauth-protected-resource/mcp'));
    assert.equal(p.resource,resource);assert.deepEqual(p.authorization_servers,[origin]);
    assert.deepEqual(p.scopes_supported,['lego:read','lego:write']);
    const keys=parse(await call('/jwks')).keys;assert.equal(keys[0].alg,'EdDSA');assert.equal(keys[0].d,undefined);
    assert.equal((await json('/register',{redirect_uris:[redirect+'?unregistered=1']})).status,400);
    assert.equal((await json('/register',{redirect_uris:['https://evil.example.test/callback']})).status,400);
    assert.equal((await json('/register',{redirect_uris:[redirect],token_endpoint_auth_method:'client_secret_basic'})).status,400);
    const r=await json('/register',{redirect_uris:[redirect],token_endpoint_auth_method:'none'});
    assert.equal(r.status,201);client=parse(r).client_id;
    client2=parse(await json('/register',{redirect_uris:[redirect2]})).client_id;assert.notEqual(client,client2);
    assert.equal((await call('/healthz',{headers:{host:'evil.example.test'}})).status,403);
    assert.equal((await call('/jwks',{headers:{origin:'https://evil.example.test'}})).status,403);
  });
  function authorizeParams(over={}){
    const verifier=nonce(),state=nonce();
    return {verifier,state,params:{client_id:client,redirect_uri:redirect,response_type:'code',resource,scope:'lego:read lego:write',state,code_challenge:challenge(verifier),code_challenge_method:'S256',...over}};
  }
  async function begin(over={}){
    const a=authorizeParams(over);
    const r=await call('/authorize?'+new URLSearchParams(a.params));
    assert.equal(r.status,303,r.text);
    const flow=cookie(r,'__Host-lego-flow');
    const g=await http(upstream,r.headers.location);assert.equal(g.status,302,g.text);
    return {...a,flow,callback:new URL(g.headers.location).pathname+new URL(g.headers.location).search};
  }
  async function completeLogin(b){
    const r=await call(b.callback,{headers:{cookie:b.flow}});
    assert.equal(r.status,200,r.text);
    const session=cookie(r,'__Host-lego-session');
    return {...b,session,consent:hidden(r,'consent'),csrf:hidden(r,'csrf')};
  }
  async function approve(b,decision='allow'){
    const r=await form('/oauth/consent',{consent:b.consent,csrf:b.csrf,decision},{cookie:b.session,origin});
    assert.equal(r.status,303,r.text);
    const u=new URL(r.headers.location);
    assert.equal(u.origin,new URL(redirect).origin);assert.equal(u.searchParams.get('state'),b.state);
    assert.equal(u.searchParams.get('iss'),origin);
    return u.searchParams;
  }
  const exchange=(b,code,over={})=>form('/token',{grant_type:'authorization_code',client_id:client,redirect_uri:redirect,resource,code,code_verifier:b.verifier,...over});
  async function login(scope='lego:read lego:write',who='alpha'){
    mode=who;const b=await completeLogin(await begin({scope}));
    const code=(await approve(b)).get('code');
    const r=await exchange(b,code);assert.equal(r.status,200,r.text);
    return {...b,...parse(r)};
  }
  async function rpc(token,method='tools/list',params={}){
    return json('/mcp',{jsonrpc:'2.0',id:1,method,params},{accept:'application/json, text/event-stream',...(token?{authorization:'Bearer '+token}:{})});
  }
  function rpcBody(r){
    assert.equal(r.status,200,r.text);const line=r.text.split('\n').find(x=>x.startsWith('data:'));
    return JSON.parse(line?line.slice(5).trim():r.text);
  }
  async function tool(token,name,args={}){
    const r=rpcBody(await rpc(token,'tools/call',{name,arguments:args}));
    return {error:r.result.isError??false,data:JSON.parse(r.result.content[0].text)};
  }
  await t.test('PKCE and redirect/resource/scope validation, state browser binding, OIDC signature/claims',async()=>{
    for(const override of [{code_challenge_method:'plain'},{code_challenge:'short'},{resource:origin+'/other'},{redirect_uri:redirect2},{scope:'admin'}]){
      const b=authorizeParams(override);assert.equal((await call('/authorize?'+new URLSearchParams(b.params))).status,400);
    }
    const b=await begin();
    const before=providerCalls;
    assert.equal((await call(b.callback)).status,400);
    assert.equal((await call(b.callback,{headers:{cookie:'__Host-lego-flow='+nonce()}})).status,400);
    assert.equal(providerCalls,before);
    const bad=new URL(b.callback,origin);bad.searchParams.set('state',nonce());
    assert.equal((await call(bad.pathname+bad.search,{headers:{cookie:b.flow}})).status,400);
    const success=await completeLogin(b);
    assert.equal((await call(b.callback,{headers:{cookie:b.flow}})).status,400);
    const denial=await approve(success,'deny');assert.equal(denial.get('error'),'access_denied');assert.equal(denial.has('code'),false);
    for(const m of ['bad-nonce','bad-issuer','bad-aud','expired','bad-signature','unverified','unlisted']){
      mode=m;const f=await begin();const r=await call(f.callback,{headers:{cookie:f.flow}});assert.equal(r.status,401,m+':'+r.text);
      assert.equal((r.headers['set-cookie']??[]).some(c=>c.startsWith('__Host-lego-session=')),false);
    }
    mode='alpha';
    const exp=await begin();
    await admin.query("UPDATE lego_auth.flows SET expires_at=now()-interval '1 second' WHERE browser_hash=$1",[hash(exp.flow.split('=')[1])]);
    assert.equal((await call(exp.callback,{headers:{cookie:exp.flow}})).status,400);
  });
  let alpha,bravo,ownerA,ownerB;
  await t.test('explicit consent, one-use code, hashed storage and JWT verification',async()=>{
    const b=await completeLogin(await begin());
    assert.equal((await form('/oauth/consent',{consent:b.consent,csrf:'wrong',decision:'allow'},{cookie:b.session,origin})).status,403);
    assert.equal((await form('/oauth/consent',{consent:b.consent,csrf:b.csrf,decision:'allow'},{cookie:b.session})).status,403);
    const code=(await approve(b)).get('code');
    assert.equal((await approveReplay(b)).status,400);
    assert.equal((await exchange(b,code,{code_verifier:nonce()})).status,400);
    assert.equal((await exchange(b,code,{client_id:client2,redirect_uri:redirect2})).status,400);
    assert.equal((await exchange(b,code,{resource:origin+'/other'})).status,400);
    assert.equal((await exchange(b,code,{redirect_uri:redirect2})).status,400);
    assert.equal((await authDb.query('SELECT token_hash FROM lego_auth.codes WHERE token_hash=$1',[hash(code)])).rowCount,1);
    const response=await exchange(b,code);assert.equal(response.status,200,response.text);
    alpha={...b,...parse(response)};
    assert.equal((await exchange(b,code)).status,400);
    const p=decodeJwt(alpha.access_token);ownerA=p.sub;assert.equal(p.iss,origin);assert.equal(p.aud,resource);assert.equal(p.scope,'lego:read lego:write');
    assert.ok(p.exp-p.iat<=900);assert.equal((await authDb.query('SELECT token_hash FROM lego_auth.refresh WHERE token_hash=$1',[hash(alpha.refresh_token)])).rowCount,1);
    assert.equal((await authDb.query('SELECT token_hash FROM lego_auth.refresh WHERE token_hash=$1',[alpha.refresh_token])).rowCount,0);
    const unauthorized=await rpc(null);assert.equal(unauthorized.status,401);assert.match(unauthorized.headers['www-authenticate'],/resource_metadata=/);
    const signed=async(changes={},key=signing.privateKey)=>new SignJWT({...p,...changes}).setProtectedHeader({alg:'EdDSA',kid:tokens.jwk.kid,typ:'at+jwt'}).sign(key);
    for(const changes of [{iss:'https://other.example.test'},{aud:origin},{exp:1},{sub:randomUUID()},{scope:'lego:read'},{grant_id:randomUUID()}]){
      assert.equal((await rpc(await signed(changes))).status,401);
    }
    assert.equal((await rpc(await signed({},generateKeyPairSync('ed25519').privateKey))).status,401);
    const expired=await completeLogin(await begin());const ec=(await approve(expired)).get('code');
    await admin.query("UPDATE lego_auth.codes SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[hash(ec)]);
    assert.equal((await exchange(expired,ec)).status,400);
  });
  function approveReplay(b){return form('/oauth/consent',{consent:b.consent,csrf:b.csrf,decision:'allow'},{cookie:b.session,origin});}
  await t.test('real OAuth bearer MCP and stable private owner mapping',async()=>{
    bravo=await login('lego:read','bravo');ownerB=decodeJwt(bravo.access_token).sub;assert.notEqual(ownerA,ownerB);
    const again=await login('lego:read','alpha');assert.equal(decodeJwt(again.access_token).sub,ownerA);
    const m=await repo.createModel(ownerA,{name:'Alpha private model',sourceSha256:'a'.repeat(64),sourceBytes:4,validationStatus:'valid'});
    const n=await repo.createModel(ownerB,{name:'Bravo private model',sourceSha256:'b'.repeat(64),sourceBytes:4,validationStatus:'valid'});
    const init=rpcBody(await rpc(alpha.access_token,'initialize',{protocolVersion:'2025-03-26',capabilities:{},clientInfo:{name:'oauth-test',version:'1'}}));
    assert.equal(init.result.serverInfo.name,'mcp-lego-renderer');
    const discovered=rpcBody(await rpc(bravo.access_token)).result.tools;
    assert.deepEqual(discovered.map(x=>x.name).sort(),[
      'lego_check_renderer','lego_get_artifact','lego_get_job','lego_get_model',
      'lego_get_version','lego_list_models','lego_list_versions'
    ]);
    assert.ok(discovered.every(x=>x.annotations.readOnlyHint===true));
    assert.equal((await tool(alpha.access_token,'lego_get_version',{versionId:m.id})).data.modelId,m.logicalModelId);
    assert.equal((await tool(bravo.access_token,'lego_get_version',{versionId:m.id})).data.code,'NOT_FOUND');
    assert.equal((await tool(bravo.access_token,'lego_list_versions',{modelId:m.logicalModelId})).data.code,'NOT_FOUND');
    assert.equal((await tool(bravo.access_token,'lego_list_versions',{modelId:n.logicalModelId})).data.versions[0].versionId,n.id);
    assert.equal((await tool(alpha.access_token,'lego_get_model',{modelId:m.logicalModelId})).data.name,'Alpha private model');
    assert.equal((await tool(bravo.access_token,'lego_get_model',{modelId:n.logicalModelId})).data.name,'Bravo private model');
    const foreign=await tool(bravo.access_token,'lego_get_model',{modelId:m.logicalModelId});
    assert.deepEqual(foreign,await tool(bravo.access_token,'lego_get_model',{modelId:randomUUID()}));
    assert.deepEqual(foreign,{error:true,data:{code:'NOT_FOUND'}});
    const write=await login('lego:write','alpha');const r=await rpc(write.access_token);assert.equal(r.status,403);assert.match(r.headers['www-authenticate'],/insufficient_scope/);
  });
  await t.test('private settings: session only, CSRF, RLS, logout',async()=>{
    const a=await call('/settings',{headers:{cookie:alpha.session}});assert.equal(a.status,200);const csrfA=hidden(a,'csrf');
    const b=await call('/settings',{headers:{cookie:bravo.session}});const csrfB=hidden(b,'csrf');
    const values={width:'512',height:'512',view:'top',csrf:csrfA};
    assert.equal((await form('/settings',values,{cookie:bravo.session,origin})).status,403);
    assert.equal((await form('/settings',values,{cookie:alpha.session})).status,403);
    assert.equal((await form('/settings',{...values,owner_id:ownerB},{cookie:alpha.session,origin})).status,400);
    assert.equal((await form('/settings',{...values,width:'3000'},{cookie:alpha.session,origin})).status,400);
    assert.equal((await form('/settings',values,{cookie:alpha.session,origin})).status,303);
    assert.deepEqual(await settings.get(ownerA),{width:512,height:512,view:'top'});
    assert.deepEqual(await settings.get(ownerB),{width:1000,height:800,view:'iso'});
    assert.equal((await db.query('SELECT * FROM lego.settings')).rowCount,0);
    await assert.rejects(owned(db,ownerB,c=>c.query("INSERT INTO lego.settings VALUES($1,128,128,'iso')",[ownerA])),e=>e.code==='42501');
    assert.equal((await form('/settings/logout',{csrf:csrfB},{cookie:bravo.session,origin})).status,303);
    assert.match((await call('/settings',{headers:{cookie:bravo.session}})).text,/Sign in with Google/);
    assert.equal((await form('/settings',{...values,csrf:csrfB},{cookie:bravo.session,origin})).status,403);
  });
  await t.test('refresh rotation, wrong client/resource/scope, family revocation and concurrent replay',async()=>{
    const refresh=(token,over={})=>form('/token',{grant_type:'refresh_token',client_id:client,resource,refresh_token:token,...over});
    assert.equal((await refresh(alpha.refresh_token,{client_id:client2})).status,400);
    assert.equal((await refresh(alpha.refresh_token,{resource:origin+'/other'})).status,400);
    assert.equal((await refresh(alpha.refresh_token,{scope:'lego:read'})).status,400);
    const rotated=await refresh(alpha.refresh_token);assert.equal(rotated.status,200,rotated.text);
    const r=parse(rotated);assert.notEqual(r.refresh_token,alpha.refresh_token);
    assert.equal((await rpc(r.access_token)).status,200);
    assert.equal((await refresh(alpha.refresh_token)).status,400);
    assert.equal((await rpc(r.access_token)).status,401);assert.equal((await refresh(r.refresh_token)).status,400);
    assert.equal((await rpc(bravo.access_token)).status,200);
    const another=await login('lego:read','alpha');
    const pair=await Promise.all([refresh(another.refresh_token),refresh(another.refresh_token)]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,400]);
    const winner=parse(pair.find(x=>x.status===200));assert.equal((await rpc(winner.access_token)).status,401);
    const revoked=await login('lego:read','bravo');
    assert.equal((await form('/revoke',{client_id:client,token:revoked.refresh_token})).status,200);
    assert.equal((await rpc(revoked.access_token)).status,401);
    assert.equal((await refresh(revoked.refresh_token)).status,400);
    const expired=await login('lego:read','bravo');
    await admin.query("UPDATE lego_auth.grants SET expires_at=now()-interval '1 second' WHERE id=$1",[decodeJwt(expired.access_token).grant_id]);
    assert.equal((await rpc(expired.access_token)).status,401);assert.equal((await refresh(expired.refresh_token)).status,400);
  });
  await t.test('origin rules accept only canonical safe HTTPS URIs; exact rules remain exact',async()=>{
    const rules=configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:'https://chatgpt.com,'+redirect}).redirects;
    for(const u of ['https://chatgpt.com/connector_platform_oauth_redirect','https://chatgpt.com/callback?id=1',redirect])
      assert.equal(redirectAllowed(rules,u),true,u);
    for(const u of ['https://chatgpt.com','http://chatgpt.com/callback','https://chatgpt.com.evil.example/callback',
      'https://sub.chatgpt.com/callback','https://chatgpt.com:8443/callback','https://chatgpt.com:443/callback',
      'https://CHATGPT.com/callback','https://evil.example/callback','https://chatgpt.com@evil.example/callback',
      'https://user@chatgpt.com/callback','https://chatgpt.com/callback#','https://chatgpt.com/callback#x',
      'https://chatgpt.com/callback?code=x','https://chatgpt.com/callback?%73tate=x','https://chatgpt.com/callback?iss=x',
      'https://chatgpt.com/callback?error=x','https://chatgpt.com/a/../callback','https://chatgpt.com\\callback',
      'https://chatgpt.com/callback\n','https://chatgpt.com/*',redirect2])
      assert.equal(redirectAllowed(rules,u),false,u);
    for(const rule of ['https://*.chatgpt.com','https://chatgpt.com/*','http://chatgpt.com','https://user@chatgpt.com',
      'https://chatgpt.com/#','https://chatgpt.com/?state=x','https://CHATGPT.com','https://chatgpt.com:443'])
      assert.throws(()=>configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:rule}),undefined,rule);
    const rootOnly=configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:'https://chatgpt.com/'}).redirects;
    assert.equal(redirectAllowed(rootOnly,'https://chatgpt.com/'),true);
    assert.equal(redirectAllowed(rootOnly,'https://chatgpt.com/callback'),false);
  });
  await t.test('changed allowlist revokes cookies, grants, pending codes and old replicas; same policy preserves sessions',async()=>{
    // New HTTP instance starts with a fresh pilot rate counter, same policy/database.
    await app.close();app=oauthApp(cfg,store,tokens,provider,settings,repo);
    base=await app.listen({host:'127.0.0.1',port:0});
    const a=await login('lego:read','alpha'),b=await login('lego:read','bravo');
    const pending=await completeLogin(await begin()),code=(await approve(pending)).get('code');
    const consent=await completeLogin(await begin()),flow=await begin();
    const same=new AuthStore(authDb,true);
    await same.initializePolicy(new Set([...cfg.google.allowedEmails].reverse()),new Set([...cfg.redirects].reverse()));
    assert.equal(await same.policyCurrent(),true);
    assert.equal((await rpc(a.access_token)).status,200);
    assert.equal((await call('/settings',{headers:{cookie:b.session}})).status,200);
    const narrowed=new AuthStore(authDb,true);
    await narrowed.initializePolicy(new Set(['alpha@example.test']),cfg.redirects);
    assert.equal(await store.policyCurrent(),false);
    assert.equal(await narrowed.policyCurrent(),true);
    assert.equal(await same.policyCurrent(),false);
    for(const x of [a,b]){
      assert.equal((await rpc(x.access_token)).status,401);
      assert.match((await call('/settings',{headers:{cookie:x.session}})).text,/Sign in with Google/);
      const refreshed=await form('/token',{grant_type:'refresh_token',client_id:client,resource,refresh_token:x.refresh_token});
      assert.equal(refreshed.status,400);
      assert.equal(await narrowed.rotate(x.refresh_token,client,resource),null);
    }
    assert.equal((await exchange(pending,code)).status,400);
    assert.equal(await narrowed.exchange(code,client,redirect,challenge(pending.verifier),resource),null);
    assert.equal((await approveReplay(consent)).status,403);
    assert.equal((await call(flow.callback,{headers:{cookie:flow.flow}})).status,400);
    await assert.rejects(store.login(GOOGLE_ISSUER,'google-alpha',null),/Authorization policy changed/);
    // Restart with narrowed policy and actual mocked OIDC over HTTP.
    const limited=configuration({...env,GOOGLE_ALLOWED_EMAILS:'alpha@example.test'});
    const limitedProvider=googleProvider(limited.google,{authorize:upstream+'/authorize',token:upstream+'/token',keys:createRemoteJWKSet(new URL(upstream+'/jwks'))});
    const limitedTokens=await Tokens.create(narrowed,origin,resource,cfg.key);
    await app.close();app=oauthApp(limited,narrowed,limitedTokens,limitedProvider,settings,repo);
    base=await app.listen({host:'127.0.0.1',port:0});
    mode='bravo';const denied=await begin();
    assert.equal((await call(denied.callback,{headers:{cookie:denied.flow}})).status,401);
    const newSession=await login('lego:read','alpha');
    assert.equal(decodeJwt(newSession.access_token).sub,ownerA);
    assert.equal((await rpc(newSession.access_token)).status,200);
    const newCookie=newSession.session.split('=')[1];
    assert.equal(await narrowed.session(newCookie),ownerA);
    assert.equal(await store.session(newCookie),undefined);
    // Re-adding an address must not make old credentials or stale instances valid.
    const readded=new AuthStore(authDb,true);
    await readded.initializePolicy(cfg.google.allowedEmails,cfg.redirects);
    assert.equal(await store.policyCurrent(),false);
    assert.equal(await narrowed.policyCurrent(),false);
    assert.equal(await readded.session(newCookie),undefined);
    assert.equal(await readded.rotate(b.refresh_token,client,resource),null);
    const relogin=await readded.login(GOOGLE_ISSUER,'google-bravo',null);
    assert.equal(relogin.owner,ownerB);
    assert.equal(await readded.session(relogin.session),ownerB);
    assert.equal((await authDb.query('SELECT count(*)::int AS n FROM lego_auth.policy')).rows[0].n,1);
  });

  await t.test('origin registration retains exact client/code binding and policy revocation',async()=>{
    // Use real DB and HTTP, preserve the existing fixtures and exact callback tests.
    const expanded=configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:'https://client.example.test'});
    const expandedStore=new AuthStore(authDb,true);
    await expandedStore.initializePolicy(expanded.google.allowedEmails,expanded.redirects);
    const expandedTokens=await Tokens.create(expandedStore,origin,resource,cfg.key);
    await app.close();app=oauthApp(expanded,expandedStore,expandedTokens,provider,settings,repo);
    base=await app.listen({host:'127.0.0.1',port:0});
    const sameOriginUnregistered='https://client.example.test/not-registered';
    const queryCallback=redirect+'?connector=1';
    const registration=await json('/register',{redirect_uris:[redirect,queryCallback]});
    assert.equal(registration.status,201,registration.text);
    client=parse(registration).client_id;
    assert.deepEqual(parse(registration).redirect_uris,[redirect,queryCallback]);
    assert.deepEqual((await expandedStore.client(client)).redirect_uris,[redirect,queryCallback]);
    for(const bad of ['https://client.example.test.evil.example/callback','https://client.example.test:8443/callback',
      'https://user@client.example.test/callback','https://client.example.test/callback?state=x',
      'https://client.example.test/callback#x','http://client.example.test/callback','https://client.example.test/*'])
      assert.equal((await json('/register',{redirect_uris:[redirect,bad]})).status,400,bad);
    const wrong=authorizeParams({redirect_uri:sameOriginUnregistered});
    assert.equal((await call('/authorize?'+new URLSearchParams(wrong.params))).status,400);
    mode='alpha';
    const pending=await completeLogin(await begin()),code=(await approve(pending)).get('code');
    // Even another registered URI on the same origin cannot exchange this code.
    assert.equal((await exchange(pending,code,{redirect_uri:queryCallback})).status,400);
    assert.equal((await exchange(pending,code,{redirect_uri:sameOriginUnregistered})).status,400);
    assert.equal((await exchange(pending,code,{code_verifier:nonce()})).status,400);
    const success=await exchange(pending,code);assert.equal(success.status,200,success.text);
    const issued=parse(success);
    const oldFlow=await begin();
    const oldConsent=await completeLogin(await begin());
    const codePending=await completeLogin(await begin()),oldCode=(await approve(codePending)).get('code');
    // Restrict the same origin to a single exact URI. Previously issued
    // sessions, grants, pending codes and flows must all become unusable.
    const exact=configuration({...env,OAUTH_ALLOWED_REDIRECT_URIS:redirect});
    const exactStore=new AuthStore(authDb,true);
    await exactStore.initializePolicy(exact.google.allowedEmails,exact.redirects);
    assert.equal(await expandedStore.policyCurrent(),false);
    assert.equal(await exactStore.policyCurrent(),true);
    assert.equal((await rpc(issued.access_token)).status,401);
    assert.equal(await exactStore.rotate(issued.refresh_token,client,resource),null);
    assert.equal(await exactStore.session(pending.session.split('=')[1]),undefined);
    assert.equal(await exactStore.exchange(oldCode,client,redirect,challenge(codePending.verifier),resource),null);
    assert.equal((await approveReplay(oldConsent)).status,403);
    assert.equal((await call(oldFlow.callback,{headers:{cookie:oldFlow.flow}})).status,400);
    const exactTokens=await Tokens.create(exactStore,origin,resource,cfg.key);
    await app.close();app=oauthApp(exact,exactStore,exactTokens,provider,settings,repo);
    base=await app.listen({host:'127.0.0.1',port:0});
    assert.equal((await json('/register',{redirect_uris:[queryCallback]})).status,400);
    const noLongerAllowed=authorizeParams({redirect_uri:queryCallback});
    assert.equal((await call('/authorize?'+new URLSearchParams(noLongerAllowed.params))).status,400);
    const fresh=await login('lego:read','alpha');
    assert.equal((await rpc(fresh.access_token)).status,200);
    // Expanding again must not resurrect old grants or sessions.
    const expandedAgain=new AuthStore(authDb,true);
    await expandedAgain.initializePolicy(expanded.google.allowedEmails,expanded.redirects);
    assert.equal(await expandedStore.policyCurrent(),false);
    assert.equal(await exactStore.policyCurrent(),false);
    assert.equal(await expandedAgain.rotate(issued.refresh_token,client,resource),null);
    assert.equal(await expandedAgain.session(pending.session.split('=')[1]),undefined);
  });

});
