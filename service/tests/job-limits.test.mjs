import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyJobLimit,isDailyJobLimit,DEFAULT_DAILY_JOBS} from '../dist/jobs/limits.js';
import {Lifecycle} from '../dist/jobs/lifecycle.js';

test('daily job quota configuration: default, bounds and strict decimal validation',()=>{
  assert.equal(DEFAULT_DAILY_JOBS,10);
  assert.equal(dailyJobLimit(undefined),10);
  assert.equal(dailyJobLimit(''),10);
  for(const n of [1,10,50,999,1000]){
    assert.equal(dailyJobLimit(String(n)),n);
    assert.equal(isDailyJobLimit(n),true);
  }
  for(const raw of ['0','-1','1001','100000000000000000000','1.5','1.0','1e2','01','+1',' 1','1 ','1\n','\t','NaN','Infinity','0x10','invalid']){
    assert.throws(()=>dailyJobLimit(raw),{message:'Invalid LEGO_MAX_DAILY_JOBS'});
  }
  for(const value of [undefined,null,'10',true,NaN,Infinity,-1,0,1.5,1001]){
    assert.equal(isDailyJobLimit(value),false);
    assert.throws(()=>new Lifecycle(null,null,null,null,null,null,value===undefined?NaN:value),{message:'Invalid LEGO_MAX_DAILY_JOBS'});
  }
});
