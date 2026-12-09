import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRelease,resolveRelease} from '../dist/jobs/release.js';
const version='v0.5.2',revision='a'.repeat(40),hex='b'.repeat(64),prefix='ghcr.io/erland/mcp-lego-renderer-';
const images=Object.fromEntries(['api','dispatcher','renderer'].map(role=>[role,{tag:prefix+role+':'+version,digest:prefix+role+'@sha256:'+hex}]));
const m={version,revision,releaseScope:'public-images',platform:'linux/amd64',images,rendererSourceSha256:hex,ldrawSha256:hex,securityReportSha256:hex};
const expected={image:images.renderer.digest,rendererSourceSha256:hex,ldrawSha256:hex};
test('version resolves immutable renderer metadata from matching release',async()=>{
  assert.deepEqual(parseRelease(m,version,revision),expected);
  // Previously published manifests remain readable; historical extra metadata is ignored.
  assert.deepEqual(parseRelease({...m,publicSourceIndexSha256:hex},version,revision),expected);
  let calls=0;
  const r=await resolveRelease({LEGO_VERSION:version},async(url,opts)=>{
    calls++;assert.equal(url,'https://github.com/erland/mcp-lego-renderer/releases/download/'+version+'/release-manifest.json');
    assert.equal(opts.headers.Accept,'application/json');return new Response(JSON.stringify(m));
  },async()=>revision+'\n');
  assert.equal(calls,1);assert.deepEqual(r,expected);
});
test('reject wrong release/revision, missing security evidence, wrong repository and mutable renderer tag',()=>{
  for(const change of [{version:'v9.9.9'},{revision:'f'.repeat(40)},{releaseScope:'owner-private-pilot'},{securityReportSha256:undefined},{images:{...images,renderer:{...images.renderer,digest:images.renderer.tag}}},{images:{...images,renderer:{...images.renderer,digest:'ghcr.io/other/renderer@sha256:'+hex}}},{images:{...images,dispatcher:{...images.dispatcher,tag:prefix+'dispatcher:latest'}}}])assert.throws(()=>parseRelease({...m,...change},version,revision));
});
test('fail closed on invalid version, mixed config, missing manifest and oversized body',async()=>{
  const never=async()=>{throw Error('unexpected network')};
  await assert.rejects(resolveRelease({LEGO_VERSION:'latest'},never),/Invalid LEGO_VERSION/);
  await assert.rejects(resolveRelease({LEGO_VERSION:version,LEGO_WORKER_IMAGE:images.renderer.digest},never),/Do not mix/);
  await assert.rejects(resolveRelease({LEGO_VERSION:version},async()=>new Response('',{status:404}),async()=>revision),/unavailable/);
  await assert.rejects(resolveRelease({LEGO_VERSION:version},async()=>new Response('x'.repeat(65537)),async()=>revision),/too large/);
});
test('explicit offline renderer metadata still works with no network',async()=>{
  assert.deepEqual(await resolveRelease({LEGO_WORKER_IMAGE:expected.image,LEGO_RENDERER_SOURCE_SHA256:hex,LEGO_LDRAW_SHA256:hex},async()=>{throw Error('network forbidden')}),expected);
});
