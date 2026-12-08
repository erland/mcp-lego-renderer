import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {createServer,request} from 'node:https';
import {request as httpRequest} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFile,mkdtemp,rm,chmod,writeFile,symlink,unlink,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {Repositories,owned,assertRuntimeRole} from '../dist/repositories.js';
import {AuthStore,assertAuthRole,opaque,challenge} from '../dist/auth/store.js';
import {Tokens} from '../dist/auth/tokens.js';
import {Settings} from '../dist/auth/settings.js';
import {configuration} from '../dist/auth/config.js';
import {oauthApp} from '../dist/auth/server.js';
import {PrivateStorage,sha256} from '../dist/files/storage.js';
import {localPreflight} from '../dist/files/preflight.js';
import {NativeDownloader} from '../dist/files/native.js';
import {Transfers} from '../dist/files/transfer.js';

const required=['TEST_MIGRATION_DATABASE_URL','TEST_DATABASE_URL','TEST_AUTH_DATABASE_URL','TEST_WORKER_RESULT','LEGO_INSPECT_SCRIPT','LEGO_LDRAW_DIR'];
for(const name of required)if(!process.env[name])throw Error('Required integration environment: '+name);
const origin='https://lego.example.test',resource=origin+'/mcp',redirect='https://client.example.test/callback';
const source=await readFile(new URL('../../pdf-poc/fixtures/instructions.mpd',import.meta.url));
const result=process.env.TEST_WORKER_RESULT;
const manifest=JSON.parse(await readFile(join(result,'manifest.json'),'utf8'));
const artifacts=new Map(await Promise.all(manifest.artifacts.map(async a=>[a.file,await readFile(join(result,a.file))])));
assert.equal(manifest.command,'all');assert.equal(manifest.source_sha256,sha256(source));
test('DEV-007 actual worker artifacts, PostgreSQL, OAuth bearer MCP and session downloads',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'lego-transfer-'));
  const db=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:3});
  const admin=new pg.Pool({connectionString:process.env.TEST_MIGRATION_DATABASE_URL,max:2});
  const authDb=new pg.Pool({connectionString:process.env.TEST_AUTH_DATABASE_URL,max:3});
  let app,tls;
  t.after(async()=>{if(app)await app.close();if(tls){tls.closeAllConnections();await new Promise(r=>tls.close(r));}await Promise.all([db.end(),admin.end(),authDb.end()]);await rm(dir,{recursive:true,force:true});});
  await migrate(admin);await assertRuntimeRole(db);await assertAuthRole(authDb);
  const key=join(dir,'key.pem'),crt=join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',crt,'-days','1','-subj','/CN=files.example.com','-addext','subjectAltName=DNS:files.example.com'],{stdio:'ignore'});
  const ca=await readFile(crt);let hits=0;
  tls=createServer({key:await readFile(key),cert:ca},(req,res)=>{
    hits++;assert.equal(req.headers.host,'files.example.com');assert.equal(req.headers.authorization,undefined);
    res.writeHead(200,{'content-length':source.length});res.end(source);
  });
  await new Promise(r=>tls.listen(0,'127.0.0.1',r));
  const dl=new NativeDownloader(async()=>[{address:'8.8.8.8',family:4}],options=>{
    assert.equal(options.hostname,'8.8.8.8');assert.equal(options.servername,'files.example.com');
    return new Promise((ok,fail)=>{const req=request({...options,hostname:'127.0.0.1',port:tls.address().port,ca},ok);req.on('error',fail);req.end();});
  },3000,new Set(['files.example.com']));
  const storage=await PrivateStorage.create(join(dir,'private'));
  const inspect=localPreflight('/usr/bin/python3',process.env.LEGO_INSPECT_SCRIPT,process.env.LEGO_LDRAW_DIR);
  const repo=new Repositories(db),files=new Transfers(db,repo,storage,inspect,dl,origin);
  const store=new AuthStore(authDb,true);
  const keys=generateKeyPairSync('ed25519');
  const cfg=configuration({PUBLIC_ORIGIN:origin,OAUTH_ALLOWED_REDIRECT_URIS:redirect,GOOGLE_ALLOWED_EMAILS:'test@example.test',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',OAUTH_SIGNING_KEY:keys.privateKey.export({format:'der',type:'pkcs8'}).toString('base64')});
  await store.initializePolicy(cfg.google.allowedEmails,cfg.redirects);
  const tokens=await Tokens.create(store,origin,resource,cfg.key);
  // Create sessions and grants through the real store. DEV-006 separately covers OIDC browser exchange.
  const client=await store.register([redirect]);
  async function identity(subject,scope){
    const verifier=opaque(),r=await store.login('https://accounts.google.com',subject,{client_id:client,redirect_uri:redirect,challenge:challenge(verifier),scope,resource,state:opaque()});
    const c=await store.consent(r.consent,r.session,r.owner,true);
    const grant=await store.exchange(c.code,client,redirect,challenge(verifier),resource);
    return {owner:r.owner,cookie:'__Host-lego-session='+r.session,token:(await tokens.issue(grant)).access_token,refresh:grant.refresh};
  }
  const subjectA='transfer-alpha-'+randomUUID();
  const a=await identity(subjectA,'lego:read lego:write'),b=await identity('transfer-bravo-'+randomUUID(),'lego:read');
  const noGoogle={authorization(){throw Error('Not used');},async identity(){throw Error('Not used');}};
  app=oauthApp(cfg,store,tokens,noGoogle,new Settings(db),repo,files);
  const base=await app.listen({host:'127.0.0.1',port:0});
  function http(path,{method='GET',headers={},body}={}){
    return new Promise((ok,fail)=>{const req=httpRequest(new URL(path,base),{method,headers:{host:new URL(origin).host,...headers}},res=>{const parts=[];res.on('data',c=>parts.push(c));res.on('end',()=>ok({status:res.statusCode,headers:res.headers,bytes:Buffer.concat(parts)}));});req.on('error',fail);req.setTimeout(30000,()=>req.destroy(Error('timeout')));req.end(body);});
  }
  async function tool(who,name,args){
    const r=await http('/mcp',{method:'POST',headers:{authorization:'Bearer '+who.token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
    assert.equal(r.status,200,r.bytes.toString());const text=r.bytes.toString(),line=text.split('\n').find(x=>x.startsWith('data:'));
    const p=JSON.parse(line?line.slice(5).trim():text);assert.ok(p.result,JSON.stringify(p));
    return {error:p.result.isError??false,data:JSON.parse(p.result.content[0].text),content:p.result.content,raw:text};
  }
  const upload=(who,body)=>tool(who,'lego_create_model',body);
  const signed=async(who,kind,id)=>tool(who,'lego_get_download_link',{kind,id});
  const signedPath=link=>{
    const url=new URL(link.url);
    assert.equal(url.origin,origin);assert.equal(url.pathname,'/download/signed');
    assert.ok(url.searchParams.get('token'));
    return url.pathname+url.search;
  };
  let models,jobId,ids;
  await t.test('three input transports preserve exact bytes and preflight; invalid input never creates jobs',async()=>{
    models=[];
    for(const input of [{text:source.toString('utf8')},{base64:source.toString('base64')},{file:{file_id:'fixture-file',download_url:'https://files.example.com/model?signed=secret-test-value',file_name:'../../untrusted.mpd',mime_type:'application/octet-stream'}}]){
      const r=await upload(a,{name:'Fixture',description:'Original fixture',comment:'Initial version',...input});
      assert.equal(r.error,false,r.raw);assert.equal(r.data.sourceSha256,sha256(source));assert.equal(r.data.sourceBytes,source.length);
      assert.equal(r.data.parts,4);assert.equal(r.data.steps,5);assert.equal(r.data.hasSequence,true);
      assert.ok(!r.raw.includes('secret-test-value'));models.push(r.data);
    }
    assert.equal(hits,1);assert.equal(new Set(models.map(m=>m.modelId)).size,3);
    const deny=await upload(b,{name:'Denied',text:source.toString()});assert.equal(deny.data.code,'INSUFFICIENT_SCOPE');
    for(const input of [{text:source.toString(),base64:source.toString('base64')},{base64:'YQ'},{base64:'===='},{text:'<html>not an MPD</html>'},{text:'0 bad\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 ../../escape.dat\n'},{text:'0 missing\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 definitely-missing-007.dat\n'},{file:{file_id:'bad',download_url:'https://127.0.0.1/model'}}]){
      const r=await upload(a,{name:'Invalid',...input});assert.equal(r.error,true,r.raw);
    }
    assert.equal((await repo.listModels(a.owner)).models.length,3);
    assert.equal((await owned(db,a.owner,c=>c.query('SELECT id FROM lego.jobs'))).rowCount,0);
    assert.deepEqual(await storage.read(a.owner,sha256(source),source.length),source);
    assert.equal((await stat(join(storage.root,a.owner,sha256(source)))).mode&0o777,0o400);
    const path='/download/version/'+models[0].versionId;
    assert.equal(models[0].downloadPath,origin+path);
    assert.equal((await http('/download/model/'+models[0].versionId,{headers:{cookie:a.cookie}})).status,404);
    assert.equal((await http('/download/version/'+models[0].modelId,{headers:{cookie:a.cookie}})).status,404);
    assert.equal((await http(path)).status,401);
    assert.equal((await http(path,{headers:{authorization:'Bearer '+a.token}})).status,401);
    assert.equal((await http(path,{headers:{cookie:b.cookie}})).status,404);
    const r=await http(path,{headers:{cookie:a.cookie}});assert.equal(r.status,200);assert.deepEqual(r.bytes,source);
    assert.match(r.headers['content-disposition'],/attachment/);
    const foreign=await tool(b,'lego_get_model',{modelId:models[0].modelId});assert.equal(foreign.data.code,'NOT_FOUND');
    for(const m of models){
      const fetched=await tool(a,'lego_get_version_source',{versionId:m.versionId});
      assert.equal(fetched.error,false);assert.equal(fetched.data.encoding,'utf-8');
      assert.deepEqual(Buffer.from(fetched.data.text,'utf8'),source);
      assert.equal(fetched.data.sourceSha256,sha256(source));
      assert.equal(fetched.data.sourceBytes,source.length);
    }
    const forbidden=await tool(b,'lego_get_version_source',{versionId:models[0].versionId});
    assert.equal(forbidden.data.code,'NOT_FOUND');
    assert.deepEqual(forbidden.data,(await tool(b,'lego_get_version_source',{versionId:randomUUID()})).data);
    const modelId=models[0].versionId;
    await admin.query('UPDATE lego.model_versions SET source_bytes=65537 WHERE owner_id=$1 AND id=$2',[a.owner,modelId]);
    try{
      assert.equal((await tool(a,'lego_get_version_source',{versionId:modelId})).data.code,'RESOURCE_LIMIT');
      assert.equal((await http('/preview/version/'+modelId,{headers:{cookie:a.cookie}})).status,429);
    }
    finally{await admin.query('UPDATE lego.model_versions SET source_bytes=$3 WHERE owner_id=$1 AND id=$2',[a.owner,modelId,source.length]);}
    const preview='/preview/version/'+models[0].versionId;
    const viewed=await http(preview,{headers:{cookie:a.cookie,accept:'text/html'}});
    assert.equal(viewed.status,200);assert.match(viewed.headers['content-type'],/^text\/html/);
    assert.ok(viewed.bytes.toString().includes('Download complete file'));
    assert.equal((await http(preview,{headers:{cookie:b.cookie}})).status,404);
    assert.equal((await http(preview,{headers:{authorization:'Bearer '+a.token}})).status,401);
    assert.equal((await http(preview,{headers:{accept:'text/html'}})).headers.location,'/settings/login?download='+encodeURIComponent(preview));
    assert.equal((await http(preview+'?resume=1',{headers:{accept:'text/html'}})).status,401);
    assert.equal((await http(preview+'?token=bogus',{headers:{cookie:a.cookie}})).status,404);
    const first=await http(path,{headers:{accept:'text/html'}});
    assert.equal(first.status,303);assert.equal(first.headers.location,'/settings/login?download='+encodeURIComponent(path));
    assert.equal((await http(path+'?resume=1',{headers:{accept:'text/html'}})).status,401);
  });
  await t.test('C1 MCP logical model and immutable version lifecycle',async()=>{
    const first=models[0],text=source.toString('utf8');
    assert.notEqual(first.modelId,first.versionId);
    assert.equal((await tool(a,'lego_get_model',{modelId:first.versionId})).data.code,'NOT_FOUND');
    assert.equal((await tool(a,'lego_get_version',{versionId:first.modelId})).data.code,'NOT_FOUND');
    assert.equal((await tool(b,'lego_upload_version',{modelId:first.modelId,text})).data.code,'INSUFFICIENT_SCOPE');
    const before=(await tool(a,'lego_list_models',{query:'fixture',sort:'name',limit:1})).data;
    assert.equal(before.models.length,1);assert.ok(before.nextCursor);
    const next=(await tool(a,'lego_list_models',{query:'fixture',sort:'name',limit:1,cursor:before.nextCursor})).data;
    assert.notEqual(next.models[0].modelId,before.models[0].modelId);
    const up=await tool(a,'lego_upload_version',{modelId:first.modelId,comment:'second',text});
    assert.equal(up.error,false,up.raw);assert.equal(up.data.modelId,first.modelId);assert.equal(up.data.versionNumber,2);
    assert.notEqual(up.data.versionId,first.versionId);
    const listed=(await tool(a,'lego_list_versions',{modelId:first.modelId,limit:1})).data;
    assert.equal(listed.versions[0].versionId,up.data.versionId);assert.ok(listed.nextCursor);
    assert.equal((await tool(a,'lego_list_versions',{modelId:first.modelId,cursor:listed.nextCursor})).data.versions[0].versionId,first.versionId);
    const m=(await tool(a,'lego_get_model',{modelId:first.modelId})).data;
    assert.equal(m.latestVersionId,up.data.versionId);assert.equal(m.versionCount,2);
    assert.equal(m.description,'Original fixture');
    assert.equal((await tool(a,'lego_get_version',{versionId:first.versionId})).data.comment,'Initial version');
    assert.equal((await tool(a,'lego_get_version',{versionId:up.data.versionId})).data.comment,'second');
    assert.equal((await tool(a,'lego_rename_model',{modelId:first.modelId,name:'Renamed fixture',description:'private model'})).data.name,'Renamed fixture');
    assert.equal((await tool(a,'lego_get_version',{versionId:first.versionId})).data.name,'Renamed fixture');
    assert.equal((await tool(a,'lego_get_version_source',{versionId:first.versionId})).data.name,'Renamed fixture');
    assert.equal((await tool(a,'lego_get_model',{modelId:first.modelId})).data.description,'private model');
    assert.equal((await tool(b,'lego_list_versions',{modelId:first.modelId})).data.code,'NOT_FOUND');
    assert.equal((await tool(b,'lego_get_version',{versionId:up.data.versionId})).data.code,'NOT_FOUND');
    assert.deepEqual(Buffer.from((await tool(a,'lego_get_version_source',{versionId:up.data.versionId})).data.text),source);
    assert.equal((await owned(db,a.owner,c=>c.query('SELECT id FROM lego.jobs'))).rowCount,0);
  });
  await t.test('signed model download is explicitly requested, owner-scoped, bounded and revocable',async()=>{
    const modelId=models[0].versionId;
    const foreign=await signed(b,'version',modelId);
    assert.equal(foreign.data.code,'NOT_FOUND');
    assert.deepEqual(foreign.data,(await signed(b,'version',randomUUID())).data);
    const noauth=await http('/mcp',{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'lego_get_download_link',arguments:{kind:'version',id:modelId}}})});
    assert.equal(noauth.status,401);
    const readOnly=await identity(subjectA,'lego:read');
    const legacyKind=await http('/mcp',{method:'POST',headers:{authorization:'Bearer '+readOnly.token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'lego_get_download_link',arguments:{kind:'model',id:modelId}}})});
    assert.equal(legacyKind.status,200);
    const legacyText=legacyKind.bytes.toString(),legacyLine=legacyText.split('\n').find(x=>x.startsWith('data:'));
    const legacyRpc=JSON.parse(legacyLine?legacyLine.slice(5).trim():legacyText);
    assert.ok(legacyRpc.error||legacyRpc.result?.isError===true);
    assert.equal((await signed(readOnly,'version',models[0].modelId)).data.code,'NOT_FOUND');
    const issued=await signed(readOnly,'version',modelId);
    assert.equal(issued.error,false);
    assert.equal(issued.data.sha256,sha256(source));
    assert.equal(issued.data.sizeBytes,source.length);
    assert.equal(issued.data.filename,'model.mpd');
    assert.equal(issued.data.kind,'version');
    assert.equal(issued.data.modelId,models[0].modelId);
    assert.equal(issued.data.versionId,modelId);assert.equal(issued.data.versionNumber,1);
    const remaining=Date.parse(issued.data.expiresAt)-Date.now();
    assert.ok(remaining>0&&remaining<=600000);
    const path=signedPath(issued.data);
    const r=await http(path);
    assert.equal(r.status,200);assert.deepEqual(r.bytes,source);
    assert.match(r.headers['content-disposition'],/attachment/);
    assert.equal(r.headers['referrer-policy'],'no-referrer');
    assert.match(r.headers['cache-control'],/no-store/);
    assert.match(r.headers['x-robots-tag'],/noindex/);
    const tampered=path.slice(0,-1)+(path.endsWith('A')?'B':'A');
    assert.equal((await http(tampered)).status,404);
    assert.equal((await http(path+'&token=invalid')).status,404);
    assert.equal((await http(path+'&extra=1')).status,404);
    assert.equal((await http('/download/signed')).status,404);
    assert.equal((await http('/download/signed?token=invalid')).status,404);
    assert.equal((await http('/download/signed?token='+('a'.repeat(2049)))).status,404);
    // Link is a capability: a browser with a different login can fetch
    // it if deliberately given the full link, but cannot create one.
    assert.deepEqual((await http(path,{headers:{cookie:b.cookie}})).bytes,source);
    await store.revoke(readOnly.refresh,client);
    assert.equal((await http(path)).status,404);
    assert.equal((await signed(a,'version',modelId)).error,false);
  });
  await t.test('trusted worker handoff validates manifest, type, owner, hash and atomic metadata',async()=>{
    const j=await repo.reserveJob(a.owner,{modelId:models[0].versionId,kind:'instructions',idempotencyKey:'transfer-worker',options:{pageSize:'A4'}});
    jobId=j.id;
    await assert.rejects(files.publishWorkerResult(b.owner,jobId,manifest,artifacts),/NOT_FOUND/);
    await assert.rejects(files.publishWorkerResult(a.owner,jobId,{...manifest,source_sha256:'f'.repeat(64)},artifacts),/INTEGRITY_FAILED/);
    const corrupt=new Map(artifacts);const bad=Buffer.from(corrupt.get('instructions.pdf'));bad[20]^=1;corrupt.set('instructions.pdf',bad);
    await assert.rejects(files.publishWorkerResult(a.owner,jobId,manifest,corrupt),/INTEGRITY_FAILED/);
    await assert.rejects(files.publishWorkerResult(a.owner,jobId,{...manifest,artifacts:manifest.artifacts.map(x=>x.file==='model.png'?{...x,width:99}:x)},artifacts),/INTEGRITY_FAILED/);
    assert.deepEqual((await repo.getJob(a.owner,jobId)).artifactIds,[]);
    ids=await files.publishWorkerResult(a.owner,jobId,manifest,artifacts);assert.equal(ids.length,4);
    await assert.rejects(files.publishWorkerResult(a.owner,jobId,manifest,artifacts),/INTEGRITY_FAILED/);
  });
  await t.test('actual PNG image block and PDF/CSV download are byte-identical to renderer output; tamper fails closed',async()=>{
    const metas=await Promise.all(ids.map(id=>files.artifactInfo(a.owner,id)));
    const png=metas.find(x=>x.fileName==='model.png'),pdf=metas.find(x=>x.fileName==='instructions.pdf');
    const r=await tool(a,'lego_get_render_image',{artifactId:png.id});assert.equal(r.error,false,r.raw);
    assert.equal(r.content[1].type,'image');assert.equal(r.content[1].mimeType,'image/png');
    assert.deepEqual(Buffer.from(r.content[1].data,'base64'),artifacts.get('model.png'));
    assert.equal(r.data.modelId,models[0].modelId);assert.equal(r.data.versionId,models[0].versionId);
    assert.equal(r.data.jobId,jobId);assert.equal(r.data.sourceSha256,sha256(source));
    assert.equal(r.data.sha256,sha256(artifacts.get('model.png')));assert.equal(r.data.width,1000);assert.equal(r.data.height,800);
    const foreign=await tool(b,'lego_get_render_image',{artifactId:png.id});
    assert.deepEqual(foreign.data,(await tool(b,'lego_get_render_image',{artifactId:randomUUID()})).data);
    assert.equal(foreign.data.code,'NOT_FOUND');
    for(const m of metas){
      const issued=await signed(a,'artifact',m.id);
      assert.equal(issued.error,false);
      assert.equal(issued.data.sha256,m.sha256);
      assert.equal(issued.data.sizeBytes,m.bytes);
      assert.equal(issued.data.filename,m.fileName);
      assert.equal(issued.data.modelId,models[0].modelId);
      assert.equal(issued.data.versionId,models[0].versionId);
      assert.equal(issued.data.versionNumber,1);
      assert.equal(issued.data.jobId,jobId);
      const downloaded=await http(signedPath(issued.data));
      assert.equal(downloaded.status,200);
      assert.deepEqual(downloaded.bytes,artifacts.get(m.fileName));
      assert.equal((await signed(b,'artifact',m.id)).data.code,'NOT_FOUND');
      const path='/download/artifact/'+m.id;
      const r=await http(path,{headers:{cookie:a.cookie}});assert.equal(r.status,200);assert.deepEqual(r.bytes,artifacts.get(m.fileName));
      assert.equal(sha256(r.bytes),m.sha256);assert.match(r.headers['cache-control'],/no-store/);
      assert.equal((await http(path,{headers:{cookie:b.cookie}})).status,404);
      assert.equal((await http(path)).status,401);
      const preview='/preview/artifact/'+m.id;
      const view=await http(preview,{headers:{cookie:a.cookie,accept:'text/html'}});
      assert.equal(view.status,200,m.fileName);
      assert.match(view.headers['cache-control'],/no-store/);
      assert.equal(view.headers['x-content-type-options'],'nosniff');
      assert.match(view.headers['x-robots-tag'],/noindex/);
      assert.equal(view.headers['referrer-policy'],'no-referrer');
      assert.match(view.headers['content-security-policy'],/default-src 'none'/);
      if(m.fileName==='model.png'||m.fileName==='instructions.pdf'){
        assert.equal(view.headers['content-type'],m.mediaType);
        assert.match(view.headers['content-disposition'],/^inline;/);
        assert.deepEqual(view.bytes,artifacts.get(m.fileName));
      }else{
        assert.match(view.headers['content-type'],/^text\/html/);
        assert.match(view.bytes.toString(),m.fileName==='bom.csv'?/<table class="preview-table">/:/<pre class="preview-text">/);
        assert.match(view.bytes.toString(),/Download complete file/);
      }
      assert.equal((await http(preview,{headers:{cookie:b.cookie}})).status,404);
      assert.equal((await http(preview,{headers:{authorization:'Bearer '+a.token}})).status,401);
      assert.equal((await http(preview,{headers:{accept:'image/png'}})).status,401);
    }
    const csv=metas.find(x=>x.fileName==='bom.csv');
    const json=metas.find(x=>x.fileName==='model.json');
    for(const aMeta of [csv,json]){
      await admin.query('UPDATE lego.artifacts SET bytes=65537 WHERE owner_id=$1 AND id=$2',[a.owner,aMeta.id]);
      try{assert.equal((await http('/preview/artifact/'+aMeta.id,{headers:{cookie:a.cookie}})).status,429);}
      finally{await admin.query('UPDATE lego.artifacts SET bytes=$3 WHERE owner_id=$1 AND id=$2',[a.owner,aMeta.id,aMeta.bytes]);}
    }
    assert.equal((await http('/preview/artifact/'+randomUUID(),{headers:{cookie:a.cookie}})).status,404);
    const pdfLink=signedPath((await signed(a,'artifact',pdf.id)).data);
    const modelLink=signedPath((await signed(a,'version',models[0].versionId)).data);
    const pngLink=signedPath((await signed(a,'artifact',png.id)).data);
    const p=join(storage.root,a.owner,pdf.sha256),bad=Buffer.from(artifacts.get('instructions.pdf'));bad[20]^=1;
    await chmod(p,0o600);await writeFile(p,bad);await chmod(p,0o400);
    assert.equal((await http('/download/artifact/'+pdf.id,{headers:{cookie:a.cookie}})).status,409);
    assert.equal((await http(pdfLink)).status,404);
    assert.equal((await http('/preview/artifact/'+pdf.id,{headers:{cookie:a.cookie}})).status,409);
    const original=join(storage.root,a.owner,sha256(source));
    const altered=Buffer.from(source);altered[0]^=1;
    await chmod(original,0o600);await writeFile(original,altered);await chmod(original,0o400);
    assert.equal((await tool(a,'lego_get_version_source',{versionId:models[0].versionId})).data.code,'INTEGRITY_FAILED');
    assert.equal((await http(modelLink)).status,404);
    assert.equal((await http('/preview/version/'+models[0].versionId,{headers:{cookie:a.cookie}})).status,409);
    const q=join(storage.root,a.owner,png.sha256);await unlink(q);await symlink(p,q);
    assert.equal((await tool(a,'lego_get_render_image',{artifactId:png.id})).data.code,'INTEGRITY_FAILED');
    assert.equal((await http('/download/artifact/'+png.id,{headers:{cookie:a.cookie}})).status,409);
    assert.equal((await http(pngLink)).status,404);
    assert.equal((await http('/preview/artifact/'+png.id,{headers:{cookie:a.cookie}})).status,409);
  });
  await t.test('policy change invalidates links without resurrection on A -> B -> A',async()=>{
    const metas=await Promise.all(ids.map(id=>files.artifactInfo(a.owner,id)));
    const csv=metas.find(x=>x.fileName==='bom.csv');
    const path=signedPath((await signed(a,'artifact',csv.id)).data);
    assert.equal((await http(path)).status,200);
    const changed=new AuthStore(authDb,true);
    await changed.initializePolicy(new Set(['changed@example.test']),cfg.redirects);
    assert.equal((await http(path)).status,404);
    const restored=new AuthStore(authDb,true);
    await restored.initializePolicy(cfg.google.allowedEmails,cfg.redirects);
    assert.equal((await http(path)).status,404);
  });
  const evidence={sourceSha256:sha256(source),transportModels:models.length,artifacts:manifest.artifacts.map(x=>({file:x.file,bytes:x.bytes,sha256:x.sha256})),status:'PASS'};
  if(process.env.TEST_TRANSFER_REPORT)await writeFile(process.env.TEST_TRANSFER_REPORT,JSON.stringify(evidence,null,2)+'\n');
});
