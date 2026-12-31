import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CHECKS,estimateTraffic,evaluateStagingPlan} from './staging-preflight.mjs';
import {readJsonFile,reviewRequest,signReviewRequest} from './content-review.mjs';
import {assertLoopbackHostPort} from './firebase-emulator-guard.mjs';
import {createServer} from './server.mjs';

const template=readJsonFile(new URL('./staging-plan.template.json',import.meta.url));
const bundle=readJsonFile(new URL('./content-bundle.json',import.meta.url));
const checkedAt='2026-12-31T01:00:00.000Z',now=Date.parse('2026-12-31T02:00:00.000Z');
const clone=()=>structuredClone(template);
function synthetic(){
 const plan=clone();plan.mode='synthetic_test';
 plan.release={version:'0.4.4-dev',commit:'a'.repeat(40),tree:'b'.repeat(40)};
 Object.assign(plan.resources,{projectId:'nsc-edu-006-stg-test',region:'asia-northeast3',baseOrigin:'https://staging.example.invalid/',networkScope:'approved_test_network',credentialMode:'managed_adc_no_key_file',hostAuth:'verified_allowlisted_host',guestAuth:'anonymous_session_bound',projectIsolationConfirmed:true,maxInstances:2,requestConcurrency:20,sessionMinutes:3,classesPerMonth:10,monthlyBudgetKrw:10000,budgetAlerts:[50,80,100],stopProcedure:'human_review_and_suspend_new_sessions'});
 Object.assign(plan.retention,{accessHours:24,rawDays:7,anonymousAggregateDays:90,ttlTimestamp:'firestore_timestamp',recursiveCleanup:'verified_descendant_and_join_code_policy'});
 for(const k of Object.keys(CHECKS))Object.assign(plan.checks[k],{state:'pass',evidenceRef:'EV-SYNTHETIC-ONLY',checkedAt});
 const reviewer=generateKeyPairSync('ed25519'),publisher=generateKeyPairSync('ed25519');
 const trust=[{keyId:'synthetic-reviewer',role:'reviewer',publicKeyPem:reviewer.publicKey.export({type:'spki',format:'pem'})},{keyId:'synthetic-publisher',role:'publisher',publicKeyPem:publisher.publicKey.export({type:'spki',format:'pem'})}];
 const p=bundle.packs[0],review=signReviewRequest(reviewRequest(bundle,p.packId,p.version,'review','synthetic-reviewer','합성 테스트 전용',checkedAt),reviewer.privateKey);
 const publish=signReviewRequest(reviewRequest(bundle,p.packId,p.version,'publish','synthetic-publisher','합성 테스트 전용',checkedAt),publisher.privateKey);
 return {plan,options:{bundle,events:[review,publish],trust,releaseProof:structuredClone(plan.release),now}};
}
test('unfilled template is NO-GO with all 12 evidence requirements pending and five drafts never approved',()=>{
 const r=evaluateStagingPlan(clone(),{bundle,now});
 assert.equal(r.planStatus,'NOT_READY');assert.equal(r.deploymentStatus,'BLOCKED');
 assert.equal(r.deployAllowed,false);assert.deepEqual(r.evidenceCounts,{total:12,passed:0,pending:12,failed:0});assert.equal(r.verifiedPublishedPackCount,0);
 assert.ok(r.blockers.some(x=>x.code==='NO_VERIFIED_PUBLISHED_PACK'));assert.equal(r.estimate,null);
 assert.equal(r.networkCalls,0);assert.equal(r.billingActions,0);assert.equal(r.writes,0);assert.equal(r.deletes,0);
});
test('state polling estimate reproduces recorded synthetic 102×120=12,240 requests; not cost or Firestore reads',()=>{
 const r=estimateTraffic({maxParticipants:100,pollIntervalMs:1500,sessionMinutes:3,classesPerMonth:10});
 assert.equal(r.statePollsPerClass,12240);assert.equal(r.statePollsPerMonth,122400);assert.equal(r.averagePollsPerSecond,68);assert.match(r.scope,/excludes.*Firestore/);
 assert.equal(estimateTraffic({maxParticipants:101,pollIntervalMs:1500,sessionMinutes:3,classesPerMonth:10}),null);
 assert.equal(estimateTraffic({maxParticipants:100,pollIntervalMs:0,sessionMinutes:3,classesPerMonth:10}),null);
});
test('complete synthetic evidence and two trusted role approvals permit review only, never deploy',()=>{
 const {plan,options}=synthetic();const r=evaluateStagingPlan(plan,options);
 assert.equal(r.planStatus,'SYNTHETIC_REVIEW_READY');assert.equal(r.verifiedPublishedPackCount,1);
 assert.equal(r.evidenceCounts.passed,12);assert.equal(r.pendingConfig.length,0);
 assert.equal(r.deployAllowed,false);assert.equal(r.deploymentStatus,'BLOCKED');
 assert.deepEqual(r.blockers.map(x=>x.code),['REAL_CLOUD_ADAPTER_NOT_IMPLEMENTED','ACTUAL_DEPLOYMENT_NOT_AUTHORIZED_BY_TOOL']);
 assert.ok(!JSON.stringify(r).includes('staging.example.invalid'));assert.ok(!JSON.stringify(r).includes('synthetic-reviewer'));
});
test('missing content, wrong release evidence, rejection, pending evidence keep checklist NOT_READY',()=>{
 let {plan,options}=synthetic();
 assert.equal(evaluateStagingPlan(plan,{...options,events:[]}).planStatus,'NOT_READY');
 assert.equal(evaluateStagingPlan(plan,{...options,releaseProof:{...options.releaseProof,tree:'c'.repeat(40)}}).planStatus,'NOT_READY');
 Object.assign(plan.checks.physicalPilot,{state:'fail'});let r=evaluateStagingPlan(plan,options);assert.equal(r.planStatus,'NOT_READY');assert.ok(r.blockers.some(x=>x.code==='FAILED_physicalPilot'));
 Object.assign(plan.checks.physicalPilot,{state:'pending',evidenceRef:null,checkedAt:null});
 r=evaluateStagingPlan(plan,options);assert.ok(r.blockers.some(x=>x.code==='PENDING_physicalPilot'));assert.equal(r.deployAllowed,false);
});
test('reject deployment toggle, cloud adapter, shared project, unauthorized HTTP/credentials and inconsistent TTL',()=>{
 for(const mutate of [
  p=>p.resources.deployEnabled=true,p=>p.resources.cloudAdapter='live',
  p=>p.resources.projectId='worldinyj-production',p=>p.resources.projectId='nsc-edu-001-staging',
  p=>p.resources.baseOrigin='http://staging.example.invalid/',p=>p.resources.baseOrigin='https://secret@staging.example.invalid',
  p=>p.resources.baseOrigin='https://staging.example.invalid/?token=SECRET',p=>p.resources.credentialMode='service-account-key',
  p=>p.resources.firestoreClientAccess='open',p=>p.retention.logRawChoices=true,p=>p.retention.rawDays=1,p=>p.retention.accessHours=25,
  p=>p.resources.monthlyBudgetKrw=-1,p=>p.resources.budgetAlerts=[100],
  p=>p.resources.serviceAccountJson={private_key:'SYNTHETIC-DO-NOT-LOG'}
 ]){const {plan,options}=synthetic();if(mutate.toString().includes('rawDays=1'))plan.retention.accessHours=25;if(mutate.toString().includes('accessHours=25'))plan.retention.rawDays=1;mutate(plan);assert.throws(()=>evaluateStagingPlan(plan,options));}
});
test('evidence role, missing reference, future timestamp and unsigned/tampered content fail closed',()=>{
 for(const mutate of [
  p=>p.checks.physicalPilot.ownerRole='developer',p=>p.checks.physicalPilot.evidenceRef=null,
  p=>p.checks.physicalPilot.checkedAt='2099-01-01T00:00:00.000Z',
  p=>p.checks.physicalPilot.evidenceRef='https://private.example/secret'
 ]){const {plan,options}=synthetic();mutate(plan);assert.throws(()=>evaluateStagingPlan(plan,options));}
 const {plan,options}=synthetic();const tampered={...options.events[1],note:'different'};
 assert.throws(()=>evaluateStagingPlan(plan,{...options,events:[options.events[0],tampered]}));
});
test('CLI is read-only, never echoes malformed or secret-bearing plan, emulator host errors redact raw value',t=>{
 const d=mkdtempSync(join(tmpdir(),'nsc-staging-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
 const bad=clone();bad.resources.baseOrigin='https://REDACTION-FIXTURE-SECRET@invalid.example';
 const path=join(d,'bad.json');writeFileSync(path,JSON.stringify(bad));
 const run=spawnSync(process.execPath,['staging-preflight.mjs',path],{encoding:'utf8'});
 assert.equal(run.status,1);assert.match(run.stderr,/STAGING_PREFLIGHT_FAILED/);assert.ok(!run.stderr.includes('REDACTION-FIXTURE-SECRET'));assert.equal(run.stdout,'');
 const ok=spawnSync(process.execPath,['staging-preflight.mjs'],{encoding:'utf8'});assert.equal(ok.status,2);assert.equal(JSON.parse(ok.stdout).deployAllowed,false);
 assert.throws(()=>assertLoopbackHostPort('https://REDACTION-FIXTURE-SECRET@localhost:9099','TEST_HOST'),e=>!e.message.includes('REDACTION-FIXTURE-SECRET')&&e.message.includes('redacted'));
});
test('staging tools/document are never served publicly and actual runtime still development-only',async t=>{
 const {server}=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const url='http://127.0.0.1:'+server.address().port;
 for(const path of ['/staging-plan.template.json','/staging-preflight.mjs','/STAGING_READINESS_v0.4.4-dev.md']){
  assert.equal((await fetch(url+path)).status,404);
 }
 const run=spawnSync(process.execPath,['server.mjs'],{encoding:'utf8',env:{...process.env,LOCAL_DEMO:'0',FIREBASE_EMULATOR_MODE:'0'},timeout:5000});
 assert.equal(run.status,1);assert.match(run.stderr,/운영 환경에 사용하지 마세요/);
});
