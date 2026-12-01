import Fastify,{type FastifyInstance} from 'fastify';
import { McpServer } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { z } from 'zod';
import { Repositories } from './repositories.js';
import { createTestAuth,type Principal } from './test-auth.js';
import {FileError} from './files/errors.js';
import {uploadShape,type Transfers} from './files/transfer.js';
import type {ModalAccounts} from './modal/accounts.js';

const uuid=z.string().uuid();
const ok=(data:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(data)}]});
const fail=(code:string)=>({isError:true,...ok({code})});
const readOnly={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
function register(server:McpServer,repo:Repositories,principal:Principal,files?:Transfers,modal?:ModalAccounts) {
  const owner=principal.ownerId;
  const safe=async(work:()=>Promise<unknown>)=>{
    try {const result=await work();return result===null?fail('NOT_FOUND'):ok(result);}
    catch(e) {return fail(e instanceof FileError?e.code:'DB_UNAVAILABLE');}
  };
  server.registerTool('lego_check_renderer',{
    description:'Report available service capabilities; no render or Modal job is started.',
    inputSchema:{},annotations:readOnly
  },async()=>ok({backend:'LDView + ReportLab',workerContractVersion:1,workerHealth:'not_checked',renderingAvailable:false,metadataOnly:!files,uploadAvailable:!!files}));
  server.registerTool('lego_list_models',{
    description:'List metadata belonging to the authenticated owner.',
    inputSchema:{cursor:uuid.optional(),limit:z.number().int().min(1).max(100).optional()},annotations:readOnly
  },async({cursor,limit})=>safe(()=>repo.listModels(owner,cursor,limit)));
  server.registerTool('lego_get_model',{
    description:'Read private model metadata and private download path when available.',
    inputSchema:{modelId:uuid},annotations:readOnly
  },async({modelId})=>safe(()=>files?files.modelInfo(owner,modelId):repo.getModel(owner,modelId)));
  server.registerTool('lego_get_job',{
    description:'Read private job metadata; no dispatch is available in this milestone.',
    inputSchema:{jobId:uuid},annotations:readOnly
  },async({jobId})=>safe(()=>repo.getJob(owner,jobId)));
  server.registerTool('lego_get_artifact',{
    description:'Read private artifact metadata and authenticated download path if published.',
    inputSchema:{artifactId:uuid},annotations:readOnly
  },async({artifactId})=>safe(async()=>{
    if(files)return files.artifactInfo(owner,artifactId);
    const a=await repo.getArtifact(owner,artifactId);
    return a?{...a,availability:'metadata_only'}:null;
  }));
  if(modal)server.registerTool('lego_modal_status',{
    description:'Read your personal Modal connection status. Credentials can only be managed in private browser settings. No sandbox or job starts.',
    inputSchema:{},annotations:readOnly
  },async()=>safe(()=>modal.status(owner)));
  if(files){
    server.registerTool('lego_upload_model',{
      description:'Validate and store original MPD/LDR bytes using exactly one of text, base64 or native file. Does not render or start a job.',
      inputSchema:uploadShape,annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true}
    },async input=>principal.scopes.has('lego:write')?safe(()=>files.upload(owner,input)):fail('INSUFFICIENT_SCOPE'));
    server.registerTool('lego_get_render_image',{
      description:'Return verified PNG bytes as image content, up to 1024x1024 and 4 MiB.',
      inputSchema:{artifactId:uuid},annotations:readOnly
    },async({artifactId})=>{
      try{const img=await files.image(owner,artifactId);return {content:[{type:'text' as const,text:JSON.stringify(img.meta)},{type:'image' as const,data:img.data,mimeType:'image/png'}]};}
      catch(e){return fail(e instanceof FileError?e.code:'DB_UNAVAILABLE');}
    });
  }
}
// Only used by the explicitly loopback-bound development entrypoint and integration tests.
export function createInternalApp(repo:Repositories,credentials:unknown) {
  const auth=createTestAuth(credentials);
  const app=Fastify({logger:false,trustProxy:false,bodyLimit:256*1024,requestTimeout:15000});
  app.setErrorHandler((error,request,reply)=>{
    const code=typeof error==='object'&&error!==null&&'statusCode' in error?error.statusCode:undefined;
    const status=code===413?413:code===415?415:400;
    reply.code(status).send({error:status===413?'RESOURCE_LIMIT':'INVALID_REQUEST'});
  });
  app.addHook('onRequest',async(req,reply)=>{
    const host=req.headers.host??'';
    if(!/^(127\.0\.0\.1|localhost)(:[0-9]{1,5})?$/.test(host)
        ||(req.headers.origin!==undefined&&req.headers.origin!=='http://'+host)) {
      return reply.code(403).send({error:'FORBIDDEN'});
    }
    reply.header('Cache-Control','no-store');
  });
  app.get('/healthz',async()=>({status:'ok',mode:'internal_test_only',renderer:'not_checked'}));
  mountMcp(app,repo,auth,()=> 'Bearer');
  return app;
}

export function mountMcp(app:FastifyInstance,repo:Repositories,auth:(header:string|undefined)=>Principal|null|Promise<Principal|null>,challenge:(error:string)=>string,files?:Transfers,modal?:ModalAccounts){
  app.post('/mcp',async(req,reply)=>{
    const principal=await auth(req.headers.authorization);
    if(!principal)return reply.code(401).header('WWW-Authenticate',challenge('invalid_token')).send({error:'UNAUTHORIZED'});
    if(!principal.scopes.has('lego:read'))return reply.code(403).header('WWW-Authenticate',challenge('insufficient_scope')).send({error:'INSUFFICIENT_SCOPE'});
    const server=new McpServer({name:'mcp-lego-renderer',version:'0.1.0'});
    register(server,repo,principal,files,modal);
    const transport=new NodeStreamableHTTPServerTransport({sessionIdGenerator:undefined});
    let closed=false;
    const finish=()=>{if(closed)return;closed=true;void transport.close().catch(()=>{});void server.close().catch(()=>{});};
    reply.raw.setHeader('Cache-Control','no-store');
    reply.hijack();
    reply.raw.once('close',finish);
    try {
      await server.connect(transport);
      await transport.handleRequest(req.raw,reply.raw,req.body);
    } catch {
      if(!reply.raw.headersSent){reply.raw.statusCode=500;reply.raw.setHeader('content-type','application/json');reply.raw.end(JSON.stringify({error:'INTERNAL_ERROR'}));}
      else reply.raw.end();
      finish();
    }
  });
  for(const method of ['GET','DELETE'] as const)app.route({method,url:'/mcp',handler:async(req,reply)=>{
    const principal=await auth(req.headers.authorization);
    if(!principal)return reply.code(401).header('WWW-Authenticate',challenge('invalid_token')).send({error:'UNAUTHORIZED'});
    if(!principal.scopes.has('lego:read'))return reply.code(403).header('WWW-Authenticate',challenge('insufficient_scope')).send({error:'INSUFFICIENT_SCOPE'});
    return reply.code(405).header('Allow','POST').send({error:'METHOD_NOT_ALLOWED'});
  }});
}
