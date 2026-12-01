import Fastify,{type FastifyInstance} from 'fastify';
import { McpServer } from '@modelcontextprotocol/server';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import { z } from 'zod';
import { Repositories } from './repositories.js';
import { createTestAuth,type Principal } from './test-auth.js';

const uuid=z.string().uuid();
const ok=(data:unknown)=>({content:[{type:'text' as const,text:JSON.stringify(data)}]});
const fail=(code:string)=>({isError:true,...ok({code})});
const readOnly={readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false};
function register(server:McpServer,repo:Repositories,owner:string) {
  const safe=async(work:()=>Promise<unknown>)=>{
    try {const result=await work();return result===null?fail('NOT_FOUND'):ok(result);}
    catch {return fail('DB_UNAVAILABLE');}
  };
  server.registerTool('lego_check_renderer',{
    description:'Report available service capabilities; no render or Modal job is started.',
    inputSchema:{},annotations:readOnly
  },async()=>ok({backend:'LDView + ReportLab',workerContractVersion:1,workerHealth:'not_checked',renderingAvailable:false,metadataOnly:true}));
  server.registerTool('lego_list_models',{
    description:'List metadata belonging to the authenticated owner.',
    inputSchema:{cursor:uuid.optional(),limit:z.number().int().min(1).max(100).optional()},annotations:readOnly
  },async({cursor,limit})=>safe(()=>repo.listModels(owner,cursor,limit)));
  server.registerTool('lego_get_model',{
    description:'Read private model metadata only; no file transfer yet.',
    inputSchema:{modelId:uuid},annotations:readOnly
  },async({modelId})=>safe(()=>repo.getModel(owner,modelId)));
  server.registerTool('lego_get_job',{
    description:'Read private job metadata; no dispatch is available in this milestone.',
    inputSchema:{jobId:uuid},annotations:readOnly
  },async({jobId})=>safe(()=>repo.getJob(owner,jobId)));
  server.registerTool('lego_get_artifact',{
    description:'Read private artifact metadata only. Bytes and downloads are not available yet.',
    inputSchema:{artifactId:uuid},annotations:readOnly
  },async({artifactId})=>safe(async()=>{
    const a=await repo.getArtifact(owner,artifactId);
    return a?{...a,availability:'metadata_only'}:null;
  }));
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

export function mountMcp(app:FastifyInstance,repo:Repositories,auth:(header:string|undefined)=>Principal|null|Promise<Principal|null>,challenge:(error:string)=>string){
  app.post('/mcp',async(req,reply)=>{
    const principal=await auth(req.headers.authorization);
    if(!principal)return reply.code(401).header('WWW-Authenticate',challenge('invalid_token')).send({error:'UNAUTHORIZED'});
    if(!principal.scopes.has('lego:read'))return reply.code(403).header('WWW-Authenticate',challenge('insufficient_scope')).send({error:'INSUFFICIENT_SCOPE'});
    const server=new McpServer({name:'mcp-lego-renderer',version:'0.1.0'});
    register(server,repo,principal.ownerId);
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
