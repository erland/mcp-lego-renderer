import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {CredentialCipher,parseCredentials} from '../dist/modal/credentials.js';
import {verifyModal} from '../dist/modal/verifier.js';

const key=()=>randomBytes(32).toString('base64');
const fixture=()=>({tokenId:'ak-'+randomUUID(),tokenSecret:'as-'+randomUUID()});
test('authenticated encryption with owner binding',async()=>{
  const a=randomUUID(),b=randomUUID(),value=fixture(),k=key(),cipher=new CredentialCipher(k);
  assert.throws(()=>new CredentialCipher('short'));
  assert.throws(()=>new CredentialCipher(k+'\n'));
  assert.throws(()=>parseCredentials({tokenId:'invalid',tokenSecret:'invalid'}),/INVALID_CREDENTIALS/);
  const x=cipher.seal(a,value),y=cipher.seal(a,value);
  assert.equal(x.iv.length,12);assert.equal(x.auth_tag.length,16);
  assert.notDeepEqual(x.iv,y.iv);assert.notDeepEqual(x.ciphertext,y.ciphertext);
  assert.deepEqual(x.token_fingerprint,y.token_fingerprint);
  assert.deepEqual(cipher.open(a,x),value);
  assert.throws(()=>cipher.open(b,x),/MODAL_INTEGRITY_FAILED/);
  assert.throws(()=>new CredentialCipher(key()).open(a,x),/MODAL_INTEGRITY_FAILED/);
  for(const field of ['iv','ciphertext','auth_tag','token_fingerprint']){
    const v=Buffer.from(x[field]);v[0]^=1;
    assert.throws(()=>cipher.open(a,{...x,[field]:v}),/MODAL_INTEGRITY_FAILED/);
  }
  assert.throws(()=>cipher.open(a,{...x,key_version:2}),/MODAL_INTEGRITY_FAILED/);
  await assert.rejects(verifyModal({tokenId:'',tokenSecret:''}),/INVALID_CREDENTIALS/);
});
