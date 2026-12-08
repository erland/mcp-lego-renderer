// Real WebKit browser + local HTTPS reverse proxy + production HTML/routes.
// Disposable PostgreSQL, fake OIDC identity and read-only Modal verifier.
// No production network, no provider credentials, no rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,randomUUID} from 'node:crypto';
import {readFile,mkdtemp,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:https';
import {request} from 'node:http';
import {createRequire} from 'node:module';
import pg from 'pg';
import {migrate} from '../dist/migrations.js';
import {AuthStore,opaque,challenge} from '../dist/auth/store.js';
import {Tokens} from '../dist/auth/tokens.js';
import {configuration} from '../dist/auth/config.js';
import {oauthApp} from '../dist/auth/server.js';
import {Settings} from '../dist/auth/settings.js';
import {Repositories,owned} from '../dist/repositories.js';
import {deflateSync} from 'node:zlib';
import {PrivateStorage,sha256} from '../dist/files/storage.js';
import {Transfers} from '../dist/files/transfer.js';
import {Lifecycle} from '../dist/jobs/lifecycle.js';
import {CredentialCipher} from '../dist/modal/credentials.js';
import {ModalAccounts} from '../dist/modal/accounts.js';
const env=['TEST_MIGRATION_DATABASE_URL','TEST_DATABASE_URL','TEST_AUTH_DATABASE_URL','TEST_MODAL_DATABASE_URL',
  'LEGO_BROWSER_CERT','LEGO_BROWSER_KEY','LEGO_BROWSER_REQUIRE'];
for(const name of env)if(!process.env[name])throw Error('Missing browser fixture input '+name);
const {webkit}=createRequire(process.env.LEGO_BROWSER_REQUIRE)('playwright');

test('WebKit submits real consent, settings, Modal and portal forms over HTTPS',async t=>{
  const [admin,db,authDb,modalDb]=env.slice(0,4).map(n=>new pg.Pool({connectionString:process.env[n],max:3}));
  const dir=await mkdtemp(join(tmpdir(),'lego-browser-'));
  let app,browser,proxy,backend;
  const entries=[],original=console.info;
  console.info=(line)=>entries.push(String(line));
  t.after(async()=>{
    console.info=original;
    if(browser)await browser.close();
    if(proxy)await new Promise(resolve=>proxy.close(resolve));
    if(app)await app.close();
    await Promise.all([admin.end(),db.end(),authDb.end(),modalDb.end()]);
    await rm(dir,{recursive:true,force:true});
  });
  await migrate(admin);
  // Real browser TLS/Origin semantics, with a test-only loopback proxy.
  proxy=createServer({key:await readFile(process.env.LEGO_BROWSER_KEY),cert:await readFile(process.env.LEGO_BROWSER_CERT)},(req,res)=>{
    const up=request(new URL(req.url,backend),{method:req.method,headers:req.headers},response=>{
      res.writeHead(response.statusCode,response.headers);response.pipe(res);
    });
    up.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end();});
    req.pipe(up);
  });
  await new Promise((resolve,reject)=>{proxy.once('error',reject);proxy.listen(0,'127.0.0.1',resolve);});
  const origin='https://127.0.0.1:'+proxy.address().port,resource=origin+'/mcp',redirect=origin+'/settings';
  const signing=generateKeyPairSync('ed25519'),cfg=configuration({PUBLIC_ORIGIN:origin,OAUTH_ALLOWED_REDIRECT_URIS:redirect,
    GOOGLE_ALLOWED_EMAILS:'browser@example.test',GOOGLE_CLIENT_ID:'fixture',GOOGLE_CLIENT_SECRET:'fixture',
    OAUTH_SIGNING_KEY:signing.privateKey.export({format:'der',type:'pkcs8'}).toString('base64')});
  const store=new AuthStore(authDb),tokens=await Tokens.create(store,origin,resource,cfg.key);
  const client=await store.register([redirect]),subject='browser-'+randomUUID();
  let loginSubject=subject;
  const provider={authorization(state){return origin+'/auth/google/callback?'+new URLSearchParams({state,code:'browser-query-sentinel'});},
    async identity(){return {issuer:'https://accounts.google.com',subject:loginSubject};}};
  const repo=new Repositories(db),storage=await PrivateStorage.create(join(dir,'private'));
  const files=new Transfers(db,repo,storage,async b=>({sha256:sha256(b),parts:1,steps:1,hasSequence:false}));
  let checks=0,fail=false;
  const accounts=new ModalAccounts(modalDb,new CredentialCipher(randomBytes(32).toString('base64')),
    async()=>{checks++;if(fail)throw Error('upstream-error-sentinel');},origin+'/settings/modal');
  const lifecycle=new Lifecycle(db,repo,storage,files,accounts,null);
  app=oauthApp(cfg,store,tokens,provider,new Settings(db),repo,files,accounts,lifecycle);
  backend=await app.listen({host:'127.0.0.1',port:0});
  browser=await webkit.launch({headless:true});
  const context=await browser.newContext({ignoreHTTPSErrors:true}),page=await context.newPage();
  const fixture={id:'ak-'+randomUUID(),secret:'as-'+randomUUID()};
  const sentinels=[fixture.id,fixture.secret,'browser-query-sentinel','upstream-error-sentinel',subject,client];
  // Every submit uses a native click on a real HTML form. The browser
  // supplies Origin and Referer; never set either header in the fixture.
  async function submit(path,button,status=303){
    const matches=r=>r.method()==='POST'&&new URL(r.url()).pathname===path;
    // A native form submission may redirect back to the same URL. Register
    // the navigation listener before clicking, rather than waiting on the old
    // document's already-satisfied DOMContentLoaded state.
    const [req,res,navigation]=await Promise.all([page.waitForRequest(matches),
      page.waitForResponse(r=>matches(r.request())),
      page.waitForNavigation({waitUntil:'domcontentloaded'}),button.click()]);
    assert.equal(res.status(),status,'form '+path);
    assert.ok(navigation,'native form committed a new document for '+path);
    assert.equal(navigation.status(),status===303?200:status,'final document status for '+path);
    const headers=await req.allHeaders();
    assert.equal(headers.origin,origin,'browser-generated Origin for '+path);
    if(headers.referer)assert.equal(headers.referer,origin+'/','no path or query in Referer');
    return req;
  }
  const home=await page.goto(origin+'/');
  assert.equal(home.status(),200);
  assert.match(home.headers()['content-security-policy'],/style-src 'sha256-/);
  assert.doesNotMatch(home.headers()['content-security-policy'],/unsafe-inline/);
  assert.equal(home.headers()['referrer-policy'],'no-referrer');
  assert.equal(await page.getByRole('heading',{name:'Your LEGO workspace'}).count(),1);
  assert.equal(await page.locator('article').evaluate(el=>getComputedStyle(el).borderTopLeftRadius),'16px');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  const health=await page.goto(origin+'/healthz');
  assert.equal(health.status(),200);
  assert.equal(health.headers()['referrer-policy'],'no-referrer');
  const verifier=opaque(),state=opaque();
  sentinels.push(state);
  const consent=await page.goto(origin+'/authorize?'+new URLSearchParams({client_id:client,redirect_uri:redirect,
    response_type:'code',resource,scope:'lego:read lego:write',state,code_challenge:challenge(verifier),code_challenge_method:'S256'}));
  assert.equal(consent.status(),200);
  assert.equal(consent.headers()['referrer-policy'],'strict-origin');
  assert.equal(new URL(page.url()).pathname,'/auth/google/callback');
  await submit('/oauth/consent',page.getByRole('button',{name:'Allow',exact:true}));
  await page.waitForURL(u=>u.pathname==='/settings');
  assert.ok(new URL(page.url()).searchParams.get('code'));
  const code=new URL(page.url()).searchParams.get('code');
  sentinels.push(code);
  const grant=await store.exchange(code,client,redirect,challenge(verifier),resource);
  assert.ok(grant);
  const access=(await tokens.issue(grant)).access_token;
  sentinels.push(access);
  await page.locator('input[name=width]').fill('512');
  await submit('/settings',page.getByRole('button',{name:'Save',exact:true}));
  await page.waitForURL(u=>u.pathname==='/settings'&&!u.search);
  assert.equal(await page.locator('input[name=width]').inputValue(),'512');

  const modalPage=await page.goto(origin+'/settings/modal');
  assert.equal(modalPage.headers()['referrer-policy'],'strict-origin');
  async function fillModal(){
    await page.locator('input[name=tokenId]').fill(fixture.id);
    await page.locator('input[name=tokenSecret]').fill(fixture.secret);
  }
  // Controlled failure is returned to the browser and never discloses input.
  fail=true;await fillModal();
  await submit('/settings/modal/connect',page.getByRole('button',{name:'Verify and save'}),400);
  assert.match(await page.locator('body').innerText(),/MODAL_VERIFICATION_FAILED/);
  assert.equal(checks,1);
  await page.goto(origin+'/settings/modal');fail=false;await fillModal();
  await submit('/settings/modal/connect',page.getByRole('button',{name:'Verify and save'}));
  await page.waitForURL(origin+'/settings/modal');
  assert.match(await page.locator('body').innerText(),/Status: verified/);
  await submit('/settings/modal/test',page.getByRole('button',{name:'Verify again'}));
  assert.equal(checks,3);
  await submit('/settings/modal/disconnect',page.getByRole('button',{name:'Disconnect',exact:true}));
  assert.match(await page.locator('body').innerText(),/Status: disconnected/);
  const portal=await page.goto(origin+'/portal');
  assert.equal(portal.headers()['referrer-policy'],'strict-origin');
  assert.equal(await page.getByRole('heading',{name:'My models',exact:true}).count(),1);
  assert.match(await page.locator('body').innerText(),/No models yet/);
  await page.locator('input[name=name]').fill('Browser fixture');
  await page.locator('input[name=description]').fill('Private model description');
  await page.locator('input[name=comment]').fill('Initial original');
  const source='0 fixture\r\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\r\n';
  await page.locator('textarea[name=text]').fill(source.replaceAll('\r\n','\n'));
  const submitted=await submit('/portal/upload',page.getByRole('button',{name:'Validate and save (no rendering)'}));
  const sentSource=new URLSearchParams(submitted.postData()).get('text');
  assert.equal(sentSource.replaceAll('\r\n','\n'),source.replaceAll('\r\n','\n'));
  assert.match(await page.locator('body').innerText(),/Browser fixture/);
  assert.match(await page.locator('body').innerText(),/Private model description/);
  assert.match(await page.locator('body').innerText(),/Initial original/);
  const modelPath=new URL(page.url()).pathname;
  assert.match(modelPath,/^\/portal\/models\/[0-9a-f-]{36}$/);
  const modelId=modelPath.split('/').pop();
  // Anonymous browser navigation resumes the same download after Google login.
  const path=await page.getByRole('link',{name:'Original MPD'}).getAttribute('href');
  assert.match(path,/^\/download\/version\/[0-9a-f-]{36}$/);
  const signedResult=await context.request.post(origin+'/mcp',{headers:{authorization:'Bearer '+access,accept:'application/json, text/event-stream','content-type':'application/json'},
    data:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'lego_get_download_link',arguments:{kind:'version',id:path.split('/').pop()}}}});
  assert.equal(signedResult.status(),200);
  const wire=await signedResult.text(),event=wire.split('\n').find(l=>l.startsWith('data:'));
  const rpc=JSON.parse(event?event.slice(5).trim():wire);
  assert.equal(rpc.result.isError??false,false);
  const link=JSON.parse(rpc.result.content[0].text);
  const signedUrl=new URL(link.url);
  assert.equal(signedUrl.pathname,'/download/signed');
  assert.ok(signedUrl.searchParams.get('token'));
  assert.equal(new URL(link.url).origin,origin);
  sentinels.push(link.url,signedUrl.searchParams.get('token'));
  const anonymous=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true});
  try{
    const downloadPage=await anonymous.newPage();
    const [download]=await Promise.all([downloadPage.waitForEvent('download'),downloadPage.goto(link.url).catch(()=>{})]);
    assert.deepEqual(await readFile(await download.path()),Buffer.from(sentSource,'utf8'));
    assert.equal(download.suggestedFilename(),'model.mpd');
    assert.deepEqual(await anonymous.cookies(),[]);
    const check=await anonymous.request.get(link.url,{maxRedirects:0});
    assert.equal(check.status(),200);
    assert.equal(check.headers()['referrer-policy'],'no-referrer');
    assert.match(check.headers()['cache-control'],/no-store/);
    assert.match(check.headers()['x-robots-tag'],/noindex/);
  }finally{await anonymous.close();}
  // Real cookie-based browser preview with exact login resume.
  const sourcePreview=path.replace('/download/','/preview/');
  await page.getByRole('link',{name:'Open original',exact:true}).click();
  assert.equal(new URL(page.url()).pathname,sourcePreview);
  assert.equal((await page.locator('.preview-text').innerText()).replaceAll('\r\n','\n'),sentSource.replaceAll('\r\n','\n'));
  await page.goBack();
  const previewGuest=await browser.newContext({ignoreHTTPSErrors:true});
  try{
    const previewPage=await previewGuest.newPage();
    const response=await previewPage.goto(origin+sourcePreview);
    assert.equal(response.status(),200);
    assert.equal(new URL(previewPage.url()).pathname,sourcePreview);
    assert.equal(new URL(previewPage.url()).search,'?resume=1');
    assert.match(await previewPage.locator('.preview-text').innerText(),/3020.dat/);
  }finally{await previewGuest.close();}
  const guest=await browser.newContext({ignoreHTTPSErrors:true,acceptDownloads:true});
  try{
    const guestPage=await guest.newPage();
    const first=await guest.request.get(origin+path,{headers:{accept:'text/html'},maxRedirects:0});
    assert.equal(first.status(),303);
    assert.equal(first.headers().location,'/settings/login?download='+encodeURIComponent(path));
    const lost=await guestPage.goto(origin+path+'?resume=1');
    assert.equal(lost.status(),401);
    assert.match(await guestPage.locator('body').innerText(),/external browser/);
    for(const bad of ['https://evil.example/x','//evil.example/x','/settings',path.replace('/version/','/model/'),'/download/version/../'+path.split('/').pop(),path+'?x=1',path+'#x',path.replace('/version/','/%76ersion/'),path+'\n']){
      const response=await guest.request.get(origin+'/settings/login?'+new URLSearchParams({download:bad}),{maxRedirects:0});
      assert.equal(response.status(),400);
    }
    const [download]=await Promise.all([guestPage.waitForEvent('download'),
      guestPage.goto(origin+path).catch(()=>{})]);
    assert.deepEqual(await readFile(await download.path()),Buffer.from(sentSource,'utf8'));
    assert.equal(download.suggestedFilename(),'model.mpd');
  }finally{await guest.close();}
  // D: seed more than one page of distinct groups, including another
  // version with the same original, and literal HTML-like model names.
  const owner=await store.session((await context.cookies()).find(c=>c.name==='__Host-lego-session').value);
  assert.ok(owner);
  const second=await files.uploadVersion(owner,{modelId,comment:'Second original',text:sentSource});
  assert.equal(second.versionNumber,2);
  const fixtures=[];
  for(let n=0;n<21;n++)fixtures.push(await files.upload(owner,{name:'Library '+String(n).padStart(2,'0'),text:sentSource}));
  const special=await files.upload(owner,{name:'Zebra <b>literal</b>',text:sentSource});
  await page.goto(origin+'/portal?sort=name');
  assert.equal(await page.locator('.library-grid .library-item').count(),20);
  assert.equal(await page.locator('.library-item .model-title').first().innerText(),'Browser fixture');
  const firstCard=page.locator('.library-item').first();
  assert.match(await firstCard.innerText(),/Version 2 · 2 version\(s\)/);
  assert.equal(await page.locator('.library-item img').count(),0);
  await page.getByRole('link',{name:'Next page',exact:true}).click();
  assert.equal(await page.locator('.library-item').count(),3);
  assert.match(await page.locator('.library-item').last().innerText(),/Zebra <b>literal<\/b>/);
  assert.equal(await page.locator('.model-title b').count(),0);
  await page.goto(origin+'/portal?sort=name'); // target is not on first page
  await page.getByRole('searchbox',{name:'Search models'}).fill('ZEBRA');
  await page.getByRole('button',{name:'Apply',exact:true}).click();
  assert.equal(await page.locator('.library-item').count(),1);
  assert.equal(await page.locator('.model-title').innerText(),'Zebra <b>literal</b>');
  await page.getByRole('link',{name:'List',exact:true}).click();
  assert.equal(await page.locator('.library-list .library-item').count(),1);
  assert.equal(new URL(page.url()).searchParams.get('query'),'ZEBRA');
  assert.equal(new URL(page.url()).searchParams.get('sort'),'name');
  await page.getByRole('searchbox',{name:'Search models'}).fill('not found in fixture');
  await page.getByRole('button',{name:'Apply',exact:true}).click();
  assert.match(await page.locator('body').innerText(),/No matching models/);
  await page.goto(origin+'/portal?query=Browser+fixture&view=list');
  assert.equal(await page.locator('.library-item').count(),1);
  for(const [width,height] of [[390,844],[768,1024],[1280,800]]){
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  }
  // Disposable fixture only, no tokens or credentials in these screenshots.
  await mkdir('output',{recursive:true});
  await page.goto(origin+'/portal?sort=name');
  await page.screenshot({path:'output/model-library-desktop.png',fullPage:false});
  await page.setViewportSize({width:390,height:844});
  await page.goto(origin+'/portal?query=Browser+fixture&view=list');
  await page.screenshot({path:'output/model-library-mobile.png',fullPage:false});
  await page.emulateMedia({colorScheme:'dark'});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()),'#101827');
  await page.emulateMedia({colorScheme:'light'});
  assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()),'#f4f6fa');
  await page.keyboard.press('Tab');
  await page.locator('.library-item').focus();
  assert.equal(await page.locator('.library-item').evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
  await page.keyboard.press('Enter');
  await page.waitForURL(origin+modelPath);
  assert.match(await page.locator('body').innerText(),/Version 2 \(latest\)/);
  assert.equal(await page.getByRole('link',{name:'Original MPD'}).getAttribute('href'),'/download/version/'+second.versionId);
  await page.getByLabel('Version',{exact:true}).selectOption(path.split('/').pop());
  await page.getByRole('button',{name:'View version',exact:true}).click();
  await page.waitForURL(origin+modelPath+'?version='+path.split('/').pop());
  assert.match(await page.locator('body').innerText(),/Version 1 \(historical\)/);
  assert.equal(await page.getByRole('link',{name:'Original MPD'}).getAttribute('href'),path);
  assert.equal((await page.goto(origin+modelPath+'?version='+special.versionId)).status(),404);
  assert.equal((await page.goto(origin+'/portal?view=bogus')).status(),400);
  assert.equal((await page.goto(origin+'/portal?cursor='+randomUUID())).status(),404);
  await page.goto(origin+'/portal/jobs');
  assert.equal(await page.getByRole('heading',{name:'Jobs',exact:true}).count(),1);
  assert.match(await page.locator('body').innerText(),/No jobs yet/);
  assert.equal((await lifecycle.quota(owner)).models,23);
  assert.equal((await lifecycle.quota(owner)).versions,24);
  assert.equal((await lifecycle.quota(owner)).jobsLast24h,0);
  assert.equal(checks,3);
  assert.equal((await lifecycle.listJobs(owner)).jobs.length,0);
  const normal=await browser.newContext({ignoreHTTPSErrors:true});
  try{
    const normalPage=await normal.newPage();
    assert.equal((await normalPage.goto(origin+'/settings/login')).status(),200);
    assert.equal(new URL(normalPage.url()).pathname,'/portal');
    assert.equal((await normalPage.getByRole('heading',{name:'My models',exact:true}).count()),1);
  }finally{await normal.close();}
  // A different Google identity authenticates but cannot download this model.
  const other=await browser.newContext({ignoreHTTPSErrors:true});
  loginSubject='other-'+randomUUID();
  sentinels.push(loginSubject);
  try{
    const foreignPage=await other.newPage();
    const response=await foreignPage.goto(origin+path);
    assert.equal(response.status(),404);
    assert.match(await foreignPage.locator('body').innerText(),/NOT_FOUND/);
    assert.equal((await foreignPage.goto(origin+modelPath)).status(),404);
    assert.equal((await foreignPage.goto(origin+'/portal')).status(),200);
    assert.match(await foreignPage.locator('body').innerText(),/No models yet/);
    assert.equal(await foreignPage.locator('.library-item').count(),0);
  }finally{loginSubject=subject;await other.close();}
  await page.goto(origin+modelPath);
  assert.match(await page.locator('section[aria-label="Generation history"]').innerText(),/No generation jobs/);
  assert.equal(await page.locator('.latest-files [data-file="instructions.pdf"] a').count(),0);
  await page.locator('details.upload summary').click();
  await page.locator('form[action="/portal/upload-version"] input[name=comment]').fill('Third <b>literal</b>');
  await page.locator('form[action="/portal/upload-version"] textarea').fill(sentSource);
  await submit('/portal/upload-version',page.getByRole('button',{name:'Validate and save new version'}));
  const third=new URL(page.url()).searchParams.get('version');
  assert.ok(third);assert.notEqual(third,second.versionId);
  assert.match(await page.locator('body').innerText(),/Version 3 \(latest\)/);
  // Storage usage has its own metadata list; scope the version comment check.
  const versionMetadata=page.locator('.detail-grid > dl.metadata');
  assert.equal(await versionMetadata.count(),1);
  assert.match(await versionMetadata.innerText(),/Third <b>literal<\/b>/);
  assert.equal(await page.locator('.metadata b').count(),0);
  await page.locator('details.manage summary').click();
  const rename=page.locator('form[action="/portal/rename-model"]');
  await rename.locator('input[name=name]').fill('Renamed browser fixture');
  await rename.locator('input[name=description]').fill('Updated private description');
  await submit('/portal/rename-model',page.getByRole('button',{name:'Save model details'}));
  assert.equal(new URL(page.url()).searchParams.get('version'),third);
  assert.equal(await page.getByRole('heading',{name:'Renamed browser fixture',exact:true}).count(),1);
  assert.match(await page.locator('body').innerText(),/Updated private description/);
  await page.setViewportSize({width:1280,height:800});
  await page.screenshot({path:'output/model-version-desktop.png',fullPage:false});
  // Keep the actual no-horizontal-scroll assertion. Capture the fixture
  // before asserting and report geometric diagnostics (no text or values).
  async function checkDetailWidth(width,height,stage){
    await page.setViewportSize({width,height});
    const layout=await page.evaluate(()=>{
      const viewport=document.documentElement.clientWidth;
      const scrollWidth=document.documentElement.scrollWidth;
      const offenders=Array.from(document.querySelectorAll('body *')).flatMap(el=>{
        const r=el.getBoundingClientRect();
        if(!r.width||!r.height)return [];
        if(r.right<=viewport+1&&r.left>=-1)return [];
        return [{tag:el.tagName,cls:typeof el.className==='string'?el.className:'',left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width)}];
      }).slice(0,30);
      const closed=Array.from(document.querySelectorAll('details:not([open]) > :not(summary)'));
      const closedWithLayout=closed.filter(el=>el.getClientRects().length!==0).map(el=>el.tagName);
      const innerOverflow=Array.from(document.querySelectorAll('body,body *')).filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+1).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'',client:el.clientWidth,scroll:el.scrollWidth})).slice(0,30);
      const isolation={};
      if(scrollWidth>viewport){
        // Diagnostic only, restores the exact layout before returning.
        for(const selector of ['details:not([open])','.version-select','.detail-grid','.latest-files','details.upload','details.manage','header','footer']){
          const nodes=Array.from(document.querySelectorAll(selector));
          const previous=nodes.map(el=>el.getAttribute('style'));
          nodes.forEach(el=>el.style.setProperty('display','none','important'));
          isolation[selector]=document.documentElement.scrollWidth;
          nodes.forEach((el,i)=>previous[i]===null?el.removeAttribute('style'):el.setAttribute('style',previous[i]));
        }
      }
      return {viewport,scrollWidth,offenders,innerOverflow,closedWithLayout,isolation};
    });
    if(layout.scrollWidth>layout.viewport)await page.screenshot({path:'output/model-version-overflow-'+width+'-'+stage+'.png',fullPage:true});
    assert.deepEqual(layout.closedWithLayout,[],'Closed disclosure contributes layout: '+JSON.stringify(layout));
    assert.ok(layout.scrollWidth<=layout.viewport,'Version detail overflow '+stage+': '+JSON.stringify(layout));
  }
  for(const [width,height] of [[320,740],[390,844],[768,1024],[1280,800]]){
    await checkDetailWidth(width,height,'closed');
  }
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:'output/model-version-mobile.png',fullPage:false});
  await page.locator('details.upload summary').click();
  await checkDetailWidth(390,844,'upload-open');
  await page.locator('details.upload summary').click();
  await page.locator('details.manage summary').click();
  await checkDetailWidth(390,844,'manage-open');
  await page.locator('form[action="/portal/delete-version"] input[name=confirmDelete]').check();
  await submit('/portal/delete-version',page.getByRole('button',{name:'Delete version',exact:true}));
  assert.equal(new URL(page.url()).search,'');
  assert.match(await page.locator('body').innerText(),/Version 2 \(latest\)/);
  assert.equal((await context.request.get(origin+modelPath+'?version='+third)).status(),404);
  assert.equal((await lifecycle.quota(owner)).versions,24);
  assert.equal((await lifecycle.quota(owner)).jobsLast24h,0);
  assert.equal(checks,3);
  // Disposable, offline fixture only: use validated PNG + JSON through
  // the existing worker publication path. No provider or actual render job.
  const chunk=(type,data)=>{
    const tag=Buffer.from(type),payload=Buffer.concat([tag,data]);let crc=0xffffffff;
    for(const byte of payload){crc^=byte;for(let i=0;i<8;i++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;}
    const size=Buffer.alloc(4),tail=Buffer.alloc(4);size.writeUInt32BE(data.length);tail.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([size,payload,tail]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(128,0);ihdr.writeUInt32BE(128,4);ihdr[8]=8;ihdr[9]=2;
  const pixels=Buffer.alloc(128*(1+128*3));
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){const i=y*385+1+x*3;pixels[i]=x<64?230:20;pixels[i+1]=y<64?80:150;pixels[i+2]=190;}
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
  const json=Buffer.from(JSON.stringify({literal:'<script>globalThis.previewExecuted=true</script>',wide:'x'.repeat(500)}));
  const resultFiles=new Map([['model.png',png],['model.json',json]]);
  const previewJob=await repo.reserveJob(owner,{modelId:second.versionId,kind:'render',idempotencyKey:'browser-preview-fixture',options:{views:['iso'],width:128,height:128}});
  const fixtureManifest={schema_version:1,source_sha256:second.sourceSha256,command:'render',provenance:{renderer_source_sha256:'a'.repeat(64),ldraw_sha256:'b'.repeat(64)},artifacts:[...resultFiles].map(([file,data])=>({id:randomUUID(),file,media_type:file.endsWith('.png')?'image/png':'application/json',bytes:data.length,sha256:sha256(data),...(file.endsWith('.png')?{width:128,height:128}:{})}))};
  const [imageId,jsonId]=await files.publishWorkerResult(owner,previewJob.id,fixtureManifest,resultFiles);
  await owned(admin,owner,async c=>assert.equal((await c.query("UPDATE lego.jobs SET status='completed',phase='terminal',finished_at=now() WHERE owner_id=$1 AND id=$2 AND NOT dispatch_authorized",[owner,previewJob.id])).rowCount,1));
  const previewUrl='/preview/artifact/'+imageId;
  await page.goto(origin+modelPath);
  const image=page.locator('.detail-grid img');
  assert.equal(await image.getAttribute('src'),previewUrl);
  await image.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.detail-grid img')?.naturalWidth===128);
  await checkDetailWidth(390,844,'with-preview');
  await page.screenshot({path:'output/model-version-with-image-mobile.png',fullPage:false});
  await page.setViewportSize({width:1280,height:800});
  await page.screenshot({path:'output/model-version-with-image-desktop.png',fullPage:false});
  assert.equal(await page.locator('[data-file="model.png"] a').count(),2);
  await page.locator('[data-file="model.json"]').getByRole('link',{name:'Open',exact:true}).click();
  assert.equal(new URL(page.url()).pathname,'/preview/artifact/'+jsonId);
  assert.match(await page.locator('.preview-text').innerText(),/<script>globalThis.previewExecuted=true<\/script>/);
  assert.equal(await page.locator('script').count(),0);
  assert.equal(await page.evaluate(()=>globalThis.previewExecuted),undefined);
  await page.setViewportSize({width:320,height:740});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  await page.goto(origin+'/portal?query=Renamed+browser+fixture');
  const cardImage=page.locator('.library-item img');
  assert.equal(await cardImage.getAttribute('src'),previewUrl);
  await cardImage.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('.library-item img')?.naturalWidth===128);
  await page.goto(origin+modelPath+'?version='+path.split('/').pop());
  assert.equal(await page.locator('.detail-grid img').count(),0);
  assert.equal((await lifecycle.quota(owner)).jobsLast24h,0);
  assert.equal(checks,3);
  // G: disposable non-dispatch-authorized fixture, no provider/release/compute.
  const uncertain=await repo.reserveJob(owner,{modelId:second.versionId,kind:'render',idempotencyKey:'browser-recovery-fixture',options:{views:['iso'],width:128,height:128}});
  await owned(admin,owner,async c=>assert.equal((await c.query("UPDATE lego.jobs SET status='needs_recovery',phase='cleanup' WHERE owner_id=$1 AND id=$2 AND NOT dispatch_authorized",[owner,uncertain.id])).rowCount,1));
  await page.goto(origin+'/portal?query=Renamed+browser+fixture');
  assert.match(await page.locator('.library-item .status-text').innerText(),/Needs recovery/);
  assert.equal(await page.locator('.library-item img').getAttribute('src'),previewUrl);
  await page.goto(origin+modelPath);
  const recovery=page.locator('[data-job="'+uncertain.id+'"]');
  assert.equal(await recovery.count(),1);
  assert.equal(await recovery.locator('.status-text').innerText(),'Needs recovery');
  await recovery.locator('summary').click();
  assert.match(await recovery.innerText(),/No retained files for this job/);
  assert.equal(await page.locator('.detail-grid img').getAttribute('src'),previewUrl);
  await page.goto(origin+'/portal/jobs');
  assert.match(await page.locator('li').filter({hasText:uncertain.id}).innerText(),/Needs recovery/);
  await page.goto(origin+modelPath);
  await page.locator('details.manage summary').click();
  await page.locator('form[action="/portal/delete-version"] input[name=confirmDelete]').check();
  await submit('/portal/delete-version',page.getByRole('button',{name:'Delete version',exact:true}),409);
  await page.goto(origin+modelPath);
  await page.locator('details.manage summary').click();
  await page.locator('form[action="/portal/delete-model"] input[name=confirmDelete]').check();
  await submit('/portal/delete-model',page.getByRole('button',{name:'Delete',exact:true}),409);
  assert.equal((await repo.getJob(owner,uncertain.id)).status,'needs_recovery');
  assert.equal((await context.request.get(origin+previewUrl)).status(),200);
  assert.equal((await lifecycle.quota(owner)).versions,24);
  assert.equal((await lifecycle.quota(owner)).jobsLast24h,0);
  assert.equal(checks,3);
  // Finish only this artificial fixture; production recovery stays unchanged.
  await owned(admin,owner,async c=>assert.equal((await c.query("UPDATE lego.jobs SET status='failed',phase='terminal',finished_at=now() WHERE owner_id=$1 AND id=$2 AND status='needs_recovery' AND NOT dispatch_authorized",[owner,uncertain.id])).rowCount,1));
  await page.goto(origin+modelPath);
  await page.locator('details.storage-summary summary').click();
  assert.match(await page.locator('.storage-summary').innerText(),/Selected version \(logical\)/);
  await page.locator('details.manage summary').click();
  await page.locator('form[action="/portal/delete-model"] input[name=confirmDelete]').check();
  await submit('/portal/delete-model',page.getByRole('button',{name:'Delete',exact:true}));
  assert.doesNotMatch(await page.locator('body').innerText(),/Renamed browser fixture/);
  assert.equal((await lifecycle.quota(owner)).models,22);
  assert.equal((await lifecycle.quota(owner)).versions,22);
  assert.equal((await context.request.get(origin+modelPath)).status(),404);
  assert.equal((await context.request.get(origin+previewUrl)).status(),404);
  assert.equal((await context.request.get(origin+sourcePreview)).status(),404);
  const deleted=await browser.newContext({ignoreHTTPSErrors:true});
  try{assert.equal((await deleted.request.get(link.url,{maxRedirects:0})).status(),404);}
  finally{await deleted.close();}
  await page.goto(origin+'/settings');
  const cookies=await context.cookies();sentinels.push(...cookies.map(c=>c.value));
  await submit('/settings/logout',page.getByRole('button',{name:'Sign out'}));
  assert.match(await page.locator('body').innerText(),/Sign in with Google/);
  // Assert only fixed diagnostic fields and no raw credential, query, cookie,
  // user identity, request body, provider error or response authorization code.
  const text=entries.join('\n');
  for(const s of sentinels)if(s)assert.equal(text.includes(s),false,'sensitive data in diagnostic log');
  const logs=entries.map(x=>JSON.parse(x));
  assert.ok(logs.some(x=>x.event==='modal_http_received'&&x.route==='/settings/modal/connect'));
  assert.ok(logs.some(x=>x.event==='modal_action_finished'&&x.outcome==='MODAL_VERIFICATION_FAILED'));
  assert.ok(logs.some(x=>x.event==='modal_action_finished'&&x.outcome==='success'));
  assert.ok(logs.some(x=>x.event==='http_response'&&x.route==='/oauth/consent'&&x.status===303));
  assert.ok(logs.some(x=>x.event==='http_response'&&x.route==='/settings/modal/connect'&&x.status===400));
  for(const log of logs)assert.ok(Object.keys(log).every(k=>['event','method','route','status','durationMs','reason','action','outcome'].includes(k)));
});
