import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Fastify from 'fastify';
import {mountMcp} from '../dist/app.js';
import {Transfers,pngSize} from '../dist/files/transfer.js';

// Real MCP HTTP transport; storage and job metadata are synthetic here.
// The production integration suite also checks real renderer output and PostgreSQL.
test('MCP renders need no cost flag and completed job images are actual PNG blocks',async t=>{
  const owner=randomUUID(),foreign=randomUUID(),jobId=randomUUID(),artifactId=randomUUID(),versionId=randomUUID();
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
  const dimensions=pngSize(png);
  let status='completed',reads=0,bytes=png.length;
  const repo={async getJob(w,id){return w===owner&&id===jobId?{status,artifactIds:[artifactId]}:null;}};
  const files=new Transfers(null,repo,null,null);
  files.artifactInfo=async(w,id)=>w===owner&&id===artifactId?{id,jobId,versionId,downloadPath:'/private',mediaType:'image/png',fileName:'model.png',bytes}:null;
  files.artifactBytes=async(w,id)=>{reads++;return {data:png,meta:await files.artifactInfo(w,id)};};
  const queued=[];
  const lifecycle={async queue(w,kind,input){queued.push({w,kind,input});return {id:jobId,modelId:versionId};}};
  const app=Fastify();
  mountMcp(app,repo,h=>h==='Bearer owner'?{ownerId:owner,scopes:new Set(['lego:read','lego:write'])}:h==='Bearer foreign'?{ownerId:foreign,scopes:new Set(['lego:read'])}:null,()=>'',files,undefined,lifecycle);
  t.after(()=>app.close());
  const base=await app.listen({host:'127.0.0.1',port:0});
  async function rpc(method,params,token='owner'){
    const response=await fetch(base+'/mcp',{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
    assert.equal(response.status,200);
    const raw=await response.text(),line=raw.split('\n').find(x=>x.startsWith('data:'));
    const result=JSON.parse(line?line.slice(5).trim():raw);
    assert.ok(!result.error,JSON.stringify(result));return result.result;
  }
  const call=(name,args,token)=>rpc('tools/call',{name,arguments:args},token);
  const code=r=>JSON.parse(r.content[0].text).code;
  const {tools}=await rpc('tools/list',{});
  for(const name of ['lego_queue_render','lego_queue_instructions']){
    const tool=tools.find(x=>x.name===name);
    assert.ok(!Object.hasOwn(tool.inputSchema.properties,'confirmCost'));
  }
  const render={versionId,idempotencyKey:'render',view:'iso',width:512,height:512};
  assert.ok(!(await call('lego_queue_render',render)).isError);
  assert.ok(!(await call('lego_queue_instructions',{versionId,idempotencyKey:'pdf',pageSize:'A4'})).isError);
  assert.equal(queued.length,2);
  assert.equal(code(await call('lego_queue_render',render,'foreign')),'INSUFFICIENT_SCOPE');
  for(const args of [{jobId},{artifactId}]){
    const r=await call('lego_get_render_image',args);
    assert.ok(!r.isError,JSON.stringify(r));
    assert.deepEqual(r.content[1],{type:'image',mimeType:'image/png',data:png.toString('base64')});
    assert.equal(JSON.parse(r.content[0].text).width,dimensions.width);
  }
  assert.equal(code(await call('lego_get_render_image',{jobId},'foreign')),'NOT_FOUND');
  assert.equal(code(await call('lego_get_render_image',{})),'INVALID_INPUT');
  assert.equal(code(await call('lego_get_render_image',{jobId,artifactId})),'INVALID_INPUT');
  status='running';assert.equal(code(await call('lego_get_render_image',{jobId})),'NOT_FOUND');
  status='completed';bytes=4*1024*1024+1;
  assert.equal(code(await call('lego_get_render_image',{jobId})),'RESOURCE_LIMIT');
  assert.equal(reads,2);assert.equal(queued.length,2);
});
