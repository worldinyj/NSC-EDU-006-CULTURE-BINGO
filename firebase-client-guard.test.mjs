import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRuntime} from './client/firebase-auth.ts';
const base={authMode:'firebase_emulator',projectId:'demo-nsc-edu-006',authEmulatorUrl:'http://127.0.0.1:9099'};
test('browser Auth SDK config fails closed outside explicit loopback demo mode',()=>{
  assert.equal(validateRuntime(base,'http://localhost:3000').projectId,base.projectId);
  for(const patch of [{projectId:'real-project'},{authEmulatorUrl:'https://example.com:9099'},{authEmulatorUrl:'http://user@127.0.0.1:9099'},{authEmulatorUrl:'http://127.0.0.1:9099/path'},{authEmulatorUrl:'http://127.0.0.1:9099?x=1'},{authMode:'local'}]){
    assert.throws(()=>validateRuntime({...base,...patch},'http://127.0.0.1:3000'));
  }
  assert.throws(()=>validateRuntime(base,'https://preview.example'));
});
