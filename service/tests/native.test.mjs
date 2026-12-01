import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:https';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {NativeDownloader,publicIP,MAX_SOURCE} from '../dist/files/native.js';

test('SSRF and actual TLS transport, with simulated DNS and trusted test dial',async t=>{
  for(const ip of ['0.0.0.0','127.0.0.1','10.2.3.4','100.64.0.1','169.254.169.254','172.31.0.1','192.168.1.1','198.18.0.1','192.0.2.1','224.0.0.1','240.0.0.1','::','::1','::ffff:7f00:1','::ffff:127.0.0.1','fc00::1','fe80::1','ff00::1','64:ff9b::7f00:1','2001:db8::1','2002:7f00:1::1','3fff::1'])assert.equal(publicIP(ip),false,ip);
  assert.equal(publicIP('8.8.8.8'),true);assert.equal(publicIP('2606:4700::1111'),true);
  const dir=await mkdtemp(join(tmpdir(),'lego-tls-'));
  const key=join(dir,'key.pem'),crt=join(dir,'cert.pem');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',crt,'-days','1','-subj','/CN=files.example.com','-addext','subjectAltName=DNS:files.example.com,DNS:next.example.com'],{stdio:'ignore'});
  const ca=await readFile(crt),source=Buffer.from('0 example\n1 1 0 0 0 1 0 0 0 1 0 0 0 1 3020.dat\n');
  let requests=0;
  const server=createServer({key:await readFile(key),cert:ca},(req,res)=>{
    requests++;
    assert.equal(req.headers.authorization,undefined);assert.equal(req.headers.cookie,undefined);
    assert.equal(req.headers['accept-encoding'],'identity');
    if(req.url==='/redirect'){res.writeHead(302,{location:'https://next.example.com/model?secret=fixture'});res.end();return;}
    if(req.url==='/rebind'){res.writeHead(302,{location:'https://files.example.com/model'});res.end();return;}
    if(req.url==='/private'){res.writeHead(302,{location:'https://127.0.0.1/private'});res.end();return;}
    if(req.url==='/loop'){res.writeHead(302,{location:'/loop'});res.end();return;}
    if(req.url==='/large'){res.writeHead(200,{'content-length':MAX_SOURCE+1});res.end();return;}
    if(req.url==='/stream-large'){res.writeHead(200);res.end(Buffer.alloc(MAX_SOURCE+1));return;}
    if(req.url==='/gzip'){res.writeHead(200,{'content-encoding':'gzip'});res.end(source);return;}
    if(req.url==='/partial'){res.writeHead(206);res.end(source);return;}
    if(req.url==='/slow'){res.writeHead(200);res.write('0');return;}
    res.writeHead(200,{'content-length':source.length});res.end(source);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});});
  const calls=[];
  const resolve=async()=>[{address:'8.8.8.8',family:4}];
  const dial=options=>{
    calls.push(options);
    assert.equal(options.hostname,'8.8.8.8');assert.equal(options.port,443);
    assert.equal(options.agent,false);assert.equal(options.rejectUnauthorized,true);
    assert.equal(options.headers.Host,options.servername);
    // Only the test adapter maps the pinned socket to a local TLS server; no production bypass.
    return new Promise((ok,fail)=>{
      const req=request({...options,hostname:'127.0.0.1',port:server.address().port,ca},ok);
      req.on('error',fail);req.end();
    });
  };
  const dl=new NativeDownloader(resolve,dial,3000);
  assert.deepEqual(await dl.download('https://files.example.com/model?token=fixture'),source);
  assert.equal(calls[0].path,'/model?token=fixture');assert.equal(calls[0].servername,'files.example.com');
  assert.deepEqual(await dl.download('https://files.example.com/redirect'),source);
  assert.equal(calls.at(-1).servername,'next.example.com');
  await assert.rejects(dl.download('https://wrong.example.com/model'),/DOWNLOAD_FAILED/);
  const before=requests;
  for(const u of ['http://files.example.com/model','https://files.example.com:8443/model','https://user:pass@files.example.com/model','https://127.0.0.1/','https://2130706433/','https://0x7f000001/','https://[::ffff:7f00:1]/','https://localhost/','https://service.internal/','file:///etc/passwd','https://files.example.com/#fragment'])await assert.rejects(dl.download(u),/UNSAFE_URL/,u);
  assert.equal(requests,before);
  for(const addresses of [[{address:'127.0.0.1',family:4}],[{address:'8.8.8.8',family:4},{address:'::1',family:6}],[]]){
    await assert.rejects(new NativeDownloader(async()=>addresses,dial).download('https://files.example.com/model'),/UNSAFE_URL/);
  }
  let resolutions=0;
  const rebind=new NativeDownloader(async()=>++resolutions===1?[{address:'8.8.8.8',family:4}]:[{address:'127.0.0.1',family:4}],dial);
  assert.deepEqual(await new NativeDownloader(async()=>[{address:'8.8.8.8',family:4}],dial).download('https://files.example.com/model'),source);
  await assert.rejects(rebind.download('https://files.example.com/rebind'),/UNSAFE_URL/);assert.equal(resolutions,2);
  await assert.rejects(dl.download('https://files.example.com/private'),/UNSAFE_URL/);
  await assert.rejects(dl.download('https://files.example.com/loop'),/DOWNLOAD_FAILED/);
  await assert.rejects(dl.download('https://files.example.com/large'),/RESOURCE_LIMIT/);
  await assert.rejects(dl.download('https://files.example.com/stream-large'),/RESOURCE_LIMIT/);
  await assert.rejects(dl.download('https://files.example.com/gzip'),/DOWNLOAD_FAILED/);
  await assert.rejects(dl.download('https://files.example.com/partial'),/DOWNLOAD_FAILED/);
  await assert.rejects(new NativeDownloader(resolve,dial,150).download('https://files.example.com/slow'),/DOWNLOAD_FAILED/);
  await assert.rejects(new NativeDownloader(()=>new Promise(()=>{}),dial,30).download('https://files.example.com/model'),/DOWNLOAD_FAILED/);
  await assert.rejects(new NativeDownloader(resolve,dial,1000,new Set(['allowed.example.com'])).download('https://files.example.com/model'),/UNSAFE_URL/);
});
