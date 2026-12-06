import test from 'node:test';
import assert from 'node:assert/strict';
import {lookupModalApp,modalAppName} from '../dist/modal/app.js';
test('app verification is lookup only, same default name, no compute',async()=>{
  assert.equal(modalAppName(undefined),'lego-renderer');
  for(const name of ['','BAD','../other','a'.repeat(64)])assert.throws(()=>modalAppName(name));
  const calls=[];
  const client={apps:{async fromName(name,params){calls.push([name,params]);return {appId:'fixture'};}}};
  assert.deepEqual(await lookupModalApp(client,'custom-app'),{appId:'fixture'});
  assert.deepEqual(calls,[['custom-app',{createIfMissing:false}]]);
  await assert.rejects(async()=>lookupModalApp({apps:{async fromName(){throw Error('private-provider-error');}}},'lego-renderer'));
});
