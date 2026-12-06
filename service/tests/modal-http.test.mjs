import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,generateKeyPairSync} from 'node:crypto';
import {request} from 'node:http';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {owned,Repositories} from '../dist/repositories.js';
import {AuthStore,opaque,challenge} from '../dist/auth/store.js';
import {Tokens} from '../dist/auth/tokens.js';
import {Settings} from '../dist/auth/settings.js';
import {configuration} from '../dist/auth/config.js';
import {oauthApp} from '../dist/auth/server.js';
import {CredentialCipher} from '../dist/modal/credentials.js';
import {ModalAccounts} from '../dist/modal/accounts.js';
const origin='https://lego.example.test',resource=origin+'/mcp',redirect='https://client.example.test/callback';
const adminUrl=process.env.TEST_MIGRATION_DATABASE_URL,dbUrl=process.env.TEST_DATABASE_URL,authUrl=process.env.TEST_AUTH_DATABASE_URL,modalUrl=process.env.TEST_MODAL_DATABASE_URL;
if(!adminUrl||!dbUrl||!authUrl||!modalUrl)throw Error('Real PostgreSQL and separate Modal role required');
test('DEV-008 private settings and read-only MCP status via real HTTP',async t=>{
  const admin=new pg.Pool({connectionString:adminUrl,max:2}),db=new pg.Pool({connectionString:dbUrl,max:2}),authDb=new pg.Pool({connectionString:authUrl,max:3}),modalDb=new pg.Pool({connectionString:modalUrl,max:2});
  let app;
  t.after(async()=>{if(app)await app.close();await Promise.all([admin.end(),db.end(),authDb.end(),modalDb.end()]);});
  await migrate(admin);
  let reject=false,checks=0,appExists=false,appCreates=0;
  const appModes=[];
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{checks++;if(reject)throw Error('Fixture rejection');},origin+'/settings/modal',async(_credentials,create)=>{appModes.push(create);if(reject||(!appExists&&!create))throw Error('private-app-error');if(!appExists){appExists=true;appCreates++;}});
  const store=new AuthStore(authDb),signing=generateKeyPairSync('ed25519');
  const cfg=configuration({PUBLIC_ORIGIN:origin,OAUTH_ALLOWED_REDIRECT_URIS:redirect,GOOGLE_ALLOWED_EMAILS:'test@example.test',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',OAUTH_SIGNING_KEY:signing.privateKey.export({format:'der',type:'pkcs8'}).toString('base64')});
  const tokens=await Tokens.create(store,origin,resource,cfg.key),client=await store.register([redirect]);
  async function identity(scope='lego:read lego:write'){
    const verifier=opaque(),r=await store.login('https://accounts.google.com','modal-fixture-'+randomUUID(),{client_id:client,redirect_uri:redirect,challenge:challenge(verifier),scope,resource,state:opaque()});
    const c=await store.consent(r.consent,r.session,r.owner,true);
    const grant=await store.exchange(c.code,client,redirect,challenge(verifier),resource);
    return {owner:r.owner,cookie:'__Host-lego-session='+r.session,token:(await tokens.issue(grant)).access_token};
  }
  const a=await identity(),b=await identity(),reader=await identity('lego:read');
  const provider={authorization(){throw Error('Not used');},async identity(){throw Error('Not used');}};
  app=oauthApp(cfg,store,tokens,provider,new Settings(db),new Repositories(db),undefined,accounts);
  const base=await app.listen({host:'127.0.0.1',port:0});
  function http(path,{method='GET',headers={},body}={}){
    return new Promise((ok,fail)=>{const req=request(new URL(path,base),{method,headers:{host:new URL(origin).host,...headers}},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,text:Buffer.concat(parts).toString()}));});req.on('error',fail);req.setTimeout(10000,()=>req.destroy(Error('timeout')));req.end(body);});
  }
  function form(path,input,headers={}){
    return http(path,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(input).toString()});
  }
  async function rpc(who,method,params={}){
    const r=await http('/mcp',{method:'POST',headers:{authorization:'Bearer '+who.token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    assert.equal(r.status,200);const line=r.text.split('\n').find(x=>x.startsWith('data:'));
    return {raw:r.text,json:JSON.parse(line?line.slice(5).trim():r.text)};
  }
  const fixture={tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()},page=await http('/settings/modal',{headers:{cookie:a.cookie}});
  assert.equal(page.status,200);assert.match(page.headers['cache-control'],/no-store/);
  assert.equal(page.headers['referrer-policy'],'strict-origin');
  assert.equal((await http('/healthz')).headers['referrer-policy'],'no-referrer');
  const csrf=page.text.match(/name="csrf" value="([^"]+)"/)[1];
  const input={csrf,...fixture},good={cookie:a.cookie,origin};
  assert.equal((await http('/settings/modal')).status,303);
  assert.equal((await http('/settings/modal',{headers:{authorization:'Bearer '+a.token}})).status,303);
  for(const headers of [{origin},{cookie:a.cookie},{cookie:b.cookie,origin},{cookie:a.cookie,origin:'https://evil.example'},{cookie:a.cookie,origin:'null'}]){
    assert.equal((await form('/settings/modal/connect',input,headers)).status,403);
  }
  assert.equal((await form('/settings/modal/connect',{...input,ownerId:b.owner},good)).status,400);
  assert.equal(checks,0);
  reject=true;
  const failed=await form('/settings/modal/connect',input,good);
  assert.equal(failed.status,400);assert.match(failed.text,/MODAL_VERIFICATION_FAILED/);
  assert.equal(failed.headers['referrer-policy'],'no-referrer');
  assert.ok(!failed.text.includes(fixture.tokenSecret)&&!failed.text.includes(fixture.tokenId));
  reject=false;
  assert.equal((await form('/settings/modal/connect',input,good)).status,303);
  const connected=await http('/settings/modal',{headers:{cookie:a.cookie}});
  assert.match(connected.text,/Status: verified/);assert.ok(!connected.text.includes(fixture.tokenId)&&!connected.text.includes(fixture.tokenSecret));
  const list=await rpc(a,'tools/list');
  const mt=list.json.result.tools.find(t=>t.name==='lego_modal_status');assert.ok(mt.annotations.readOnlyHint);
  assert.deepEqual(list.json.result.tools.filter(t=>t.name.includes('modal')).map(t=>t.name),['lego_modal_status','lego_check_modal_app','lego_ensure_modal_app']);
  assert.equal(list.json.result.tools.find(t=>t.name==='lego_ensure_modal_app').annotations.readOnlyHint,false);
  const status=async who=>{const r=await rpc(who,'tools/call',{name:'lego_modal_status',arguments:{}});assert.ok(!r.raw.includes(fixture.tokenId)&&!r.raw.includes(fixture.tokenSecret));return JSON.parse(r.json.result.content[0].text);};
  assert.equal((await status(a)).verified,true);assert.equal((await status(b)).connected,false);
  const checkApp=async who=>{const r=await rpc(who,'tools/call',{name:'lego_check_modal_app',arguments:{}});assert.ok(!r.raw.includes('private-app-error')&&!r.raw.includes(fixture.tokenSecret));return JSON.parse(r.json.result.content[0].text);};
  assert.equal((await checkApp(a)).code,'MODAL_APP_UNAVAILABLE');
  assert.equal(appCreates,0);
  const ensure=async(who,arguments_)=>rpc(who,'tools/call',{name:'lego_ensure_modal_app',arguments:arguments_});
  const before=appModes.length;
  assert.equal(JSON.parse((await ensure(reader,{confirmCreate:true})).json.result.content[0].text).code,'INSUFFICIENT_SCOPE');
  assert.equal(JSON.parse((await ensure(b,{confirmCreate:true})).json.result.content[0].text).code,'MODAL_NOT_CONNECTED');
  const unconfirmed=await ensure(a,{confirmCreate:false});
  assert.ok(unconfirmed.json.error||unconfirmed.json.result?.isError);
  assert.equal(appModes.length,before);
  const ready=JSON.parse((await ensure(a,{confirmCreate:true})).json.result.content[0].text);
  assert.equal(ready.appAccessible,true);assert.equal(ready.computeStarted,false);
  assert.equal(appCreates,1);
  assert.equal(JSON.parse((await ensure(a,{confirmCreate:true})).json.result.content[0].text).appAccessible,true);
  assert.equal(appCreates,1);
  assert.equal((await checkApp(a)).appAccessible,true);
  assert.equal((await checkApp(b)).code,'MODAL_NOT_CONNECTED');
  assert.deepEqual(appModes,[false,true,true,false]);
  reject=true;assert.equal((await checkApp(a)).code,'MODAL_APP_UNAVAILABLE');
  assert.equal((await status(a)).verified,true);reject=false;
  assert.equal((await form('/settings/modal/test',{csrf},good)).status,303);
  assert.equal((await form('/settings/modal/disconnect',{csrf},{cookie:b.cookie,origin})).status,403);
  assert.equal((await form('/settings/modal/disconnect',{csrf},good)).status,303);
  assert.equal((await status(a)).connected,false);
  assert.equal((await owned(db,a.owner,x=>x.query('SELECT id FROM lego.jobs'))).rowCount,0);
});
