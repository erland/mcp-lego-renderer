import test from 'node:test';
import assert from 'node:assert/strict';
import {sanitizedModalDiagnostic} from '../dist/jobs/python-modal.js';

test('Modal diagnostics retain only typed allowlisted fields',()=>{
  const report={kind:'remote_probe',uid:10001,gid:10001,targetDirectory:true,targetSymlink:false,
    targetWritable:true,targetFileExists:false,helperExists:false,helperRegular:false,
    helperExecutable:false,writeProbe:true,secret:'never log'};
  const {secret,...expected}=report;
  assert.deepEqual(sanitizedModalDiagnostic(report),expected);
  assert.equal(sanitizedModalDiagnostic({...report,uid:'private'}),undefined);
  assert.equal(sanitizedModalDiagnostic({kind:'upload_error',step:'sdk_copy',reason:'not_found',
    exceptionTypes:['private account token']}),undefined);
  assert.deepEqual(sanitizedModalDiagnostic({kind:'upload_error',step:'sdk_copy',reason:'not_found',
    exceptionTypes:['NotFoundError','ServiceError'],message:'never log'}),
    {kind:'upload_error',step:'sdk_copy',reason:'not_found',exceptionTypes:['NotFoundError','ServiceError']});
  assert.equal(sanitizedModalDiagnostic({kind:'arbitrary',message:'never log'}),undefined);
});
