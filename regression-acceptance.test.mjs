import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classify} from './tools/regression-acceptance.mjs';
import {managedRuntimeSignals,runtimeProfile} from './tools/runtime-profile.mjs';
const rec=(name,result,skipReason)=>({nesting:0,name,file:'x.test.mjs',result,...(skipReason?{skipReason}:{})});
const lpSkip='not_applicable: managed runtime signal K_SERVICE present; local positive is accepted only from a local loopback run';
test('runtime profile reads signals without editing the environment',()=>{
 const env=Object.freeze({K_SERVICE:'svc',NODE_ENV:'development'});
 assert.deepEqual(managedRuntimeSignals(env),['K_SERVICE']);assert.equal(runtimeProfile(env),'managed');
 assert.deepEqual(managedRuntimeSignals({NODE_ENV:'production'}),['NODE_ENV=production']);
 assert.equal(runtimeProfile({K_SERVICE:''}),'local');assert.equal(runtimeProfile({}),'local');
});
test('acceptance: local and managed result sets are accepted independently',()=>{
 const local=[rec('a','pass'),rec('[local-positive] boundary','pass'),rec('[managed-negative] denied','pass')];
 const l=classify(local,{});assert.equal(l.accepted,true);assert.equal(l.localPositive.status,'pass');assert.equal(l.managedNegative.status,'pass');
 const managed=[rec('a','pass'),rec('[local-positive] boundary','skip',lpSkip),rec('[managed-negative] denied','pass')];
 const m=classify(managed,{K_SERVICE:'svc'});assert.equal(m.accepted,true);assert.equal(m.localPositive.status,'not_applicable');assert.equal(m.localPositive.acceptedHere,false);
 // A managed run never counts as local positive evidence, and a skip is never allowed locally.
 assert.equal(classify(managed,{}).accepted,false);
 assert.equal(classify([...managed.slice(0,2),rec('[managed-negative] denied','fail')],{K_SERVICE:'svc'}).accepted,false);
 assert.equal(classify([rec('a','skip','todo'),...managed.slice(1)],{K_SERVICE:'svc'}).accepted,false);
 assert.equal(classify([rec('a','fail'),...local.slice(1)],{}).accepted,false);
 assert.equal(classify(local,{K_SERVICE:'svc'}).accepted,false,'local-positive must not run in managed');
 assert.ok(m.notEvidenceOf.includes('real IAP authentication'));
});
