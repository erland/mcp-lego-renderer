import {readFile} from 'node:fs/promises';
import {releaseSchema,type Release} from './contract.js';
import {z} from 'zod';

const repo='erland/mcp-lego-renderer';
const prefix='ghcr.io/'+repo;
const versionPattern=/^v[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$/;
const hex=z.string().regex(/^[a-f0-9]{64}$/);
const revision=z.string().regex(/^[a-f0-9]{40}$/);
const reference=z.object({tag:z.string(),digest:z.string()});
const manifest=z.object({
  version:z.string(),revision,releaseScope:z.literal('public-images'),
  platform:z.literal('linux/amd64'),images:z.object({api:reference,dispatcher:reference,renderer:reference}),
  rendererSourceSha256:hex,ldrawSha256:hex,securityReportSha256:hex,publicSourceIndexSha256:hex
});
export function parseRelease(raw:unknown,version:string,builtRevision:string):Release{
  const m=manifest.parse(raw);
  if(!versionPattern.test(version)||m.version!==version||m.revision!==builtRevision)throw Error('Release version/revision mismatch');
  for(const role of ['api','dispatcher','renderer'] as const){
    const base=prefix+'-'+role;
    const image=m.images[role];
    if(image.tag!==base+':'+version||!image.digest.startsWith(base+'@sha256:')||!hex.safeParse(image.digest.slice((base+'@sha256:').length)).success)throw Error('Release image mismatch');
  }
  return releaseSchema.parse({image:m.images.renderer.digest,rendererSourceSha256:m.rendererSourceSha256,ldrawSha256:m.ldrawSha256});
}
// The manifest is public release metadata, not user input. No credentials sent.
// Resolve once per startup, then persist the digest and source/library hashes in
// each job; the existing worker result validation checks them again.
export async function resolveRelease(env:NodeJS.ProcessEnv,fetcher:typeof fetch=fetch,readRevision:()=>Promise<string>=()=>readFile('/srv/lego/revision','utf8')):Promise<Release>{
  const version=env.LEGO_VERSION;
  const manual=[env.LEGO_WORKER_IMAGE,env.LEGO_RENDERER_SOURCE_SHA256,env.LEGO_LDRAW_SHA256];
  if(!version)return releaseSchema.parse({image:manual[0],rendererSourceSha256:manual[1],ldrawSha256:manual[2]});
  if(manual.some(Boolean))throw Error('Do not mix LEGO_VERSION with renderer metadata overrides');
  if(!versionPattern.test(version))throw Error('Invalid LEGO_VERSION');
  const builtRevision=revision.parse((await readRevision()).trim());
  const url='https://github.com/'+repo+'/releases/download/'+version+'/release-manifest.json';
  const response=await fetcher(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json'},redirect:'follow'});
  if(!response.ok||!response.body)throw Error('Release metadata unavailable');
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];let size=0;
  try{
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65536)throw Error('Release manifest too large');
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  return parseRelease(JSON.parse(Buffer.concat(chunks).toString('utf8')),version,builtRevision);
}
