import Fastify,{type FastifyRequest,type FastifyReply} from 'fastify';
import {timingSafeEqual,randomUUID} from 'node:crypto';
import type {Lifecycle} from '../jobs/lifecycle.js';
import {RepoError} from '../repositories.js';
import {FileError} from '../files/errors.js';
import {z} from 'zod';
import {mountMcp} from '../app.js';
import type {Repositories} from '../repositories.js';
import {AuthStore,challenge,hash,opaquePattern,type Authorization,type FlowRequest} from './store.js';
import {Tokens,normalizeScope,scopes} from './tokens.js';
import type {GoogleProvider} from './google.js';
import {redirectAllowed,type Config} from './config.js';
import {Settings} from './settings.js';
import type {Transfers} from '../files/transfer.js';
import {mountDownloads,downloadTarget} from '../files/routes.js';
import {SignedDownloads,mountSignedDownloads} from '../files/signed-download.js';
import {page,escape,browserHint,stylePolicy} from './web-ui.js';
import type {ModalAccounts} from '../modal/accounts.js';
import {ModalError} from '../modal/credentials.js';

const FLOW='__Host-lego-flow',SESSION='__Host-lego-session';
const cookie=(name:string,value:string,max:number)=>name+'='+value+'; Path=/; Max-Age='+max+'; Secure; HttpOnly; SameSite=Lax';
function readCookie(req:FastifyRequest,name:string){
  const v=(req.headers.cookie??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
  if(v.length!==1)return null;
  const token=v[0].slice(name.length+1);return opaquePattern.test(token)?token:null;
}
const csrf=(session:string)=>hash('lego-settings-csrf-v1:'+session);
function csrfOK(session:string,value:unknown){return typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)&&timingSafeEqual(Buffer.from(csrf(session)),Buffer.from(value));}
function scalar(v:unknown){return typeof v==='string'&&v.length<=4096?v:'';}
function fields(v:unknown):Record<string,unknown>{return v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};}
const error=(reply:FastifyReply,status:number,code:string)=>reply.code(status).send({error:code});
const clientId=z.string().regex(/^lego_[A-Za-z0-9_-]{43}$/);
const registerSchema=z.object({redirect_uris:z.array(z.string().max(2048)).min(1).max(8),token_endpoint_auth_method:z.literal('none').optional(),grant_types:z.array(z.enum(['authorization_code','refresh_token'])).optional(),response_types:z.array(z.literal('code')).optional()});
const verifierPattern=/^[A-Za-z0-9._~-]{43,128}$/;
// Fixed route names only. Never log req.url, query, headers, body, session,
// identity, upstream error messages or any credentials.
const diagnosticRoutes=new Set(['/','/download/version/:id','/download/artifact/:id','/download/signed','/healthz','/readyz','/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource','/.well-known/oauth-authorization-server','/jwks',
  '/register','/authorize','/settings/login','/auth/google/callback','/oauth/consent',
  '/token','/revoke','/settings','/settings/logout','/settings/modal',
  '/settings/modal/connect','/settings/modal/test','/settings/modal/disconnect',
  '/portal','/portal/upload','/portal/render','/portal/instructions','/portal/cancel',
  '/portal/delete-model','/portal/delete-artifact','/mcp']);
const routeLabel=(req:FastifyRequest)=>diagnosticRoutes.has(req.routeOptions.url??'')?req.routeOptions.url:'other';
const methodLabel=(req:FastifyRequest)=>['GET','POST','DELETE','HEAD','OPTIONS'].includes(req.method)?req.method:'other';
function diagnostic(event:string,fields:Record<string,string|number>){
  console.info(JSON.stringify({event,...fields}));
}
function denied(req:FastifyRequest,reply:FastifyReply,reason:'host'|'origin_null'|'origin_mismatch'|'origin_missing'|'session'|'csrf'){
  diagnostic('http_denied',{method:methodLabel(req),route:routeLabel(req)??'other',reason});
  return error(reply,403,'forbidden');
}
export function oauthApp(config:Config,store:AuthStore,tokens:Tokens,provider:GoogleProvider,settings:Settings,repo:Repositories,files?:Transfers,modal?:ModalAccounts,lifecycle?:Lifecycle,ready?:()=>Promise<void>){
  const app=Fastify({logger:false,trustProxy:false,bodyLimit:256*1024,requestTimeout:15000});
  const host=new URL(config.origin).host;
  const metadata=config.origin+'/.well-known/oauth-protected-resource/mcp';
  const consentOrigins=[...new Set([...config.redirects].map(u=>new URL(u).origin))].join(' ');
  app.addContentTypeParser('application/x-www-form-urlencoded',{parseAs:'string',bodyLimit:16384},(_req,body,done)=>{
    const params=new URLSearchParams(body as string);
    const out:Record<string,string>=Object.create(null);
    for(const [k,v] of params){if(Object.hasOwn(out,k)){done(Error('Duplicate form parameter'),undefined);return;}out[k]=v;}
    done(null,out);
  });
  app.setErrorHandler((e,_req,reply)=>{
    const c=typeof e==='object'&&e!==null&&'statusCode' in e?e.statusCode:undefined;
    return error(reply,c===413?413:c===415?415:400,'invalid_request');
  });
  app.addHook('onRequest',async(req,reply)=>{
    reply.header('Cache-Control','no-store').header('Pragma','no-cache').header('Referrer-Policy','no-referrer')
      .header('X-Content-Type-Options','nosniff').header('Content-Security-Policy',"default-src 'none'; style-src "+stylePolicy+"; form-action 'self' "+consentOrigins+"; frame-ancestors 'none'; base-uri 'none'");
    if(req.headers.host!==host)return denied(req,reply,'host');
    if(req.headers.origin!==undefined&&req.headers.origin!==config.origin)
      return denied(req,reply,req.headers.origin==='null'?'origin_null':'origin_mismatch');
    const route=routeLabel(req);
    if(req.method==='POST'&&route?.startsWith('/settings/modal/'))
      diagnostic('modal_http_received',{route});
  });
  app.addHook('onResponse',async(req,reply)=>{
    const route=routeLabel(req)??'other';
    // Frequent successful health probes need not fill the logs.
    if((route==='/healthz'||route==='/readyz')&&reply.statusCode===200)return;
    diagnostic('http_response',{method:methodLabel(req),route,status:reply.statusCode,durationMs:Math.round(reply.elapsedTime)});
  });
  // Small single-replica rate guard for pilot; persistent caps in store are additional.
  let minute=0,count=0;
  app.addHook('preHandler',async(req,reply)=>{
    if(!['/register','/authorize','/settings/login','/auth/google/callback','/oauth/consent','/token','/revoke'].includes(req.routeOptions.url??''))return;
    const m=Math.floor(Date.now()/60000);if(m!==minute){minute=m;count=0;}
    if(++count>120)return error(reply,429,'temporarily_unavailable');
  });
  app.get('/healthz',async()=>({status:'ok',mode:'oauth',renderer:'not_checked'}));
  app.get('/readyz',async(_req,reply)=>{
    if(!ready)return reply.code(503).send({status:'not_ready'});
    try{await ready();return {status:'ready'};}
    catch{return reply.code(503).send({status:'not_ready'});}
  });
  const resourceMetadata=()=>({resource:config.resource,authorization_servers:[config.origin],scopes_supported:[...scopes],bearer_methods_supported:['header']});
  app.get('/.well-known/oauth-protected-resource/mcp',resourceMetadata);
  app.get('/.well-known/oauth-protected-resource',resourceMetadata);
  app.get('/.well-known/oauth-authorization-server',async()=>({issuer:config.origin,authorization_endpoint:config.origin+'/authorize',token_endpoint:config.origin+'/token',registration_endpoint:config.origin+'/register',revocation_endpoint:config.origin+'/revoke',jwks_uri:config.origin+'/jwks',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],revocation_endpoint_auth_methods_supported:['none'],scopes_supported:[...scopes],authorization_response_iss_parameter_supported:true}));
  app.get('/jwks',async()=>({keys:[tokens.jwk]}));
  app.post('/register',async(req,reply)=>{
    const r=registerSchema.safeParse(req.body);
    if(!r.success||r.data.redirect_uris.some(u=>!redirectAllowed(config.redirects,u)))return error(reply,400,'invalid_redirect_uri');
    const uris=[...new Set(r.data.redirect_uris)];
    const id=await store.register(uris);if(!id)return error(reply,429,'temporarily_unavailable');
    return reply.code(201).send({client_id:id,redirect_uris:uris,token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code']});
  });
  async function begin(reply:FastifyReply,request:FlowRequest){
    const f=await store.startFlow(request);
    reply.header('Set-Cookie',cookie(FLOW,f.browser,600));
    return reply.redirect(provider.authorization(f.state,f.nonce,f.verifier),303);
  }
  app.get('/authorize',async(req,reply)=>{
    const q=fields(req.query);
    const id=scalar(q.client_id),redirect=scalar(q.redirect_uri),state=scalar(q.state),pkce=scalar(q.code_challenge),scope=normalizeScope(scalar(q.scope));
    if(!clientId.safeParse(id).success||!redirectAllowed(config.redirects,redirect)||q.response_type!=='code'||q.code_challenge_method!=='S256'||!opaquePattern.test(pkce)||q.resource!==config.resource||!scope||!state||state.length>512)return error(reply,400,'invalid_request');
    const c=await store.client(id);
    if(!c||!c.redirect_uris.includes(redirect))return error(reply,400,'invalid_client');
    return begin(reply,{client_id:id,redirect_uri:redirect,challenge:pkce,scope,resource:config.resource,state});
  });
  app.get('/settings/login',async(req,reply)=>{
    const q=fields(req.query);
    if(Object.keys(q).some(k=>k!=='download'))return error(reply,400,'invalid_request');
    if(q.download===undefined)return begin(reply,null);
    const target=downloadTarget(q.download);
    if(!files||!target)return error(reply,400,'invalid_request');
    return begin(reply,{downloadPath:target});
  });
  app.get('/auth/google/callback',async(req,reply)=>{
    const q=fields(req.query),state=scalar(q.state),code=scalar(q.code),browser=readCookie(req,FLOW);
    if(!browser||!opaquePattern.test(state)||!code||q.error!==undefined)return error(reply,400,'invalid_request');
    const f=await store.consumeFlow(state,browser);
    if(!f)return error(reply,400,'invalid_request');
    reply.header('Set-Cookie',cookie(FLOW,'',0));
    let identity;
    try{identity=await provider.identity(code,f.nonce,f.upstream_verifier);}
    catch{return error(reply,401,'login_failed');}
    const isDownload=f.request!==null&&typeof f.request==='object'&&Object.hasOwn(f.request,'downloadPath');
    const target=isDownload?downloadTarget(f.request.downloadPath):null;
    if(isDownload&&(!files||!target))return error(reply,400,'invalid_request');
    const s=await store.login(identity.issuer,identity.subject,isDownload?null:f.request as Authorization|null);
    const old=readCookie(req,SESSION);if(old)await store.logout(old);
    reply.header('Set-Cookie',[cookie(FLOW,'',0),cookie(SESSION,s.session,28800)]);
    if(target)return reply.redirect(target+'?resume=1',303);
    if(!f.request)return reply.redirect('/settings',303);
    const a=f.request as Authorization;
    return reply.type('text/html').send(page(reply,'Authorize LEGO Renderer',
      '<p>Allow this MCP client to access your private LEGO data?</p><p>Redirect: '+escape(a.redirect_uri)+'</p><p>Scopes: '+escape(a.scope)+'</p><form method="post" action="/oauth/consent"><input type="hidden" name="consent" value="'+escape(s.consent)+'"><input type="hidden" name="csrf" value="'+csrf(s.session)+'"><button name="decision" value="allow">Allow</button> <button name="decision" value="deny">Deny</button></form>'));
  });
  async function browser(req:FastifyRequest){
    const token=readCookie(req,SESSION);if(!token)return null;
    const owner=await store.session(token);return owner?{owner,token}:null;
  }
  app.post('/oauth/consent',async(req,reply)=>{
    const b=await browser(req),q=fields(req.body);
    if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
    const id=scalar(q.consent);
    if(!opaquePattern.test(id)||!['allow','deny'].includes(scalar(q.decision)))return error(reply,400,'invalid_request');
    const result=await store.consent(id,b.token,b.owner,q.decision==='allow');
    if(!result||!redirectAllowed(config.redirects,result.req.redirect_uri))return error(reply,400,'invalid_request');
    const u=new URL(result.req.redirect_uri);
    u.searchParams.set('state',result.req.state);u.searchParams.set('iss',config.origin);
    if(result.code)u.searchParams.set('code',result.code);else u.searchParams.set('error','access_denied');
    return reply.redirect(u.href,303);
  });
  app.post('/token',async(req,reply)=>{
    if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return error(reply,400,'invalid_request');
    const q=fields(req.body),id=scalar(q.client_id);
    if(req.headers.authorization||q.client_secret!==undefined||!clientId.safeParse(id).success)return error(reply,400,'invalid_client');
    const registered=await store.client(id);
    if(!registered)return error(reply,400,'invalid_client');
    if(q.resource!==config.resource)return error(reply,400,'invalid_target');
    if(q.grant_type==='authorization_code'){
      const code=scalar(q.code),verifier=scalar(q.code_verifier),redirect=scalar(q.redirect_uri);
      if(!opaquePattern.test(code)||!verifierPattern.test(verifier)||!redirectAllowed(config.redirects,redirect)||!registered.redirect_uris.includes(redirect))return error(reply,400,'invalid_grant');
      const result=await store.exchange(code,id,redirect,challenge(verifier),config.resource);
      return result?reply.send(await tokens.issue(result)):error(reply,400,'invalid_grant');
    }
    if(q.grant_type==='refresh_token'){
      const refresh=scalar(q.refresh_token);
      if(!opaquePattern.test(refresh))return error(reply,400,'invalid_grant');
      const scope=q.scope===undefined?undefined:normalizeScope(scalar(q.scope));
      if(scope===null)return error(reply,400,'invalid_scope');
      const result=await store.rotate(refresh,id,config.resource,scope);
      return result?reply.send(await tokens.issue(result)):error(reply,400,'invalid_grant');
    }
    return error(reply,400,'unsupported_grant_type');
  });
  app.post('/revoke',async(req,reply)=>{
    const q=fields(req.body),id=scalar(q.client_id),token=scalar(q.token);
    if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')||req.headers.authorization||q.client_secret!==undefined||!clientId.safeParse(id).success||!await store.client(id))return error(reply,400,'invalid_client');
    if(opaquePattern.test(token))await store.revoke(token,id);
    return reply.code(200).send('');
  });
  app.get('/',async(req,reply)=>{
    const b=await browser(req);
    return reply.type('text/html').send(page(reply,'Your LEGO workspace',
      '<p>Store private LEGO models, inspect their status and request renders or building instructions when enabled.</p>'+
      (b?'<div class="cards">'+(lifecycle?'<a href="/portal">Models &amp; jobs<small>Manage models and results</small></a>':'')+'<a href="/settings">Preferences<small>Default canvas and view</small></a>'+(modal?'<a href="/settings/modal">Modal account<small>Personal credentials and status</small></a>':'')+'</div>':'<p><a class="primary" href="/settings/login">Sign in with Google</a></p>'+browserHint)));
  });
  app.get('/settings',async(req,reply)=>{
    const b=await browser(req);
    if(!b)return reply.type('text/html').send(page(reply,'Private settings','<p><a class="primary" href="/settings/login">Sign in with Google</a></p>'+browserHint));
    const p=await settings.get(b.owner),c=csrf(b.token);
    return reply.type('text/html').send(page(reply,'Private settings','<p>Rendering preferences.</p>'+(lifecycle?'<p><a href="/portal">Models and jobs</a></p>':'')+(modal?'<p><a href="/settings/modal">Personal Modal account</a></p>':'')+'<form method="post" action="/settings"><input type="hidden" name="csrf" value="'+c+'"><label>Width <input name="width" type="number" min="128" max="2048" value="'+escape(p.width)+'"></label> <label>Height <input name="height" type="number" min="128" max="2048" value="'+escape(p.height)+'"></label><label> View <select name="view">'+['iso','front','side','top'].map(v=>'<option value="'+v+'"'+(v===p.view?' selected':'')+'>'+v+'</option>').join('')+'</select></label><button>Save</button></form><form method="post" action="/settings/logout"><input type="hidden" name="csrf" value="'+c+'"><button>Sign out</button></form>'));
  });
  app.post('/settings',async(req,reply)=>{
    const b=await browser(req),q=fields(req.body);
    if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
    if(Object.keys(q).some(k=>!['csrf','width','height','view'].includes(k))||!/^\d{3,4}$/.test(scalar(q.width))||!/^\d{3,4}$/.test(scalar(q.height)))return error(reply,400,'invalid_request');
    await settings.set(b.owner,{width:Number(q.width),height:Number(q.height),view:q.view});
    return reply.redirect('/settings',303);
  });
  app.post('/settings/logout',async(req,reply)=>{
    const b=await browser(req),q=fields(req.body);
    if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
    await store.logout(b.token);reply.header('Set-Cookie',cookie(SESSION,'',0));
    return reply.redirect('/settings',303);
  });
  if(modal){
    app.get('/settings/modal',async(req,reply)=>{
      const b=await browser(req);
      if(!b)return reply.redirect('/settings',303);
      const s=await modal.status(b.owner),c=csrf(b.token);
      const hidden='<input type="hidden" name="csrf" value="'+c+'">';
      return reply.type('text/html').send(page(reply,'Personal Modal account',
        '<p class="notice">Status: '+escape(s.status)+'</p><p>Last successful verification: '+escape(s.verifiedAt??'Never')+'</p>'+
        '<p>Only your own Modal credentials are used. Verification reads account information and does not start compute. Render jobs will require a separate request.</p>'+
        '<form method="post" action="/settings/modal/connect" autocomplete="off">'+hidden+
        '<label>Token ID <input name="tokenId" type="password" maxlength="256" required autocomplete="off"></label> '+
        '<label>Token secret <input name="tokenSecret" type="password" maxlength="512" required autocomplete="new-password"></label><button>Verify and save</button></form>'+
        (s.connected?'<form method="post" action="/settings/modal/test">'+hidden+'<button>Verify again</button></form>'+
        '<form method="post" action="/settings/modal/disconnect">'+hidden+'<button>Disconnect</button></form>':'')+
        '<p><a href="/settings">Back to settings</a></p>'));
    });
    for(const action of ['connect','test','disconnect'] as const){
      app.post('/settings/modal/'+action,async(req,reply)=>{
        const b=await browser(req),q=fields(req.body);
        if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
        if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return error(reply,400,'invalid_request');
        const keys=action==='connect'?['csrf','tokenId','tokenSecret']:['csrf'];
        if(Object.keys(q).some(k=>!keys.includes(k)))return error(reply,400,'invalid_request');
        const start=performance.now();
        diagnostic('modal_action_started',{action});
        try{
          if(action==='connect')await modal.connect(b.owner,{tokenId:q.tokenId,tokenSecret:q.tokenSecret});
          else if(action==='test')await modal.retest(b.owner);
          else await modal.disconnect(b.owner);
          diagnostic('modal_action_finished',{action,outcome:'success',durationMs:Math.round(performance.now()-start)});
          return reply.redirect('/settings/modal',303);
        }catch(e){
          const code=e instanceof ModalError?e.code:'MODAL_OPERATION_FAILED';
          const status=code==='RESOURCE_LIMIT'?429:code==='MODAL_ACCOUNT_CONFLICT'?409:code==='MODAL_OPERATION_FAILED'?500:400;
          diagnostic('modal_action_finished',{action,outcome:code,durationMs:Math.round(performance.now()-start)});
          return reply.code(status).type('text/html').send(page(reply,'Modal account not updated','<p class="notice">'+escape(code)+'</p><p>The account action could not be completed. Check the credentials and try again, or consult the safe server diagnostics.</p><p><a href="/settings/modal">Return to account settings</a></p>'));
        }
      });
    }
  }
  if(lifecycle&&files){
    const hidden=(name:string,value:unknown)=>'<input type="hidden" name="'+name+'" value="'+escape(value)+'">';
    const form=(action:string,body:string)=>'<form method="post" action="/portal/'+action+'">'+body+'</form>';
    const link=(href:string,label:string)=>'<a href="'+escape(href)+'">'+escape(label)+'</a>';
    app.get('/portal',async(req,reply)=>{
      const b=await browser(req);if(!b)return reply.redirect('/settings',303);
      const q=fields(req.query),id=z.string().uuid().optional();
      const cursors=z.strictObject({modelCursor:id,jobCursor:id,artifactCursor:id}).safeParse(q);
      if(!cursors.success)return error(reply,400,'invalid_request');
      const [m,j,a,quota,preferences]=await Promise.all([repo.listModels(b.owner,cursors.data.modelCursor),lifecycle.listJobs(b.owner,cursors.data.jobCursor),lifecycle.listArtifacts(b.owner,cursors.data.artifactCursor),lifecycle.quota(b.owner),settings.get(b.owner)]);
      const c=hidden('csrf',csrf(b.token)),cost='<label><input type="checkbox" name="confirmCost" value="yes" required> I explicitly request this job and accept possible charges on my Modal account.</label>';
      const enqueue=(modelId:string,action:string,controls:string)=>form(action,c+hidden('modelId',modelId)+hidden('idempotencyKey',randomUUID())+controls+cost+' <button>Queue job</button>');
      const models=m.models.map(x=>'<li><strong>'+escape(x.name)+'</strong> ('+escape(x.id)+') '+link('/download/version/'+x.id,'Original MPD')+
        (lifecycle.admissionEnabled?enqueue(x.id,'render','<label>View <select name="view">'+['iso','front','side','top'].map(v=>'<option value="'+v+'"'+(v===preferences.view?' selected':'')+'>'+v+'</option>').join('')+'</select></label> <label>Width <input name="width" type="number" min="128" max="2048" required value="'+escape(preferences.width)+'"></label> <label>Height <input name="height" type="number" min="128" max="2048" required value="'+escape(preferences.height)+'"></label> <label>Step (optional, iso only) <input name="step" type="number" min="1" max="200"></label>')+enqueue(x.id,'instructions','<p>A4 building instructions</p>'):'')+
        form('delete-model',c+hidden('id',x.id)+'<label><input type="checkbox" required name="confirmDelete" value="yes"> Delete model and all results</label> <button>Delete</button>')+'</li>').join('');
      const jobs=j.jobs.map(x=>'<li>'+escape(x.id)+' · '+escape(x.kind)+' · '+escape(x.status)+' / '+escape(x.phase)+(x.safeError?' · '+escape(x.safeError):'')+(x.cancelRequested?' · Cancellation requested':'')+
        (['queued','running','needs_recovery'].includes(x.status)?form('cancel',c+hidden('id',x.id)+'<button>Request cancellation</button>'):'')+'</li>').join('');
      const artifacts=a.artifacts.map(x=>'<li>'+escape(x.fileName)+' · '+escape(x.bytes)+' bytes · '+escape(x.jobId)+' '+(x.downloadPath?link(x.downloadPath,'Download'):'Metadata only')+
        form('delete-artifact',c+hidden('id',x.id)+'<label><input type="checkbox" name="confirmDelete" value="yes" required> Delete result</label> <button>Delete</button>')+'</li>').join('');
      const next=(key:string,cursor:string|null)=>cursor?'<p>'+link('/portal?'+key+'='+cursor,'Next page')+'</p>':'';
      return reply.type('text/html').send(page(reply,'Private LEGO portal','<p>'+link('/settings','Settings')+' · '+link('/portal','Refresh')+'</p>'+
        '<p>Job admission: '+(quota.admissionEnabled?'enabled':'disabled')+'. Jobs may incur charges only when explicitly queued.</p><p>Models: '+quota.models+' · Versions: '+quota.versions+'/'+quota.limits.versions+' · Physical bytes: '+quota.physicalBytes+'/'+quota.limits.physicalBytes+' · Source bytes: '+quota.sourceBytes+'/'+quota.limits.sourceBytes+' · Result bytes: '+quota.artifactBytes+'/'+quota.limits.artifactBytes+' · Jobs in last 24h: '+quota.jobsLast24h+'/'+quota.limits.jobsPer24h+'</p><p>Retention: models, versions and results are kept until explicitly deleted; active and uncertain jobs protected. Idempotency receipts remain.</p>'+
        '<h2>Upload MPD/LDR text</h2>'+form('upload',c+'<label>Name <input name="name" maxlength="120" required></label><p><textarea name="text" rows="8" cols="60" maxlength="12000" required></textarea></p><button>Validate and save (no rendering)</button>')+
        '<h2>Models</h2><ul>'+models+'</ul>'+next('modelCursor',m.nextCursor)+'<h2>Jobs</h2><ul>'+jobs+'</ul>'+next('jobCursor',j.nextCursor)+'<h2>Results</h2><ul>'+artifacts+'</ul>'+next('artifactCursor',a.nextCursor)));
    });
    for(const action of ['upload','render','instructions','cancel','delete-model','delete-artifact'] as const){
      app.post('/portal/'+action,async(req,reply)=>{
        const b=await browser(req),q=fields(req.body);
        if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
        if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return error(reply,400,'invalid_request');
        const keys=action==='upload'?['name','text']:action==='render'?['modelId','idempotencyKey','view','width','height','step','confirmCost']:action==='instructions'?['modelId','idempotencyKey','confirmCost']:action==='cancel'?['id']:['id','confirmDelete'];
        if(Object.keys(q).some(k=>k!=='csrf'&&!keys.includes(k)))return error(reply,400,'invalid_request');
        try{
          let result;
          if(action==='upload')result=await files.upload(b.owner,{name:q.name,text:q.text});
          else if(action==='render'||action==='instructions'){
            if(q.confirmCost!=='yes')return error(reply,400,'explicit_cost_confirmation_required');
            const common={modelId:q.modelId,idempotencyKey:q.idempotencyKey,confirmCost:true};
            if(action==='render'){
              if(!/^\d{3,4}$/.test(scalar(q.width))||!/^\d{3,4}$/.test(scalar(q.height))||(q.step!==''&&q.step!==undefined&&!/^\d{1,3}$/.test(scalar(q.step))))return error(reply,400,'invalid_request');
              result=await lifecycle.queue(b.owner,'render',{...common,view:q.view,width:Number(q.width),height:Number(q.height),...(q.step?{step:Number(q.step)}:{})});
            }else result=await lifecycle.queue(b.owner,'instructions',{...common,pageSize:'A4'});
          }else if(action==='cancel')result=await lifecycle.cancel(b.owner,scalar(q.id));
          else{
            if(q.confirmDelete!=='yes')return error(reply,400,'explicit_delete_confirmation_required');
            result=action==='delete-model'?await lifecycle.deleteModel(b.owner,scalar(q.id)):await lifecycle.deleteArtifact(b.owner,scalar(q.id));
          }
          if(result===null)return error(reply,404,'NOT_FOUND');
          return reply.redirect('/portal',303);
        }catch(e){
          const code=e instanceof RepoError||e instanceof FileError||e instanceof ModalError?e.code:'DB_UNAVAILABLE';
          return error(reply,code==='NOT_FOUND'?404:code==='JOB_CONFLICT'?409:code==='RESOURCE_LIMIT'?429:400,code);
        }
      });
    }
  }
  const downloads=files?new SignedDownloads(config.origin,config.key,store,files):undefined;
  if(files)mountDownloads(app,files,async req=>(await browser(req))?.owner??null);
  if(downloads)mountSignedDownloads(app,downloads);
  mountMcp(app,repo,h=>tokens.authenticate(h),err=>'Bearer resource_metadata="'+metadata+'", error="'+err+'", scope="lego:read"',files,modal,lifecycle,downloads);
  return app;
}
