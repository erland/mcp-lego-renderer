import Fastify,{type FastifyRequest,type FastifyReply} from 'fastify';
import {timingSafeEqual,randomUUID} from 'node:crypto';
import type {Lifecycle} from '../jobs/lifecycle.js';
import {RepoError,librarySort} from '../repositories.js';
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
import {mountDownloads,mountPreviews,downloadTarget} from '../files/routes.js';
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
const diagnosticRoutes=new Set(['/','/download/version/:id','/download/artifact/:id','/preview/version/:id','/preview/artifact/:id','/download/signed','/healthz','/readyz','/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource','/.well-known/oauth-authorization-server','/jwks',
  '/register','/authorize','/settings/login','/auth/google/callback','/oauth/consent',
  '/token','/revoke','/settings','/settings/logout','/settings/modal',
  '/settings/modal/connect','/settings/modal/test','/settings/modal/disconnect',
  '/portal','/portal/models/:id','/portal/jobs','/portal/upload','/portal/upload-version','/portal/rename-model','/portal/delete-version','/portal/render','/portal/instructions','/portal/cancel',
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
    reply.header('X-Robots-Tag','noindex, nofollow, noarchive');
    if(['/portal','/portal/models/:id'].includes(req.routeOptions.url??''))reply.header('Content-Security-Policy',"default-src 'none'; img-src 'self'; style-src "+stylePolicy+"; form-action 'self' "+consentOrigins+"; frame-ancestors 'none'; base-uri 'none'");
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
    if(!f.request)return reply.redirect(lifecycle&&files?'/portal':'/settings',303);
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
    if(b&&lifecycle&&files)return reply.redirect('/portal',303);
    return reply.type('text/html').send(page(reply,'Your LEGO workspace',
      '<p>Store private LEGO models, inspect their status and request renders or building instructions when enabled.</p>'+
      (b?'<div class="cards">'+(lifecycle?'<a href="/portal">Models<small>Manage models and versions</small></a>':'')+'<a href="/settings">Preferences<small>Default canvas and view</small></a>'+(modal?'<a href="/settings/modal">Modal account<small>Personal credentials and status</small></a>':'')+'</div>':'<p><a class="primary" href="/settings/login">Sign in with Google</a></p>'+browserHint)));
  });
  app.get('/settings',async(req,reply)=>{
    const b=await browser(req);
    if(!b)return reply.type('text/html').send(page(reply,'Private settings','<p><a class="primary" href="/settings/login">Sign in with Google</a></p>'+browserHint));
    const p=await settings.get(b.owner),c=csrf(b.token);
    return reply.type('text/html').send(page(reply,'Private settings','<p>Rendering preferences.</p>'+(lifecycle?'<p><a href="/portal">Models</a></p>':'')+(modal?'<p><a href="/settings/modal">Personal Modal account</a></p>':'')+'<form method="post" action="/settings"><input type="hidden" name="csrf" value="'+c+'"><label>Width <input name="width" type="number" min="128" max="2048" value="'+escape(p.width)+'"></label> <label>Height <input name="height" type="number" min="128" max="2048" value="'+escape(p.height)+'"></label><label> View <select name="view">'+['iso','front','side','top'].map(v=>'<option value="'+v+'"'+(v===p.view?' selected':'')+'>'+v+'</option>').join('')+'</select></label><button>Save</button></form><form method="post" action="/settings/logout"><input type="hidden" name="csrf" value="'+c+'"><button>Sign out</button></form>'));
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
    const date=(value:unknown)=>{
      const d=new Date(String(value));return Number.isFinite(d.getTime())?d.toISOString().slice(0,16).replace('T',' ')+' UTC':'Unknown';
    };
    const size=(n:number)=>n<1024?n+' B':n<1024*1024?(n/1024).toFixed(1)+' KiB':(n/(1024*1024)).toFixed(1)+' MiB';
    const modelPath=(modelId:string,versionId?:string)=>'/portal/models/'+modelId+(versionId?'?version='+versionId:'');
    const status=(value:unknown)=>({queued:'Queued',running:'Running',completed:'Completed',failed:'Failed',cancelled:'Cancelled',needs_recovery:'Needs recovery',valid:'Ready',pending:'Pending validation',invalid:'Invalid'} as Record<string,string>)[String(value)]??'Not generated';
    const statusLabel=(value:unknown)=>'<span class="status-text">'+escape(status(value))+'</span>';
    const previewPath=(kind:'version'|'artifact',id:string)=>'/preview/'+kind+'/'+id;
    const modelImage=(id:string|undefined|null)=>id?'<div class="model-preview"><img src="'+escape(previewPath('artifact',id))+'" alt="Saved model image (unavailable if verification fails)" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div>':'<div class="placeholder">No model image generated</div>';
    const counts=(v:any)=>Number.isInteger(v?.parts)&&Number.isInteger(v?.steps)?escape(v.parts)+' parts · '+escape(v.steps)+' steps':'Part and step counts unavailable';
    const pagination=(url:string,next:string|null)=>'<div class="pagination">'+link(url,'First page')+(next?link(next,'Next page'):'<span class="hint">End of list</span>')+'</div>';
    app.get('/portal',async(req,reply)=>{
      const b=await browser(req);if(!b)return reply.redirect('/settings',303);
      const q=z.strictObject({query:z.string().max(120).optional(),sort:librarySort.default('recent'),view:z.enum(['cards','list']).default('cards'),cursor:z.string().uuid().optional()}).safeParse(fields(req.query));
      if(!q.success)return error(reply,400,'invalid_request');
      const {query='',sort,view,cursor}=q.data;
      const url=(overrides:{view?:string;cursor?:string}={})=>'/portal?'+new URLSearchParams({query,sort,view:overrides.view??view,...(overrides.cursor?{cursor:overrides.cursor}:{})}).toString();
      try{
        const [m,quota]=await Promise.all([repo.listLibraryModels(b.owner,query,sort,cursor),lifecycle.quota(b.owner)]);
        const c=hidden('csrf',csrf(b.token));
        const metric=(label:string,value:string)=>'<div><dt>'+escape(label)+'</dt><dd>'+escape(value)+'</dd></div>';
        const summary='<dl class="summary-grid">'+metric('Models',String(quota.models))+metric('Versions',quota.versions+' / '+quota.limits.versions)+metric('Physical storage',size(quota.physicalBytes)+' / '+size(quota.limits.physicalBytes))+metric('Active jobs',quota.activeJobs+' / '+quota.limits.activeJobs)+'</dl>';
        const storageDetails='<details class="storage-summary"><summary>Storage and retention</summary><dl class="summary-grid">'+metric('Originals (logical)',size(quota.sourceBytes)+' / '+size(quota.limits.sourceBytes))+metric('Results (logical)',size(quota.artifactBytes)+' / '+size(quota.limits.artifactBytes))+'</dl><p class="hint">Physical storage is measured per account, including orphaned files awaiting cleanup. Identical bytes can share storage; logical bytes count every retained reference. Files are retained until you explicitly delete them. To free quota, delete results or versions from their model page; deleting a shared file may not immediately reduce physical usage.</p></details>';
        const upload='<details class="upload"'+(quota.models===0?' open':'')+'><summary>Upload model</summary><p class="hint">Paste an MPD or LDR original (up to 12,000 characters). This creates version 1 without rendering.</p>'+
          form('upload',c+'<label class="full">Name <input name="name" maxlength="120" required></label><label class="full">Description (optional) <input name="description" maxlength="1000"></label><label class="full">Version comment (optional) <input name="comment" maxlength="1000"></label><label class="full">MPD/LDR text <textarea name="text" rows="8" cols="20" maxlength="12000" required></textarea></label><button>Validate and save (no rendering)</button>')+'</details>';
        const toolbar='<form class="library-toolbar" method="get" action="/portal">'+hidden('view',view)+'<label class="search">Search models <input type="search" name="query" maxlength="120" value="'+escape(query)+'" placeholder="Search by name"></label><label>Sort by <select name="sort"><option value="recent"'+(sort==='recent'?' selected':'')+'>Recent activity</option><option value="name"'+(sort==='name'?' selected':'')+'>Name (A–Z)</option></select></label><button>Apply</button></form>';
        const toggle='<div class="view-toggle" aria-label="Library layout">'+['cards','list'].map(v=>'<a href="'+escape(url({view:v}))+'" aria-current="'+(view===v?'true':'false')+'">'+(v==='cards'?'Cards':'List')+'</a>').join('')+'</div>';
        const models=m.models.map(x=>'<li><a class="library-item" href="'+escape(modelPath(x.modelId))+'">'+modelImage(x.latestImageId)+'<div class="model-content"><strong class="model-title">'+escape(x.name)+'</strong><p>Version '+escape(x.latestVersionNumber)+' · '+escape(x.versionCount)+' version(s)</p><p class="hint">'+counts(x.latestValidation)+'</p><p><span class="hint">Latest version: </span>'+statusLabel(x.latestJobStatus??x.latestValidationStatus)+'</p><p class="hint">Activity: '+escape(date(x.activityAt))+'</p></div></a></li>').join('');
        const results=models?'<ul class="'+(view==='cards'?'library-grid':'library-list')+'" aria-label="Models">'+models+'</ul>'+pagination(url(),m.nextCursor?url({cursor:m.nextCursor}):null):'<div class="empty-state"><p><strong>'+(query?'No matching models':'No models yet')+'</strong></p><p>'+(query?'Try a different search or '+link('/portal','clear search')+'.':'Upload your first model to begin.')+'</p></div>';
        return reply.type('text/html').send(page(reply,'My models',summary+storageDetails+'<p class="hint">No rendering starts on upload or navigation.</p>'+upload+toolbar+toggle+results,'models'));
      }catch(e){if(e instanceof RepoError&&e.code==='NOT_FOUND')return reply.code(404).type('text/html').send(page(reply,'Page no longer available','<p>The library changed. '+link(url(),'Return to the first page')+'.</p>','models'));throw e;}
    });
    // All details, latest files and history are scoped to an exact live version.
    app.get('/portal/models/:id',async(req,reply)=>{
      const b=await browser(req);if(!b)return reply.redirect('/settings',303);
      const id=z.string().uuid().safeParse(fields(req.params).id),q=z.strictObject({version:z.string().uuid().optional(),historyCursor:z.string().uuid().optional()}).safeParse(fields(req.query));
      if(!id.success||!q.success)return error(reply,400,'invalid_request');
      const m=await repo.getLibraryModel(b.owner,id.data);
      const v=m?await files.modelInfo(b.owner,q.data.version??m.latestVersionId):null;
      if(!m||!v||v.logicalModelId!==m.modelId)return reply.code(404).type('text/html').send(page(reply,'Model not found','<p>NOT_FOUND</p><p>'+link('/portal','Back to models')+'</p>','models'));
      let versions,history,modelUsage,versionUsage;
      try{
        [versions,history,modelUsage,versionUsage]=await Promise.all([repo.listVersions(b.owner,m.modelId,undefined,100),lifecycle.versionHistory(b.owner,m.modelId,v.id,q.data.historyCursor),lifecycle.usageFor(b.owner,'model',m.modelId),lifecycle.usageFor(b.owner,'version',v.id)]);
        if(!modelUsage||!versionUsage)throw new RepoError('NOT_FOUND');
      }catch(e){
        if(e instanceof RepoError&&e.code==='NOT_FOUND')return reply.code(404).type('text/html').send(page(reply,'Version or history no longer available','<p>'+link(modelPath(m.modelId),'Return to latest version')+'</p>','models'));
        throw e;
      }
      const c=hidden('csrf',csrf(b.token)),preferences=await settings.get(b.owner);
      const selected=hidden('versionId',v.id);
      const selection='<form class="version-select" method="get" action="'+escape(modelPath(m.modelId))+'"><div class="version-field"><label for="selected-version">Version</label><select id="selected-version" name="version">'+versions.versions.map(x=>'<option value="'+escape(x.id)+'"'+(x.id===v.id?' selected':'')+'>Version '+escape(x.versionNumber)+(x.id===m.latestVersionId?' (latest)':'')+'</option>').join('')+'</select></div><button>View version</button></form>';
      const uploadVersion='<details class="upload"><summary>Upload new version</summary><p class="hint">A new immutable version of this model. No rendering starts. Check the version list before retrying an uncertain upload.</p>'+form('upload-version',c+hidden('modelId',m.modelId)+'<label class="full">Version comment (optional) <input name="comment" maxlength="1000"></label><label class="full">MPD/LDR text <textarea name="text" rows="8" cols="20" maxlength="12000" required></textarea></label><button>Validate and save new version</button>')+'</details>';
      const options=(j:any)=>j.kind==='instructions'?'A4 instructions':(Array.isArray(j.options?.views)?j.options.views.join(', '):'Render')+' · '+j.options?.width+' × '+j.options?.height+(j.options?.step?' · Step '+j.options.step:'');
      const file=(a:any)=>'<p class="file-meta"><strong>'+escape(a.fileName)+'</strong> · '+escape(size(a.bytes))+' · '+escape(date(a.createdAt))+'</p><p class="hint">'+escape(options(a))+' · Job '+escape(a.jobId)+'</p><p>'+(a.downloadPath?link(previewPath('artifact',a.id),'Open')+' · '+link('/download/artifact/'+a.id,'Download'):'Metadata only — file unavailable')+'</p>';
      const latestTypes=[['model.png','Model image'],['step.png','Step image'],['instructions.pdf','Building instructions'],['bom.csv','Parts list'],['model.json','Model metadata']];
      const latest='<section id="latest-files" aria-label="Latest files"><h2>Latest files — version '+escape(v.versionNumber)+'</h2><p class="hint">Most recent stored file of each type from a completed job in this version. Files may come from different jobs. Downloads verify the original bytes.</p><ul class="latest-files"><li data-file="original"><strong>Original MPD/LDR</strong><p>'+escape(size(v.sourceBytes))+' · '+escape(date(v.createdAt))+'</p><p>'+(v.downloadPath?link(previewPath('version',v.id),'Open original')+' · '+link('/download/version/'+v.id,'Original MPD'):'Original unavailable')+'</p></li>'+latestTypes.map(([name,label])=>{const a=history.latest.find(x=>x.fileName===name);return '<li data-file="'+name+'"><strong>'+label+'</strong>'+(a?file(a):'<p class="hint">No available completed file</p>')+'</li>';}).join('')+'</ul></section>';
      const historyRows=history.jobs.map(j=>'<li class="history-job" data-job="'+escape(j.id)+'"><details><summary>'+escape(j.kind)+' · '+statusLabel(j.status)+' · '+escape(date(j.createdAt))+'</summary><p>'+escape(options(j))+' · '+escape(j.phase)+'</p><p class="hint">Job '+escape(j.id)+(j.safeError?' · '+escape(j.safeError):'')+(j.cancelRequested?' · Cancellation requested':'')+'</p>'+(j.artifacts.length?'<ul>'+j.artifacts.map((a:any)=>'<li>'+file(a)+(!['queued','running','needs_recovery'].includes(j.status)?form('delete-artifact',c+selected+hidden('id',a.id)+'<label><input type="checkbox" name="confirmDelete" value="yes" required> Delete result</label><button>Delete result</button>'):'')+'</li>').join('')+'</ul>':'<p class="hint">No retained files for this job.</p>')+(['queued','running','needs_recovery'].includes(j.status)?form('cancel',c+selected+hidden('id',j.id)+'<button>Request cancellation</button>'):'')+'</details></li>').join('');
      const historyUrl=modelPath(m.modelId,v.id);
      const historySection='<section id="generation-history" aria-label="Generation history"><h2>Generation history — version '+escape(v.versionNumber)+'</h2>'+(historyRows?'<ul class="history-list">'+historyRows+'</ul>'+pagination(historyUrl,history.nextCursor?historyUrl+'&historyCursor='+history.nextCursor:null):'<p class="empty-state">No generation jobs for this version.</p>')+'</section>';
      const cost='<label><input type="checkbox" name="confirmCost" value="yes" required> I explicitly request this job and accept possible charges on my Modal account.</label>';
      const enqueue=(action:string,controls:string)=>form(action,c+hidden('versionId',v.id)+hidden('idempotencyKey',randomUUID())+controls+cost+' <button>Queue job</button>');
      const controls=lifecycle.admissionEnabled?enqueue('render','<label>View <select name="view">'+['iso','front','side','top'].map(x=>'<option value="'+x+'"'+(x===preferences.view?' selected':'')+'>'+x+'</option>').join('')+'</select></label><label>Width <input name="width" type="number" min="128" max="2048" required value="'+escape(preferences.width)+'"></label><label>Height <input name="height" type="number" min="128" max="2048" required value="'+escape(preferences.height)+'"></label><label>Step (optional, iso only) <input name="step" type="number" min="1" max="200"></label>')+enqueue('instructions','<p>A4 building instructions</p>'):'<p class="notice">Job admission is disabled.</p>';
      const details='<div class="detail-grid">'+modelImage(history.latest.find(a=>a.fileName==='model.png'&&a.mediaType==='image/png')?.id)+'<dl class="metadata"><dt>Selected version</dt><dd>Version '+escape(v.versionNumber)+(v.id===m.latestVersionId?' (latest)':' (historical)')+'</dd><dt>Created</dt><dd>'+escape(date(v.createdAt))+'</dd><dt>Original</dt><dd>'+escape(v.sourceBytes)+' bytes · '+counts(v.validation)+'</dd><dt>SHA-256</dt><dd>'+escape(v.sourceSha256)+'</dd><dt>Validation</dt><dd>'+statusLabel(v.validationStatus)+'</dd><dt>Comment</dt><dd>'+escape(v.comment??'None')+'</dd></dl></div>';
      const usage='<details class="storage-summary"><summary>Storage for this model and version</summary><dl class="metadata"><dt>Selected version (logical)</dt><dd>'+escape(size(versionUsage.sourceBytes))+' original + '+escape(size(versionUsage.artifactBytes))+' results = '+escape(size(versionUsage.sourceBytes+versionUsage.artifactBytes))+'</dd><dt>Entire model (logical, '+escape(modelUsage.versions)+' version(s))</dt><dd>'+escape(size(modelUsage.sourceBytes))+' originals + '+escape(size(modelUsage.artifactBytes))+' results = '+escape(size(modelUsage.sourceBytes+modelUsage.artifactBytes))+'</dd></dl><p class="hint">Retained until explicit deletion. Physical storage is account-wide and deduplicated; see '+link('/portal','Models storage and retention')+'.</p></details>';
      const manage='<details class="manage"><summary>Manage model</summary>'+form('rename-model',c+hidden('modelId',m.modelId)+selected+'<label>Name <input name="name" maxlength="120" value="'+escape(m.name)+'" required></label><label class="full">Description <input name="description" maxlength="1000" value="'+escape(m.description??'')+'"></label><button>Save model details</button>')+(m.versionCount>1?form('delete-version',c+hidden('id',v.id)+'<label><input type="checkbox" required name="confirmDelete" value="yes"> Delete version '+escape(v.versionNumber)+' and its results</label><button>Delete version</button>'):'<p class="hint">The last version can only be removed by deleting the entire model.</p>')+form('delete-model',c+hidden('id',m.modelId)+'<label><input type="checkbox" required name="confirmDelete" value="yes"> Delete this entire model, all '+escape(m.versionCount)+' version(s) and all results</label><button>Delete</button>')+'</details>';
      return reply.type('text/html').send(page(reply,m.name,'<p class="breadcrumb">'+link('/portal','Models')+' / '+escape(m.name)+'</p>'+(m.description?'<p>'+escape(m.description)+'</p>':'')+selection+details+'<p class="quick-links">'+link('#latest-files','Latest files')+' · '+link('#generation-history','Generation history')+'</p>'+usage+latest+'<h2>Generate for version '+escape(v.versionNumber)+'</h2>'+controls+uploadVersion+historySection+manage,'models'));
    });
    app.get('/portal/jobs',async(req,reply)=>{
      const b=await browser(req);if(!b)return reply.redirect('/settings',303);
      const id=z.string().uuid().optional(),q=z.strictObject({jobCursor:id,artifactCursor:id}).safeParse(fields(req.query));
      if(!q.success)return error(reply,400,'invalid_request');
      const [j,a,quota]=await Promise.all([lifecycle.listJobs(b.owner,q.data.jobCursor),lifecycle.listArtifacts(b.owner,q.data.artifactCursor),lifecycle.quota(b.owner)]);
      const c=hidden('csrf',csrf(b.token));
      const jobs=j.jobs.map(x=>'<li><p><strong>'+escape(x.kind)+'</strong> · '+statusLabel(x.status)+' · '+escape(x.phase)+'</p><p>'+(x.versionDeleted?'Deleted version':link(modelPath(x.logicalModelId,x.modelId),'Open version '+x.versionNumber))+'</p><p class="hint">Job '+escape(x.id)+' · '+escape(date(x.createdAt))+(x.safeError?' · '+escape(x.safeError):'')+(x.cancelRequested?' · Cancellation requested':'')+'</p>'+
        (['queued','running','needs_recovery'].includes(x.status)?form('cancel',c+hidden('id',x.id)+'<button>Request cancellation</button>'):'')+'</li>').join('');
      const artifacts=a.artifacts.map(x=>'<li><p><strong>'+escape(x.fileName)+'</strong> · '+escape(x.bytes)+' bytes</p><p>'+link(modelPath(x.modelId,x.versionId),'Open version '+x.versionNumber)+' · '+(x.downloadPath?link(previewPath('artifact',x.id),'Open')+' · '+link(x.downloadPath,'Download'):'Metadata only')+'</p><p class="hint">Job '+escape(x.jobId)+'</p>'+form('delete-artifact',c+hidden('id',x.id)+'<label><input type="checkbox" name="confirmDelete" value="yes" required> Delete result</label><button>Delete</button>')+'</li>').join('');
      const next=(key:string,cursor:string|null)=>cursor?'<p>'+link('/portal/jobs?'+key+'='+cursor,'Next page')+'</p>':'';
      return reply.type('text/html').send(page(reply,'Jobs','<p>Job admission: '+(quota.admissionEnabled?'enabled':'disabled')+'. Jobs in last 24h: '+quota.jobsLast24h+' / '+quota.limits.jobsPer24h+'.</p><h2>Job history</h2>'+(jobs?'<ul class="job-list">'+jobs+'</ul>':'<p class="empty-state">No jobs yet.</p>')+next('jobCursor',j.nextCursor)+'<h2>Results</h2>'+(artifacts?'<ul class="job-list">'+artifacts+'</ul>':'<p class="empty-state">No results yet.</p>')+next('artifactCursor',a.nextCursor),'jobs'));
    });
    for(const action of ['upload','upload-version','rename-model','delete-version','render','instructions','cancel','delete-model','delete-artifact'] as const){
      app.post('/portal/'+action,async(req,reply)=>{
        const b=await browser(req),q=fields(req.body);
        if(req.headers.origin!==config.origin)return denied(req,reply,req.headers.origin===undefined?'origin_missing':req.headers.origin==='null'?'origin_null':'origin_mismatch');
    if(!b)return denied(req,reply,'session');
    if(!csrfOK(b.token,q.csrf))return denied(req,reply,'csrf');
        if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return error(reply,400,'invalid_request');
        const keys=action==='upload'?['name','description','comment','text']:action==='upload-version'?['modelId','comment','text']:action==='rename-model'?['modelId','versionId','name','description']:action==='render'?['versionId','idempotencyKey','view','width','height','step','confirmCost']:action==='instructions'?['versionId','idempotencyKey','confirmCost']:action==='cancel'?['id','versionId']:action==='delete-artifact'?['id','versionId','confirmDelete']:['id','confirmDelete'];
        if(Object.keys(q).some(k=>k!=='csrf'&&!keys.includes(k)))return error(reply,400,'invalid_request');
        try{
          let result,returnTo:string|undefined;
          // Validate detail action context against the actual owned object.
          if((action==='cancel'||action==='delete-artifact')&&q.versionId!==undefined){
            const v=await repo.getModel(b.owner,scalar(q.versionId));
            const target=action==='cancel'?await repo.getJob(b.owner,scalar(q.id)):await repo.getArtifact(b.owner,scalar(q.id));
            if(!v||!target||(action==='cancel'?target.modelId:target.versionId)!==v.id)return error(reply,404,'NOT_FOUND');
            returnTo=modelPath(v.logicalModelId,v.id);
          }
          if(action==='upload'){
            if(typeof q.text!=='string'||q.text.length>12000)return error(reply,400,'invalid_request');
            result=await files.upload(b.owner,{name:q.name,description:q.description,comment:q.comment,text:q.text});
          }
          else if(action==='upload-version'){
            if(typeof q.text!=='string'||q.text.length>12000)return error(reply,400,'invalid_request');
            result=await files.uploadVersion(b.owner,{modelId:q.modelId,comment:q.comment,text:q.text});
            returnTo=modelPath(result.logicalModelId,result.versionId);
          }else if(action==='rename-model'){
            const v=await repo.getModel(b.owner,scalar(q.versionId));
            if(!v||v.logicalModelId!==q.modelId)return error(reply,404,'NOT_FOUND');
            if(typeof q.name!=='string'||(q.description!==undefined&&typeof q.description!=='string'))return error(reply,400,'invalid_request');
            result=await repo.renameLibraryModel(b.owner,scalar(q.modelId),q.name,q.description as string|undefined);
            returnTo=modelPath(v.logicalModelId,v.id);
          }else if(action==='delete-version'){
            if(q.confirmDelete!=='yes')return error(reply,400,'explicit_delete_confirmation_required');
            const v=await repo.getModel(b.owner,scalar(q.id));
            if(!v)return error(reply,404,'NOT_FOUND');
            result=await lifecycle.deleteVersion(b.owner,v.id);
            returnTo=modelPath(v.logicalModelId);
          }else if(action==='render'||action==='instructions'){
            if(q.confirmCost!=='yes')return error(reply,400,'explicit_cost_confirmation_required');
            const common={modelId:q.versionId,idempotencyKey:q.idempotencyKey,confirmCost:true};
            if(action==='render'){
              if(!/^\d{3,4}$/.test(scalar(q.width))||!/^\d{3,4}$/.test(scalar(q.height))||(q.step!==''&&q.step!==undefined&&!/^\d{1,3}$/.test(scalar(q.step))))return error(reply,400,'invalid_request');
              result=await lifecycle.queue(b.owner,'render',{...common,view:q.view,width:Number(q.width),height:Number(q.height),...(q.step?{step:Number(q.step)}:{})});
            }else result=await lifecycle.queue(b.owner,'instructions',{...common,pageSize:'A4'});
          }else if(action==='cancel')result=await lifecycle.cancel(b.owner,scalar(q.id));
          else{
            if(q.confirmDelete!=='yes')return error(reply,400,'explicit_delete_confirmation_required');
            result=action==='delete-model'?await lifecycle.deleteLogicalModel(b.owner,scalar(q.id)):await lifecycle.deleteArtifact(b.owner,scalar(q.id));
          }
          if(result===null)return error(reply,404,'NOT_FOUND');
          if(returnTo)return reply.redirect(returnTo,303);
          if(action==='upload')return reply.redirect(modelPath(result.logicalModelId),303);
          if(action==='render'||action==='instructions')return reply.redirect(modelPath(result.logicalModelId,result.modelId),303);
          return reply.redirect(action==='cancel'||action==='delete-artifact'?'/portal/jobs':'/portal',303);
        }catch(e){
          const code=e instanceof RepoError||e instanceof FileError||e instanceof ModalError?e.code:'DB_UNAVAILABLE';
          if(code==='RESOURCE_LIMIT')return reply.code(429).type('text/html').send(page(reply,'Quota or resource limit reached','<p class="notice">RESOURCE_LIMIT</p><p>Review storage and job limits. Delete unneeded results or versions explicitly; retained files are never automatically evicted.</p><p>'+link('/portal','Return to models')+'</p>','models'));
          return error(reply,code==='NOT_FOUND'?404:code==='JOB_CONFLICT'?409:400,code);
        }
      });
    }
  }
  const downloads=files?new SignedDownloads(config.origin,config.key,store,files):undefined;
  if(files){
    const sessionOwner=async(req:FastifyRequest)=>(await browser(req))?.owner??null;
    mountDownloads(app,files,sessionOwner);mountPreviews(app,files,sessionOwner);
  }
  if(downloads)mountSignedDownloads(app,downloads);
  mountMcp(app,repo,h=>tokens.authenticate(h),err=>'Bearer resource_metadata="'+metadata+'", error="'+err+'", scope="lego:read"',files,modal,lifecycle,downloads);
  return app;
}
