import {createCipheriv,createDecipheriv,createHmac,randomBytes} from 'node:crypto';
import {z} from 'zod';

export type ModalErrorCode='INVALID_CREDENTIALS'|'MODAL_NOT_CONNECTED'|'MODAL_VERIFICATION_FAILED'|'MODAL_APP_UNAVAILABLE'|'MODAL_APP_CHECK_UNAVAILABLE'|'MODAL_INTEGRITY_FAILED'|'MODAL_ACCOUNT_CONFLICT'|'RESOURCE_LIMIT';
export class ModalError extends Error {
  constructor(readonly code:ModalErrorCode){super(code);}
}
const token=z.strictObject({tokenId:z.string().regex(/^ak-[A-Za-z0-9_-]{1,253}$/),tokenSecret:z.string().regex(/^as-[A-Za-z0-9_-]{1,509}$/)});
export type ModalCredentials=z.infer<typeof token>;
export function parseCredentials(input:unknown):ModalCredentials{
  const result=token.safeParse(input);
  if(!result.success)throw new ModalError('INVALID_CREDENTIALS');
  return result.data;
}
const uuid=z.string().uuid();
export type Sealed={key_version:1;iv:Buffer;ciphertext:Buffer;auth_tag:Buffer;token_fingerprint:Buffer};
export class CredentialCipher {
  private readonly encryptionKey:Buffer;
  private readonly fingerprintKey:Buffer;
  constructor(encoded:string){
    const key=Buffer.from(encoded,'base64');
    if(key.length!==32||key.toString('base64')!==encoded)throw Error('MODAL_CREDENTIAL_ENCRYPTION_KEY must be canonical base64 of 32 bytes');
    this.encryptionKey=createHmac('sha256',key).update('lego-renderer/modal/aes-gcm/v1').digest();
    this.fingerprintKey=createHmac('sha256',key).update('lego-renderer/modal/fingerprint/v1').digest();
    key.fill(0);
  }
  private aad(owner:string){
    if(!uuid.safeParse(owner).success)throw new ModalError('INVALID_CREDENTIALS');
    return Buffer.from('lego-renderer:modal:v1:'+owner.toLowerCase(),'utf8');
  }
  private fingerprint(id:string){return createHmac('sha256',this.fingerprintKey).update(id).digest();}
  seal(owner:string,input:ModalCredentials):Sealed{
    const c=parseCredentials(input),iv=randomBytes(12);
    const cipher=createCipheriv('aes-256-gcm',this.encryptionKey,iv,{authTagLength:16});
    cipher.setAAD(this.aad(owner));
    const plain=Buffer.from(JSON.stringify(c));
    try{return {key_version:1,iv,ciphertext:Buffer.concat([cipher.update(plain),cipher.final()]),auth_tag:cipher.getAuthTag(),token_fingerprint:this.fingerprint(c.tokenId)};}
    finally{plain.fill(0);}
  }
  open(owner:string,s:Sealed):ModalCredentials{
    let first:Buffer|undefined,last:Buffer|undefined,plain:Buffer|undefined;
    try{
      if(s.key_version!==1||!Buffer.isBuffer(s.iv)||s.iv.length!==12||!Buffer.isBuffer(s.auth_tag)||s.auth_tag.length!==16||!Buffer.isBuffer(s.ciphertext)||s.ciphertext.length>2048)throw Error();
      const decipher=createDecipheriv('aes-256-gcm',this.encryptionKey,s.iv,{authTagLength:16});
      decipher.setAAD(this.aad(owner));decipher.setAuthTag(s.auth_tag);
      first=decipher.update(s.ciphertext);last=decipher.final();plain=Buffer.concat([first,last]);
      const c=parseCredentials(JSON.parse(plain.toString('utf8')));
      if(!Buffer.isBuffer(s.token_fingerprint)||!this.fingerprint(c.tokenId).equals(s.token_fingerprint))throw Error();
      return c;
    }catch{throw new ModalError('MODAL_INTEGRITY_FAILED');}
    finally{first?.fill(0);last?.fill(0);plain?.fill(0);}
  }
}
