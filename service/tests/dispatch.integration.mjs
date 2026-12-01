import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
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
const required=['TEST_MIGRATION_DATABASE_URL','TEST_DATABASE_URL','TEST_MODAL_DATABASE_URL','TEST_DISPATCH_DATABASE_URL','TEST_WORKER_RESULT','LEGO_INSPECT_SCRIPT','LEGO_LDRAW_DIR','TEST_DISPATCH_REPORT'];
for(const name of required)if(!process.env[name])throw Error('Missing integration environment '+name);
const docker=async(args,encoding='utf8')=>(await promisify(execFile)('docker',args,{encoding,maxBuffer:40*1024*1024,timeout:390000})).stdout;
const source=await readFile(new URL('../../pdf-poc/fixtures/instructions.mpd',import.meta.url));
const baseline=JSON.parse(await readFile(join(process.env.TEST_WORKER_RESULT,'manifest.json'),'utf8'));
const release={image:'ghcr.io/example/lego-worker@sha256:'+'a'.repeat(64),rendererSourceSha256:baseline.provenance.renderer_source_sha256,ldrawSha256:baseline.provenance.ldraw_sha256};
test('DEV-009 actual offline Docker render through simulated Modal SDK and real dispatcher',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lego-dispatch-'));
  const admin=new pg.Pool({connectionString:process.env.TEST_MIGRATION_DATABASE_URL,max:2}),db=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:2}),modalDb=new pg.Pool({connectionString:process.env.TEST_MODAL_DATABASE_URL,max:2}),dispatchDb=new pg.Pool({connectionString:process.env.TEST_DISPATCH_DATABASE_URL,max:3});
  const running=new Set();
  t.after(async()=>{for(const name of running)await docker(['rm','-f',name]).catch(()=>{});await Promise.all([admin.end(),db.end(),modalDb.end(),dispatchDb.end()]);await rm(dir,{recursive:true,force:true});});
  await migrate(admin);await assertDispatchRole(dispatchDb);
  const repo=new Repositories(db),storage=await PrivateStorage.create(join(dir,'private'));
  const inspect=localPreflight('/usr/bin/python3',process.env.LEGO_INSPECT_SCRIPT,process.env.LEGO_LDRAW_DIR);
  const upload=new Transfers(db,repo,storage,inspect),files=new Transfers(dispatchDb,new Repositories(dispatchDb),storage,inspect);
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),async()=>{},'');
  const owner=randomUUID(),credential={tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()};
  await accounts.connect(owner,credential);
  const model=await upload.upload(owner,{name:'Actual dispatcher fixture',text:source.toString('utf8')});
  const queue=new DispatchQueue(dispatchDb,release);
  assert.equal(await queue.claim(),null);
  let creates=0,terminations=0;
  const factory=creds=>{
    assert.deepEqual(creds,credential);
    return {apps:{async fromName(_name,opts){assert.deepEqual(opts,{createIfMissing:false});return {};}},
      images:{fromRegistry(uri){assert.equal(uri,release.image);return {};}},
      sandboxes:{async create(_a,_i,opts){
        creates++;
        assert.equal(opts.blockNetwork,true);assert.equal(opts.runtime,'gvisor');assert.equal(opts.cpuLimit,2);assert.equal(opts.memoryLimitMiB,2048);
        assert.deepEqual(opts.secrets,[]);assert.deepEqual(opts.volumes,{});assert.equal(opts.includeOidcIdentityToken,false);
        const name='lego-test-'+randomUUID();running.add(name);
        await docker(['run','-d','--name',name,'--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges','--cpus','2','--memory','2g','--memory-swap','2g','--pids-limit','128','--tmpfs','/tmp:rw,nosuid,nodev,size=512m,mode=1777','--entrypoint','/bin/sleep','lego-worker:dev004','480']);
        assert.equal((await docker(['inspect',name,'--format','{{.HostConfig.NetworkMode}}'])).trim(),'none');
        return {sandboxId:'sb-'+name,
          filesystem:{
            async writeBytes(data,path){assert.equal(path,'/tmp/lego-job/in/model.mpd');await new Promise((ok,fail)=>{const p=spawn('docker',['exec','-i',name,'tee',path],{stdio:['pipe','ignore','ignore']});p.once('error',fail);p.once('close',code=>code===0?ok():fail(Error('write failed')));p.stdin.on('error',fail);p.stdin.end(data);});},
            async readBytes(path){assert.match(path,/^\/tmp\/lego-job\/out\/result\/(?:manifest\.json|model\.json|model\.png|step\.png|instructions\.pdf|bom\.csv)$/);return docker(['exec',name,'cat',path],'buffer');}
          },
          async exec(cmd){assert.equal(cmd[0],'python3');assert.equal(cmd[1],'-m');const out=await docker(['exec',name,...cmd]);return {stdout:{async readText(){return out;}},async wait(){return 0;}};},
          async terminate(params){assert.deepEqual(params,{wait:true});await docker(['rm','-f',name]);running.delete(name);terminations++;return 137;}
        };
      }},close(){}
    };
  };
  const dispatcher=new Dispatcher(queue,accounts,files,new ModalController(factory),420000,1000);
  const request={modelId:model.modelId,kind:'instructions',options:{pageSize:'A4'},idempotencyKey:'actual-instructions'};
  const j=await repo.reserveJob(owner,request,release);
  assert.equal((await dispatcher.once()).state,'completed');
  assert.equal(creates,1);assert.equal(terminations,1);assert.equal(running.size,0);
  const completed=await repo.getJob(owner,j.id);
  assert.equal(completed.status,'completed');assert.equal(completed.artifactIds.length,4);
  const output=[];
  for(const id of completed.artifactIds){
    const f=await upload.artifactBytes(owner,id);
    const data=f.data,meta=f.meta;
    assert.equal(sha256(data),meta.sha256);
    assert.equal(data.length,meta.bytes);
    const original=baseline.artifacts.find(x=>x.file===f.name);
    if(f.name!=='instructions.pdf')assert.equal(meta.sha256,original.sha256);
    else assert.ok(data.toString('ascii',0,5)==='%PDF-');
    output.push({file:f.name,sha256:meta.sha256,bytes:data.length});
  }
  assert.equal((await repo.reserveJob(owner,request,release)).id,j.id);
  assert.equal((await dispatcher.once()).state,'idle');
  assert.equal(creates,1);
  const k=await repo.reserveJob(owner,{modelId:model.modelId,kind:'render',options:{views:['iso'],width:640,height:480,step:2},idempotencyKey:'actual-step'},release);
  assert.equal((await dispatcher.once()).state,'completed');
  const step=await repo.getJob(owner,k.id);assert.equal(step.artifactIds.length,2);
  const images=await Promise.all(step.artifactIds.map(id=>upload.artifactInfo(owner,id)));
  const img=await upload.image(owner,images.find(a=>a.fileName==='step.png').id);
  assert.equal(img.meta.width,640);assert.equal(img.meta.height,480);
  assert.equal(creates,2);assert.equal(terminations,2);assert.equal(running.size,0);
  await writeFile(process.env.TEST_DISPATCH_REPORT,JSON.stringify({status:'PASS',sourceSha256:sha256(source),release,creates,terminations,artifacts:output,step:{sha256:img.meta.sha256,width:img.meta.width,height:img.meta.height}},null,2)+'\n');
});
