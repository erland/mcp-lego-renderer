import test from 'node:test';
import assert from 'node:assert/strict';
import {lookupModalApp,ensureModalApp,modalAppName} from '../dist/modal/app.js';
test('app verification is lookup only, same default name, no compute',async()=>{
  assert.equal(modalAppName(undefined),'lego-renderer');
  for(const name of ['','BAD','../other','a'.repeat(64)])assert.throws(()=>modalAppName(name));
  const calls=[];
  const client={apps:{async fromName(name,params){calls.push([name,params]);return {appId:'fixture'};}}};
  assert.deepEqual(await lookupModalApp(client,'custom-app'),{appId:'fixture'});
  assert.deepEqual(calls,[['custom-app',{createIfMissing:false}]]);
  await assert.rejects(async()=>lookupModalApp({apps:{async fromName(){throw Error('private-provider-error');}}},'lego-renderer'));
});

test('ensure creates only the named app if absent and reuses an existing app; lookup never creates',async()=>{
  const apps=new Map(),calls=[];
  let created=0;
  const client={apps:{async fromName(name,opts){
    calls.push({name,opts});
    if(!apps.has(name)){
      if(!opts.createIfMissing)throw Error('missing');
      apps.set(name,{appId:'fixture-'+ ++created});
    }
    return apps.get(name);
  }}};
  await assert.rejects(lookupModalApp(client,'lego-renderer'),/missing/);
  assert.equal(created,0);
  const a=await ensureModalApp(client,'lego-renderer');
  assert.equal(created,1);
  assert.equal(await ensureModalApp(client,'lego-renderer'),a);
  assert.equal(await lookupModalApp(client,'lego-renderer'),a);
  assert.equal(created,1);
  assert.deepEqual(calls.map(x=>x.opts.createIfMissing),[false,true,true,false]);
  assert.ok(calls.every(x=>x.name==='lego-renderer'));
  await assert.rejects(async()=>ensureModalApp(client,'../other'));
  assert.equal(calls.length,4);
});
