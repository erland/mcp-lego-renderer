import {createHmac,hkdfSync,timingSafeEqual} from 'node:crypto';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {AuthStore} from '../auth/store.js';
import type {Principal} from '../test-auth.js';
import type {Transfers} from './transfer.js';
import {FileError} from './errors.js';
import {sha256} from './storage.js';

const TTL=600;
const uuid=z.string().uuid();
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const grantSchema=z.strictObject({id:uuid,clientId:z.string().regex(/^lego_[A-Za-z0-9_-]{43}$/),scope:z.enum(['lego:read','lego:read lego:write'])});
const targetSchema=z.strictObject({kind:z.enum(['version','artifact']),id:uuid,owner:uuid,grant:grantSchema,sha256:digest});
const tokenSchema=targetSchema.extend({v:z.literal(2),exp:z.number().int().positive()});
type Target=z.infer<typeof targetSchema>;
type Kind=Target['kind'];
const safeNames=new Set(['model.mpd','model.png','step.png','instructions.pdf','bom.csv','model.json']);

/** Separate HMAC key via domain-separated HKDF. Never reuse OAuth signatures or expose key material. */
export class DownloadSigner {
  private readonly key:Buffer;
  constructor(private readonly origin:string,der:string,private readonly now=Date.now){
    this.key=Buffer.from(hkdfSync('sha256',Buffer.from(der,'base64'),Buffer.from(origin,'utf8'),Buffer.from('lego-renderer/private-download/hmac/v2','utf8'),32));
  }
  private sign(encoded:string){return createHmac('sha256',this.key).update(encoded,'ascii').digest();}
  create(target:Target){
    const t=targetSchema.parse(target);
    const exp=Math.floor(this.now()/1000)+TTL;
    const encoded=Buffer.from(JSON.stringify({...t,v:2,exp}),'utf8').toString('base64url');
    const token=encoded+'.'+this.sign(encoded).toString('base64url');
    return {url:this.origin+'/download/signed?token='+token,expiresAt:new Date(exp*1000).toISOString()};
  }
  verify(token:unknown){
    if(typeof token!=='string'||token.length>2048||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))return null;
    const [encoded,signature]=token.split('.');
    const supplied=Buffer.from(signature,'base64url'),expected=this.sign(encoded);
    if(supplied.length!==expected.length||supplied.toString('base64url')!==signature||!timingSafeEqual(supplied,expected))return null;
    try{
      const data=Buffer.from(encoded,'base64url');
      if(data.toString('base64url')!==encoded)return null;
      const p=tokenSchema.safeParse(JSON.parse(data.toString('utf8')));
      const now=Math.floor(this.now()/1000);
      if(!p.success||p.data.exp<=now||p.data.exp>now+TTL)return null;
      return p.data;
    }catch{return null;}
  }
}

export class SignedDownloads{
  private readonly signer:DownloadSigner;
  constructor(private readonly origin:string,der:string,private readonly store:AuthStore,private readonly files:Transfers){
    this.signer=new DownloadSigner(origin,der);
  }
  private active(owner:string,grant:Target['grant']){
    return this.store.activeGrant(grant.id,owner,grant.clientId,grant.scope,this.origin+'/mcp');
  }
  async issue(principal:Principal,kind:Kind,id:string){
    const grant=grantSchema.safeParse(principal.oauthGrant);
    const owner=principal.ownerId;
    if(!principal.scopes.has('lego:read')||!grant.success||!await this.active(owner,grant.data))throw new FileError('INSUFFICIENT_SCOPE');
    // Metadata only here. Recheck the committed owner record and actual bytes on every download.
    const m=kind==='version'?await this.files.modelInfo(owner,id):await this.files.artifactInfo(owner,id);
    if(!m?.downloadPath)throw new FileError('NOT_FOUND');
    const sha=kind==='version'?m.sourceSha256:m.sha256;
    const bytes=kind==='version'?m.sourceBytes:m.bytes;
    const filename=kind==='version'?'model.mpd':m.fileName;
    const mediaType=kind==='version'?'application/octet-stream':m.mediaType;
    if(!digest.safeParse(sha).success||!Number.isSafeInteger(bytes)||bytes<1||!safeNames.has(filename))throw new FileError('INTEGRITY_FAILED');
    const provenance=kind==='version'?{modelId:m.logicalModelId,versionId:id,versionNumber:m.versionNumber}:{modelId:m.modelId,versionId:m.versionId,versionNumber:m.versionNumber,jobId:m.jobId};
    return {kind,id,...provenance,filename,mediaType,sizeBytes:bytes,sha256:sha,...this.signer.create({kind,id,owner,grant:grant.data,sha256:sha})};
  }
  async read(token:unknown){
    const p=this.signer.verify(token);
    if(!p||!await this.active(p.owner,p.grant))throw new FileError('NOT_FOUND');
    const f=p.kind==='version'?await this.files.modelBytes(p.owner,p.id):await this.files.artifactBytes(p.owner,p.id);
    // Link is bound to the exact original digest as well as file ID.
    if(!safeNames.has(f.name)||sha256(f.data)!==p.sha256)throw new FileError('INTEGRITY_FAILED');
    if(!this.signer.verify(token))throw new FileError('NOT_FOUND');
    return f;
  }
}

export function mountSignedDownloads(app:FastifyInstance,downloads:SignedDownloads){
  app.get('/download/signed',async(req,reply)=>{
    // The URL itself is a bearer capability. Do not echo it in any error,
    // redirect, response header or application diagnostic.
    reply.header('Cache-Control','private, no-store').header('Pragma','no-cache')
      .header('Referrer-Policy','no-referrer').header('X-Content-Type-Options','nosniff')
      .header('X-Robots-Tag','noindex, nofollow, noarchive');
    try{
      const query=req.query as Record<string,unknown>;
      if(!query||Object.keys(query).length!==1)throw new FileError('NOT_FOUND');
      const f=await downloads.read(query.token);
      return reply.header('Content-Disposition','attachment; filename="'+f.name+'"').type(f.mediaType).send(f.data);
    }catch(e){
      // No oracle for malformed/expired/revoked/foreign/deleted/corrupt files.
      const limited=e instanceof FileError&&e.code==='RESOURCE_LIMIT';
      return reply.code(limited?429:404).send({error:limited?'RESOURCE_LIMIT':'NOT_FOUND'});
    }
  });
}
