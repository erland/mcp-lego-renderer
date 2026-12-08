import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,createHmac,hkdfSync} from 'node:crypto';
import {DownloadSigner} from '../dist/files/signed-download.js';
const key=()=>generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'der'}).toString('base64');
const origin='https://lego.example.test',der=key();
const target={kind:'version',id:randomUUID(),owner:randomUUID(),grant:{id:randomUUID(),clientId:'lego_'+'a'.repeat(43),scope:'lego:read'},sha256:'a'.repeat(64)};
const token=link=>new URL(link.url).searchParams.get('token');
test('signed download HMAC is bound to the exact target, key, origin and ten-minute expiry',()=>{
  let now=1700000000000;
  const signer=new DownloadSigner(origin,der,()=>now);
  const link=signer.create(target),raw=token(link);
  assert.equal(Date.parse(link.expiresAt)-now,600000);
  assert.deepEqual(signer.verify(raw),{...target,v:2,exp:1700000600});
  assert.equal(new DownloadSigner(origin,key(),()=>now).verify(raw),null);
  assert.equal(new DownloadSigner('https://other.example.test',der,()=>now).verify(raw),null);
  // Authentic legacy v1 signatures, not just tampered v2 payloads.
  const legacyKey=Buffer.from(hkdfSync('sha256',Buffer.from(der,'base64'),Buffer.from(origin,'utf8'),Buffer.from('lego-renderer/private-download/hmac/v1','utf8'),32));
  for(const kind of ['model','artifact']){
    const legacyEncoded=Buffer.from(JSON.stringify({...target,kind,v:1,exp:1700000600}),'utf8').toString('base64url');
    const legacySignature=createHmac('sha256',legacyKey).update(legacyEncoded,'ascii').digest('base64url');
    assert.equal(signer.verify(legacyEncoded+'.'+legacySignature),null);
  }
  assert.throws(()=>signer.create({...target,kind:'model'}));
  const [encoded,signature]=raw.split('.');
  const payload=JSON.parse(Buffer.from(encoded,'base64url'));
  for(const changed of [{...payload,v:1},{...payload,kind:'model'},{...payload,id:randomUUID()},{...payload,owner:randomUUID()},{...payload,kind:'artifact'},{...payload,sha256:'b'.repeat(64)},{...payload,exp:payload.exp+1},{...payload,grant:{...payload.grant,id:randomUUID()}}]){
    assert.equal(signer.verify(Buffer.from(JSON.stringify(changed)).toString('base64url')+'.'+signature),null);
  }
  for(const bad of [undefined,null,{},'','x'.repeat(2049),raw+'.x',raw+'=',raw+'\\n',encoded+'.'+'A'.repeat(43),encoded+'.'+signature.slice(0,-1)])assert.equal(signer.verify(bad),null);
  now+=599999;assert.ok(signer.verify(raw));
  now++;assert.equal(signer.verify(raw),null);
});
