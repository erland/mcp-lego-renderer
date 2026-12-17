import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {generateKeyPairSync} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {AuthStore,opaque,challenge} from '../dist/auth/store.js';
import {Tokens} from '../dist/auth/tokens.js';
import {Settings} from '../dist/auth/settings.js';
import {configuration} from '../dist/auth/config.js';
import {oauthApp} from '../dist/auth/server.js';
import {Lifecycle} from '../dist/jobs/lifecycle.js';
import {dailyJobLimit} from '../dist/jobs/limits.js';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {Repositories} from '../dist/repositories.js';
import {PrivateStorage,sha256} from '../dist/files/storage.js';
import {Transfers} from '../dist/files/transfer.js';
import {localPreflight} from '../dist/files/preflight.js';
import {CredentialCipher} from '../dist/modal/credentials.js';
import {ModalAccounts} from '../dist/modal/accounts.js';
import {DispatchQueue,assertDispatchRole} from '../dist/jobs/queue.js';
import {ModalController} from '../dist/jobs/controller.js';
import {Dispatcher} from '../dist/jobs/dispatcher.js';
const required=['TEST_MIGRATION_DATABASE_URL','TEST_DATABASE_URL','TEST_AUTH_DATABASE_URL','TEST_MODAL_DATABASE_URL','TEST_DISPATCH_DATABASE_URL','TEST_WORKER_RESULT','LEGO_INSPECT_SCRIPT','LEGO_LDRAW_DIR','TEST_DISPATCH_REPORT'];
for(const name of required)if(!process.env[name])throw Error('Missing integration environment '+name);
const docker=async(args,encoding='utf8')=>(await promisify(execFile)('docker',args,{encoding,maxBuffer:40*1024*1024,timeout:390000})).stdout;
const source=await readFile(new URL('../../pdf-poc/fixtures/instructions.mpd',import.meta.url));
const baseline=JSON.parse(await readFile(join(process.env.TEST_WORKER_RESULT,'manifest.json'),'utf8'));
const release={image:'ghcr.io/example/lego-worker@sha256:'+'a'.repeat(64),rendererSourceSha256:baseline.provenance.renderer_source_sha256,ldrawSha256:baseline.provenance.ldraw_sha256};
// Reproduce the actual Modal log with the published Docker entrypoint intact.
test('DEV-012C-REPAIR-06 inherited renderer entrypoint rejects sandbox CMD',async()=>{
  await assert.rejects(docker(['run','--rm','--network','none','--read-only','--cap-drop','ALL',
    '--security-opt','no-new-privileges','lego-worker:dev004','/bin/sleep','480']),err=>{
    assert.equal(err.code,2);
    assert.match(err.stderr,/invalid choice: '\/bin\/sleep'/);
    return true;
  });
});

test('DEV-010 real MCP/portal, offline Docker render through simulated Modal SDK and real dispatcher',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lego-dispatch-'));
  const admin=new pg.Pool({connectionString:process.env.TEST_MIGRATION_DATABASE_URL,max:2}),db=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:2}),modalDb=new pg.Pool({connectionString:process.env.TEST_MODAL_DATABASE_URL,max:2}),dispatchDb=new pg.Pool({connectionString:process.env.TEST_DISPATCH_DATABASE_URL,max:3});
  const running=new Set();
  const authDb=new pg.Pool({connectionString:process.env.TEST_AUTH_DATABASE_URL,max:3});let app;
  t.after(async()=>{if(app)await app.close();for(const name of running)await docker(['rm','-f',name]).catch(()=>{});await Promise.all([admin.end(),db.end(),modalDb.end(),dispatchDb.end(),authDb.end()]);await rm(dir,{recursive:true,force:true});});
  await migrate(admin);await assertDispatchRole(dispatchDb);
  const repo=new Repositories(db),storage=await PrivateStorage.create(join(dir,'private'));
  const inspect=localPreflight('/usr/bin/python3',process.env.LEGO_INSPECT_SCRIPT,process.env.LEGO_LDRAW_DIR);
  const upload=new Transfers(db,repo,storage,inspect),files=new Transfers(dispatchDb,new Repositories(dispatchDb),storage,inspect);
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{},'',async()=>{});
  const origin='https://lego.example.test',resource=origin+'/mcp',redirect='https://client.example.test/callback';
  const store=new AuthStore(authDb),signing=generateKeyPairSync('ed25519');
  const cfg=configuration({PUBLIC_ORIGIN:origin,OAUTH_ALLOWED_REDIRECT_URIS:redirect,GOOGLE_ALLOWED_EMAILS:'test@example.test',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',OAUTH_SIGNING_KEY:signing.privateKey.export({format:'der',type:'pkcs8'}).toString('base64')});
  const tokens=await Tokens.create(store,origin,resource,cfg.key),client=await store.register([redirect]);
  async function identity(scope){
    const v=opaque(),r=await store.login('https://accounts.google.com','dispatch-fixture-'+randomUUID(),{client_id:client,redirect_uri:redirect,challenge:challenge(v),scope,resource,state:opaque()});
    const c=await store.consent(r.consent,r.session,r.owner,true);
    const grant=await store.exchange(c.code,client,redirect,challenge(v),resource);
    return {owner:r.owner,cookie:'__Host-lego-session='+r.session,token:(await tokens.issue(grant)).access_token};
  }
  const who=await identity('lego:read lego:write'),other=await identity('lego:read'),owner=who.owner;
  const credential={tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()};
  await accounts.connect(owner,credential);
  const lifecycle=new Lifecycle(db,repo,storage,upload,accounts,release,dailyJobLimit('4'));
  const provider={authorization(){throw Error('Not used');},async identity(){throw Error('Not used');}};
  app=oauthApp(cfg,store,tokens,provider,new Settings(db),repo,upload,accounts,lifecycle);
  const base=await app.listen({host:'127.0.0.1',port:0});
  function http(path,{method='GET',headers={},body}={}){
    return new Promise((ok,fail)=>{const req=httpRequest(new URL(path,base),{method,headers:{host:new URL(origin).host,...headers}},res=>{const parts=[];res.on('data',x=>parts.push(x));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(parts)}));});req.on('error',fail);req.setTimeout(30000,()=>req.destroy(Error('timeout')));req.end(body);});
  }
  async function tool(w,name,args){
    const r=await http('/mcp',{method:'POST',headers:{authorization:'Bearer '+w.token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
    assert.equal(r.status,200,r.bytes.toString());const txt=r.bytes.toString(),line=txt.split('\n').find(x=>x.startsWith('data:'));
    const p=JSON.parse(line?line.slice(5).trim():txt);
    return {error:!!p.error||!!p.result?.isError,data:p.result?.content?.[0]?.text?(()=>{try{return JSON.parse(p.result.content[0].text)}catch{return null}})():null,content:p.result?.content??[]};
  }
  const u=await tool(who,'lego_create_model',{name:'Actual dispatcher fixture',text:source.toString('utf8')});assert.equal(u.error,false);
  const model=u.data;
  const queue=new DispatchQueue(dispatchDb,release,true);
  assert.equal(await queue.claim(),null);
  let creates=0,terminations=0;
  const factory=creds=>{
    assert.deepEqual(creds,credential);
    return {apps:{async fromName(_name,opts){assert.deepEqual(opts,{createIfMissing:true});return {};}},
      images:{fromRegistry(uri){assert.equal(uri,release.image);return {};}},
      sandboxes:{async create(_a,_i,opts){
        creates++;
        assert.equal(opts.blockNetwork,true);assert.equal(opts.runtime,'gvisor');assert.equal(opts.cpuLimit,2);assert.equal(opts.memoryLimitMiB,2048);
        assert.deepEqual(opts.secrets,[]);assert.deepEqual(opts.volumes,{});assert.equal(opts.includeOidcIdentityToken,false);
        const name='lego-test-'+randomUUID();running.add(name);
        await docker(['run','-d','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--cpus','2','--memory','2g','--memory-swap','2g','--pids-limit','128','--tmpfs','/tmp:rw,nosuid,nodev,size=512m,mode=1777','--entrypoint','','lego-worker:dev004','/bin/sleep','480']);
        assert.equal((await docker(['inspect',name,'--format','{{.HostConfig.NetworkMode}}'])).trim(),'none');
        return {sandboxId:'sb-'+name,
          // Docker tmpfs cannot reliably be addressed by docker cp. Emulate SDK file
          // copies with Docker's local stdin/stdout transport under the worker UID.
          // This is an offline stand-in, not the production Modal protocol.
          filesystem:{
            async writeBytes(data,path){
              assert.equal(path,'/tmp/lego-job/in/model.mpd');
              const proc=spawn('docker',['exec','-i',name,'sh','-c','umask 077; cat > /tmp/lego-job/in/model.mpd'],{stdio:['pipe','ignore','ignore']});
              await new Promise((ok,fail)=>{
                proc.once('error',fail);proc.stdin.on('error',fail);
                proc.once('close',code=>code===0?ok():fail(Error('offline copy failed')));
                proc.stdin.end(data);
              });
            },
            async readBytes(path){
              assert.match(path,/^\/tmp\/lego-job\/out\/result\/(manifest\.json|model\.json|model\.png|step\.png|instructions\.pdf|bom\.csv)$/);
              return docker(['exec',name,'cat',path],'buffer');
            }
          },
          async exec(cmd,opts){
            assert.equal(cmd[0],'python3');assert.equal(cmd[1],'-m');
            const out=await docker(['exec',name,...cmd]);return {stdout:{async readText(){return out;}},async wait(){return 0;}};
          },
          async terminate(params){assert.deepEqual(params,{wait:true});await docker(['rm','-f',name]);running.delete(name);terminations++;return 137;}
        };
      }},close(){}
    };
  };
  const dispatcher=new Dispatcher(queue,accounts,files,new ModalController(factory),420000,1000);
  const request={versionId:model.versionId,pageSize:'A4',idempotencyKey:'actual-instructions'};
  assert.equal((await tool(other,'lego_queue_instructions',request)).data.code,'INSUFFICIENT_SCOPE');
  assert.equal(await queue.claim(),null);
  const queued=await tool(who,'lego_queue_instructions',request);assert.equal(queued.error,false,JSON.stringify(queued));
  const j=queued.data;
  assert.equal((await tool(who,'lego_queue_instructions',request)).data.id,j.id);
  assert.equal((await tool(who,'lego_delete_model',{modelId:model.modelId,confirmDelete:true})).data.code,'JOB_CONFLICT');
  assert.equal(creates,0);
  assert.equal((await dispatcher.once()).state,'completed');
  assert.equal(creates,1);assert.equal(terminations,1);assert.equal(running.size,0);
  const completed=(await tool(who,'lego_get_job',{jobId:j.id})).data;
  assert.equal((await tool(other,'lego_get_job',{jobId:j.id})).data.code,'NOT_FOUND');
  assert.equal(completed.status,'completed');assert.equal(completed.artifactIds.length,4);
  const output=[];
  const outDir=join(dirname(process.env.TEST_DISPATCH_REPORT),'dispatcher-actual');await mkdir(outDir,{recursive:true});
  for(const id of completed.artifactIds){
    const f=await upload.artifactBytes(owner,id);
    const data=f.data,meta=f.meta;
    assert.equal(sha256(data),meta.sha256);
    assert.equal(data.length,meta.bytes);
    assert.equal(meta.modelId,model.modelId);assert.equal(meta.versionId,model.versionId);
    assert.equal(meta.jobId,j.id);assert.equal(meta.versionNumber,1);assert.equal(meta.sourceSha256,model.sourceSha256);
    const got=(await tool(who,'lego_get_artifact',{artifactId:id})).data;
    assert.equal(got.modelId,model.modelId);assert.equal(got.versionId,model.versionId);assert.equal(got.jobId,j.id);
    const original=baseline.artifacts.find(x=>x.file===f.name);
    if(f.name!=='instructions.pdf')assert.equal(meta.sha256,original.sha256);
    else assert.ok(data.toString('ascii',0,5)==='%PDF-');
    const d=await http('/download/artifact/'+id,{headers:{cookie:who.cookie}});assert.equal(d.status,200);assert.deepEqual(d.bytes,data);
    assert.equal((await http('/download/artifact/'+id,{headers:{cookie:other.cookie}})).status,404);
    assert.equal((await http('/download/artifact/'+id)).status,401);
    if(f.name==='instructions.pdf'){const p=await tool(who,'lego_get_instructions_pdf',{artifactId:id});assert.equal(p.error,false);assert.equal(p.data.sha256,meta.sha256);assert.equal(p.data.versionId,model.versionId);assert.equal(p.data.jobId,j.id);}
    if(f.name==='model.png'){const p=await tool(who,'lego_get_render_image',{artifactId:id});assert.equal(p.error,false);assert.deepEqual(Buffer.from(p.content[1].data,'base64'),data);}
    await writeFile(join(outDir,f.name),data);
    output.push({file:f.name,sha256:meta.sha256,bytes:data.length});
  }
  assert.equal((await tool(who,'lego_queue_instructions',request)).data.id,j.id);
  assert.equal((await dispatcher.once()).state,'idle');
  assert.equal(creates,1);
  const second=await tool(who,'lego_upload_version',{modelId:model.modelId,comment:'second',text:source.toString('utf8')});
  assert.equal(second.error,false,JSON.stringify(second));assert.equal(second.data.versionNumber,2);
  assert.equal(j.versionId,model.versionId);assert.equal(completed.versionId,model.versionId);
  assert.equal(j.modelId,model.modelId);assert.equal(j.jobId,j.id);assert.equal(j.versionNumber,1);
  assert.equal(completed.modelId,model.modelId);assert.equal(completed.sourceSha256,model.sourceSha256);
  assert.equal((await tool(who,'lego_queue_instructions',{...request,versionId:second.data.versionId})).data.code,'JOB_CONFLICT');
  const stepRequest={versionId:second.data.versionId,view:'iso',width:640,height:480,step:2,idempotencyKey:'actual-step'};
  const k=(await tool(who,'lego_queue_render',stepRequest)).data;
  assert.equal((await tool(who,'lego_get_render_image',{jobId:k.id})).data.code,'NOT_FOUND');
  assert.equal((await dispatcher.once()).state,'completed');
  const step=await repo.getJob(owner,k.id);assert.equal(step.artifactIds.length,2);
  const images=await Promise.all(step.artifactIds.map(id=>upload.artifactInfo(owner,id)));
  const img=await upload.image(owner,images.find(a=>a.fileName==='step.png').id);
  assert.equal(img.meta.width,640);assert.equal(img.meta.height,480);
  const fromStepJob=await tool(who,'lego_get_render_image',{jobId:k.id});
  assert.equal(fromStepJob.error,false);assert.equal(fromStepJob.content[1].type,'image');
  assert.equal(fromStepJob.content[1].mimeType,'image/png');
  assert.equal(fromStepJob.content[1].data,img.data);assert.equal(fromStepJob.data.versionId,second.data.versionId);
  const fromInstructions=await tool(who,'lego_get_render_image',{jobId:j.id});
  assert.equal(fromInstructions.error,false);assert.equal(fromInstructions.content[1].mimeType,'image/png');
  assert.deepEqual(Buffer.from(fromInstructions.content[1].data,'base64'),await readFile(join(outDir,'model.png')));
  assert.equal(fromInstructions.data.jobId,j.id);assert.equal(fromInstructions.data.versionId,model.versionId);
  assert.equal((await tool(other,'lego_get_render_image',{jobId:j.id})).data.code,'NOT_FOUND');
  assert.equal((await tool(who,'lego_get_render_image',{jobId:randomUUID()})).data.code,'NOT_FOUND');
  assert.equal((await tool(who,'lego_get_render_image',{})).data.code,'INVALID_INPUT');
  assert.equal((await tool(who,'lego_get_render_image',{jobId:k.id,artifactId:img.meta.id})).data.code,'INVALID_INPUT');
  assert.equal(creates,2);assert.equal(terminations,2);assert.equal(running.size,0);
  await writeFile(join(outDir,'step.png'),Buffer.from(img.data,'base64'));
  const listed=await tool(who,'lego_list_artifacts',{jobId:j.id});assert.equal(listed.data.artifacts.length,4);
  assert.ok(listed.data.artifacts.every(a=>a.versionId===model.versionId&&a.modelId===model.modelId&&a.jobId===j.id&&a.sourceSha256===model.sourceSha256));
  const secondFiles=await tool(who,'lego_list_artifacts',{versionId:second.data.versionId});assert.equal(secondFiles.data.artifacts.length,2);
  assert.ok(secondFiles.data.artifacts.every(a=>a.versionId===second.data.versionId&&a.modelId===model.modelId&&a.jobId===k.id&&a.versionNumber===2));
  assert.deepEqual(new Set(secondFiles.data.artifacts.map(a=>a.fileName)),new Set(['step.png','model.json']));
  const firstFiles=await tool(who,'lego_list_artifacts',{versionId:model.versionId,limit:1});
  assert.equal(firstFiles.data.artifacts.length,1);assert.ok(firstFiles.data.nextCursor);
  const remaining=await tool(who,'lego_list_artifacts',{versionId:model.versionId,cursor:firstFiles.data.nextCursor});
  assert.equal(remaining.data.artifacts.length,3);
  assert.deepEqual(new Set([...firstFiles.data.artifacts,...remaining.data.artifacts].map(a=>a.id)),new Set(completed.artifactIds));
  const jobs1=await tool(who,'lego_list_jobs',{versionId:model.versionId});
  assert.equal(jobs1.data.jobs.length,1);assert.equal(jobs1.data.jobs[0].jobId,j.id);
  assert.equal(jobs1.data.jobs[0].modelId,model.modelId);assert.equal(jobs1.data.jobs[0].sourceSha256,model.sourceSha256);
  const jobs=await tool(who,'lego_list_jobs',{modelId:model.modelId,limit:1});
  assert.equal(jobs.data.jobs.length,1);assert.ok(jobs.data.nextCursor);
  const jobsNext=await tool(who,'lego_list_jobs',{modelId:model.modelId,cursor:jobs.data.nextCursor});
  assert.deepEqual(new Set([...jobs.data.jobs,...jobsNext.data.jobs].map(x=>x.versionId)),new Set([model.versionId,second.data.versionId]));
  assert.equal((await tool(who,'lego_list_artifacts',{versionId:second.data.versionId,jobId:j.id})).data.code,'INVALID_INPUT');
  assert.equal((await tool(who,'lego_list_jobs',{versionId:model.versionId,modelId:model.modelId})).data.code,'INVALID_INPUT');
  for(const [name,args] of [['lego_list_jobs',{modelId:model.modelId}],['lego_list_jobs',{versionId:model.versionId}],['lego_list_artifacts',{versionId:model.versionId}],['lego_list_artifacts',{jobId:j.id}]]){
    assert.equal((await tool(other,name,args)).data.code,'NOT_FOUND');
  }
  const page=await http('/portal',{headers:{cookie:who.cookie}});assert.equal(page.status,200);assert.match(page.bytes.toString(),/Actual dispatcher fixture/);
  const csrf=page.bytes.toString().match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await http('/portal',{headers:{cookie:other.cookie}})).bytes.toString().includes('Actual dispatcher fixture'),false);
  assert.equal((await http('/portal')).status,303);
  const post=async(path,body,headers)=>http(path,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(body).toString()});
  assert.equal((await post('/portal/delete-model',{csrf,id:model.modelId,confirmDelete:'yes'},{cookie:other.cookie,origin})).status,403);
  const detail=await http('/portal/models/'+model.modelId,{headers:{cookie:who.cookie}});
  assert.equal(detail.status,200);assert.match(detail.bytes.toString(),/Version 2 \(latest\)/);
  assert.match(detail.bytes.toString(),new RegExp('name="versionId" value="'+second.data.versionId+'"'));
  const historical=await http('/portal/models/'+model.modelId+'?version='+model.versionId,{headers:{cookie:who.cookie}});
  assert.equal(historical.status,200);
  assert.match(historical.bytes.toString(),new RegExp('name="versionId" value="'+model.versionId+'"'));
  const detailHtml=detail.bytes.toString(),historicalHtml=historical.bytes.toString();
  const pdf=listed.data.artifacts.find(a=>a.fileName==='instructions.pdf');
  const firstModel=listed.data.artifacts.find(a=>a.fileName==='model.png');
  const secondStep=secondFiles.data.artifacts.find(a=>a.fileName==='step.png');
  assert.ok(!detailHtml.includes('/download/artifact/'+pdf.id));
  assert.ok(!detailHtml.includes('/download/artifact/'+firstModel.id));
  assert.ok(detailHtml.includes('/download/artifact/'+secondStep.id));
  assert.ok(historicalHtml.includes('/download/artifact/'+pdf.id));
  assert.ok(!historicalHtml.includes('/download/artifact/'+secondStep.id));
  assert.ok(historicalHtml.includes('src="/preview/artifact/'+firstModel.id+'"'));
  assert.ok(!detailHtml.includes('src="/preview/artifact/'));
  assert.ok(detailHtml.includes('/preview/artifact/'+secondStep.id));
  assert.ok(!detailHtml.includes('/preview/artifact/'+firstModel.id));
  assert.ok(!detailHtml.includes('/preview/artifact/'+pdf.id));
  assert.match(historicalHtml,/Storage for this model and version/);
  const library=await http('/portal',{headers:{cookie:who.cookie}});
  assert.equal(library.status,200);assert.ok(!library.bytes.toString().includes('src="/preview/artifact/'+firstModel.id+'"'));
  const picture=await http('/preview/artifact/'+firstModel.id,{headers:{cookie:who.cookie}});
  assert.equal(picture.status,200);assert.equal(picture.headers['content-type'],'image/png');
  assert.equal(sha256(picture.bytes),firstModel.sha256);
  assert.match(detailHtml,/<li data-file="instructions.pdf"><strong>Building instructions<\/strong><p class="hint">No available completed file/);
  assert.equal((await http('/portal/models/'+model.modelId+'?version='+second.data.versionId+'&historyCursor='+j.id,{headers:{cookie:who.cookie}})).status,404);
  assert.equal((await post('/portal/delete-artifact',{csrf,id:pdf.id,versionId:second.data.versionId,confirmDelete:'yes'},{cookie:who.cookie,origin})).status,404);
  assert.equal((await post('/portal/delete-version',{csrf,id:model.versionId,confirmDelete:'no'},{cookie:who.cookie,origin})).status,400);
  assert.equal((await http('/portal/models/'+model.modelId,{headers:{cookie:other.cookie}})).status,404);
  const jobsPage=await http('/portal/jobs',{headers:{cookie:who.cookie}});
  assert.equal(jobsPage.status,200);assert.match(jobsPage.bytes.toString(),/instructions.pdf/);
  assert.match(jobsPage.bytes.toString(),new RegExp('/portal/models/'+model.modelId+'\\?version='+model.versionId));
  assert.equal((await http('/portal/jobs',{headers:{cookie:other.cookie}})).bytes.toString().includes(j.id),false);
  assert.ok(!detailHtml.includes('name="confirmCost"'));
  assert.match(detailHtml,/may incur charges/);
  assert.equal((await post('/portal/render',{csrf,...stepRequest},{cookie:who.cookie,origin})).status,303);
  assert.equal((await post('/portal/instructions',{csrf,versionId:request.versionId,idempotencyKey:request.idempotencyKey},{cookie:who.cookie,origin})).status,303);
  assert.equal((await post('/portal/delete-model',{csrf,id:model.modelId,confirmDelete:'no'},{cookie:who.cookie,origin})).status,400);
  assert.equal(creates,2);
  const canc=(await tool(who,'lego_queue_render',{...stepRequest,idempotencyKey:'cancel-before-claim'})).data;
  const queuedDetail=await http('/portal/models/'+model.modelId+'?version='+second.data.versionId,{headers:{cookie:who.cookie}});
  assert.match(queuedDetail.bytes.toString(),/Queued/);
  assert.equal((await post('/portal/delete-version',{csrf,id:second.data.versionId,confirmDelete:'yes'},{cookie:who.cookie,origin})).status,409);
  assert.equal((await tool(who,'lego_cancel_job',{jobId:canc.id})).data.status,'cancelled');
  assert.equal((await dispatcher.once()).state,'idle');
  assert.equal(creates,2);
  const changed=(await tool(who,'lego_queue_render',{...stepRequest,idempotencyKey:'changed-account'})).data;
  await accounts.retest(owner);
  assert.equal((await dispatcher.once()).state,'failed');
  assert.equal((await tool(who,'lego_get_job',{jobId:changed.id})).data.safeError,'ACCOUNT_CHANGED');assert.equal(creates,2);
  const failedPage=await http('/portal/models/'+model.modelId+'?version='+second.data.versionId,{headers:{cookie:who.cookie}});
  const failedHtml=failedPage.bytes.toString();
  assert.match(failedHtml,/ACCOUNT_CHANGED/);assert.match(failedHtml,/Failed/);
  assert.ok(failedHtml.includes('/download/artifact/'+secondStep.id));
  assert.ok(!failedHtml.includes('/download/artifact/'+pdf.id));
  const projection=await lifecycle.versionHistory(owner,model.modelId,second.data.versionId,undefined,1);
  assert.equal(projection.jobs[0].id,changed.id);assert.equal(projection.jobs[0].status,'failed');
  assert.equal(projection.latest.find(a=>a.fileName==='step.png').id,secondStep.id);
  const p2=await lifecycle.versionHistory(owner,model.modelId,second.data.versionId,projection.nextCursor,1);
  assert.equal(p2.jobs[0].id,canc.id);
  const p3=await lifecycle.versionHistory(owner,model.modelId,second.data.versionId,p2.nextCursor,1);
  assert.equal(p3.jobs[0].id,k.id);assert.equal(p3.nextCursor,null);
  assert.equal(p3.latest.find(a=>a.fileName==='step.png').id,secondStep.id);
  assert.ok(failedHtml.indexOf('data-job="'+changed.id+'"')<failedHtml.indexOf('data-job="'+k.id+'"'));
  const quota=(await tool(who,'lego_get_quota',{})).data;
  assert.equal(quota.limits.jobsPer24h,4);
  assert.equal(quota.jobsLast24h,4);
  assert.equal(quota.activeJobs,0);
  assert.equal((await tool(who,'lego_queue_render',{...stepRequest,idempotencyKey:'over-custom-quota'})).data.code,'RESOURCE_LIMIT');
  assert.equal((await tool(who,'lego_queue_instructions',{...request,idempotencyKey:'over-custom-quota-pdf'})).data.code,'RESOURCE_LIMIT');
  assert.equal((await tool(who,'lego_queue_instructions',request)).data.id,j.id);
  assert.equal((await tool(who,'lego_get_quota',{})).data.jobsLast24h,4);
  assert.equal(creates,2);
  assert.equal((await tool(who,'lego_delete_version',{versionId:model.versionId,confirmDelete:true})).data.deleted,true);
  assert.equal((await tool(who,'lego_get_version',{versionId:model.versionId})).data.code,'NOT_FOUND');
  assert.equal((await http('/preview/artifact/'+firstModel.id,{headers:{cookie:who.cookie}})).status,404);
  assert.equal((await http('/preview/version/'+model.versionId,{headers:{cookie:who.cookie}})).status,404);
  assert.equal((await tool(who,'lego_list_artifacts',{versionId:model.versionId})).data.code,'NOT_FOUND');
  assert.equal((await tool(who,'lego_list_artifacts',{jobId:j.id})).data.artifacts.length,0);
  assert.equal((await tool(who,'lego_list_artifacts',{versionId:second.data.versionId})).data.artifacts.length,2);
  const receipt=(await tool(who,'lego_get_job',{jobId:j.id})).data;
  assert.equal(receipt.versionDeleted,true);assert.equal(receipt.modelId,model.modelId);
  assert.equal(receipt.versionId,model.versionId);assert.deepEqual(receipt.artifactIds,[]);
  assert.equal((await tool(who,'lego_get_model',{modelId:model.modelId})).data.latestVersionId,second.data.versionId);
  assert.equal((await tool(who,'lego_delete_version',{versionId:second.data.versionId,confirmDelete:true})).data.code,'JOB_CONFLICT');
  assert.equal((await tool(who,'lego_delete_model',{modelId:model.modelId,confirmDelete:true})).data.deleted,true);
  assert.equal((await tool(who,'lego_get_model',{modelId:model.modelId})).data.code,'NOT_FOUND');
  assert.equal((await tool(who,'lego_list_artifacts',{})).data.artifacts.length,0);
  assert.equal((await tool(who,'lego_queue_instructions',request)).data.id,j.id);
  assert.equal((await dispatcher.once()).state,'idle');
  assert.equal((await tool(who,'lego_get_quota',{})).data.sourceBytes,0);
  // The new portal deletes the logical model only with explicit confirmation.
  const portalFixture=await tool(who,'lego_create_model',{name:'Portal delete fixture',text:source.toString('utf8')});
  assert.equal(portalFixture.error,false);
  assert.equal((await post('/portal/delete-model',{csrf,id:portalFixture.data.modelId,confirmDelete:'yes'},{cookie:who.cookie,origin})).status,303);
  assert.equal((await tool(who,'lego_get_model',{modelId:portalFixture.data.modelId})).data.code,'NOT_FOUND');
  assert.equal((await tool(who,'lego_get_quota',{})).data.sourceBytes,0);
  assert.equal(creates,2);
  await writeFile(process.env.TEST_DISPATCH_REPORT,JSON.stringify({status:'PASS',mcpPortal:true,ownerDeletion:true,noReplayAfterDeletion:true,accountRevisionBinding:true,sourceSha256:sha256(source),release,creates,terminations,artifacts:output,step:{sha256:img.meta.sha256,width:img.meta.width,height:img.meta.height}},null,2)+'\n');
});
