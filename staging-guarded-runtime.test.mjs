import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {createGuardedSyntheticStagingRuntime} from './staging-guarded-runtime.mjs';
import {makeStagingRuntimeFixture} from './staging-runtime-fixture.mjs';
import {approvalSnapshotSigningBytes} from './staging-approval-freshness.mjs';
import {canonicalHash} from './content-review.mjs';

const code=expected=>e=>e?.code===expected;
function fixture(){
  const {releasePin,evidencePin,input,selection}=makeStagingRuntimeFixture();
  const authority=generateKeyPairSync('ed25519'),outsider=generateKeyPairSync('ed25519');
  let now=100000;
  const options={releasePin,evidencePin,input,selection,authorityPublicKeyPem:authority.publicKey.export({type:'spki',format:'pem'}),clock:()=>now};
  function snapshot(generation,changes={},key=authority.privateKey){
    const payload={schemaVersion:1,mode:'synthetic_test',generation,issuedAt:now,expiresAt:now+1000,status:'valid',
      releasePinHash:canonicalHash(releasePin),evidencePinHash:canonicalHash(evidencePin),selectionHash:canonicalHash(selection),...changes};
    return {...payload,signature:sign(null,approvalSnapshotSigningBytes(payload),key).toString('base64url')};
  }
  return {options,selection,snapshot,outsider,setTime:t=>{now=t;}};
}
function command(host,action){
  const s=host.state();return host.command({action,expectedRevision:s.revision,...s.round?{roundId:s.round.rid}:{}});
}
function session(f){
  const rt=createGuardedSyntheticStagingRuntime(f.options);
  rt.acceptSnapshot(f.snapshot(1));
  const host=rt.createSession(f.selection),g=rt.createGuest();
  const joinCode=host.state().code;g.join(joinCode);
  const opened=command(host,'start');
  const submit={type:'pass',tileId:null,idempotencyKey:'synthetic-guarded-001'};
  g.submit(opened.round.rid,submit);
  return {rt,host,g,joinCode,round:opened.round.rid,revision:opened.revision,submit};
}
function assertAllBlocked(state,expected){
  const {rt,host,g,joinCode,round,revision,submit}=state;
  for(const op of [
    ()=>rt.listPacks(),()=>rt.createSession({}),()=>rt.createGuest(),
    ()=>host.state(),()=>host.command({action:'close',expectedRevision:revision,roundId:round}),
    ()=>g.join(joinCode),()=>g.state(),()=>g.submit(round,submit),()=>g.practice('B01'),
  ])assert.throws(op,code(expected));
}

test('no default authority/snapshot, exact pinned binding and no alternate pack fallback',()=>{
  const f=fixture();
  assert.throws(()=>createGuardedSyntheticStagingRuntime(),code('GUARDED_CONFIGURATION_INVALID'));
  assert.throws(()=>createGuardedSyntheticStagingRuntime({...f.options,authorityPublicKeyPem:undefined}),code('GUARDED_CONFIGURATION_INVALID'));
  assert.throws(()=>createGuardedSyntheticStagingRuntime({...f.options,gate:{}}),code('GUARDED_CONFIGURATION_INVALID'));
  const rt=createGuardedSyntheticStagingRuntime(f.options);
  assert.equal(rt.summary.deployAllowed,false);assert.equal(rt.summary.runtimeAvailable,false);assert.equal(rt.summary.approvedForProduction,false);
  assert.equal(rt.status().status,'GUARDED_STATUS_REQUIRED');
  for(const op of [()=>rt.listPacks(),()=>rt.createSession(f.selection),()=>rt.createGuest()])assert.throws(op,code('GUARDED_STATUS_REQUIRED'));
  const accepted=rt.acceptSnapshot(f.snapshot(1));
  assert.equal(accepted.status,'GUARDED_STATUS_ACCEPTED_CHECK_CURRENT_ON_EACH_OPERATION');
  assert.equal(accepted.authorityIdentityVerification,'not-performed');
  assert.deepEqual(rt.listPacks(),[f.selection]);
  assert.throws(()=>rt.createSession({...f.selection,version:2}),code('GUARDED_SELECTION_REQUIRED'));
  assert.doesNotMatch(JSON.stringify(accepted),/PUBLIC KEY|signature|manifestSha256|selectionHash/);
});

test('five-round guarded synthetic flow verifies each scoped action, no pre-reveal answers, no real authorization',()=>{
  const f=fixture(),rt=createGuardedSyntheticStagingRuntime(f.options);
  rt.acceptSnapshot(f.snapshot(1));
  const host=rt.createSession(f.selection),guests=Array.from({length:8},()=>rt.createGuest());
  for(const g of guests)g.join(host.state().code);
  command(host,'start');let count=0;
  for(let i=0;i<5;i++){
    const state=host.state();assert.equal(state.round.reveal,undefined);assert.equal(state.syntheticOnly,true);
    assert.equal(state.approvedForProduction,false);assert.equal(state.pack.draft,true);
    for(const [j,g] of guests.entries()){
      assert.equal(g.state().round.reveal,undefined);
      const input={type:'pass',tileId:null,idempotencyKey:'synthetic-'+i+'-'+j};
      const first=g.submit(state.round.rid,input);assert.deepEqual(g.submit(state.round.rid,input),first);count++;
    }
    command(host,'close');assert.equal(host.state().round.reveal,undefined);
    assert.ok(command(host,'reveal').round.reveal);
    command(host,i===4?'finish':'next');
  }
  assert.equal(count,40);
  for(const g of guests)g.practice('B01');
  assert.deepEqual(command(host,'closePractice').practiceSummary,{kind:'withheld'});
  assert.equal(guests[0].state().practiceSummary,undefined);
});

test('authenticated newer revocation seals every existing host/guest capability and rejects all later status updates',()=>{
  const f=fixture(),s=session(f);
  const sealed=s.rt.acceptSnapshot(f.snapshot(2,{status:'revoked'}));
  assert.equal(sealed.status,'GUARDED_SESSION_SEALED');assert.equal(sealed.generation,2);
  assertAllBlocked(s,'GUARDED_SESSION_SEALED');
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(3)),code('GUARDED_SESSION_SEALED'));
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(1)),code('GUARDED_SESSION_SEALED'));
});

test('authenticated newer selection, release or evidence binding change permanently seals stale session',()=>{
  for(const field of ['selectionHash','releasePinHash','evidencePinHash']){
    const f=fixture(),s=session(f);
    assert.equal(s.rt.acceptSnapshot(f.snapshot(2,{[field]:'a'.repeat(64)})).status,'GUARDED_SESSION_SEALED');
    assertAllBlocked(s,'GUARDED_SESSION_SEALED');
    assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(3)),code('GUARDED_SESSION_SEALED'));
  }
  const f=fixture(),rt=createGuardedSyntheticStagingRuntime(f.options);
  assert.equal(rt.acceptSnapshot(f.snapshot(1,{selectionHash:'a'.repeat(64)})).status,'GUARDED_SESSION_SEALED');
  assert.throws(()=>rt.createSession(f.selection),code('GUARDED_SESSION_SEALED'));
});

test('expiry blocks every operation; newer signed same-pin refresh resumes unsealed session without resetting state',()=>{
  const f=fixture(),s=session(f);f.setTime(101000);
  assertAllBlocked(s,'GUARDED_CURRENT_STATUS_REQUIRED');
  const refreshed=s.rt.acceptSnapshot(f.snapshot(2));
  assert.equal(refreshed.generation,2);assert.equal(s.host.state().round.submittedCount,1);
  assert.equal(s.g.state().me.receipt.type,'pass');
  assert.equal(s.g.submit(s.round,s.submit).status,'accepted');
  assert.equal(s.host.state().round.submittedCount,1);
});

test('unauthenticated revoke/rollback/conflicting replay suspends rather than seals; identical replay cannot clear suspension',()=>{
  const f=fixture(),s=session(f);
  // Outsider signature claims revocation: never treat it as authoritative.
  const fake=f.snapshot(2,{status:'revoked'},f.outsider.privateKey);
  assert.throws(()=>s.rt.acceptSnapshot(fake),code('GUARDED_STATUS_INVALID'));
  assert.equal(s.rt.status().status,'GUARDED_STATUS_SUSPENDED');assert.equal(s.rt.status().generation,1);
  assertAllBlocked(s,'GUARDED_STATUS_SUSPENDED');
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(1)),code('GUARDED_NEWER_STATUS_REQUIRED'));
  assertAllBlocked(s,'GUARDED_STATUS_SUSPENDED');
  assert.equal(s.rt.acceptSnapshot(f.snapshot(2)).generation,2);
  assert.equal(s.host.state().round.submittedCount,1);
  // Even signed rollback/conflicting same-generation snapshot is invalid; need higher generation.
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(1)),code('GUARDED_STATUS_INVALID'));
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(2)),code('GUARDED_NEWER_STATUS_REQUIRED'));
  assert.equal(s.rt.acceptSnapshot(f.snapshot(3)).generation,3);
  assert.throws(()=>s.rt.acceptSnapshot(f.snapshot(3,{status:'revoked'})),code('GUARDED_STATUS_INVALID'));
  assertAllBlocked(s,'GUARDED_STATUS_SUSPENDED');
  assert.equal(s.rt.acceptSnapshot(f.snapshot(4)).generation,4);
  assert.equal(s.g.state().me.receipt.type,'pass');
});

test('malformed or malicious snapshot and mutation during operation cannot expose or reopen raw state',()=>{
  const f=fixture(),s=session(f);let accessed=false;
  const untrusted={...f.snapshot(2)};
  Object.defineProperty(untrusted,'signature',{enumerable:true,get(){accessed=true;return 'secret';}});
  assert.throws(()=>s.rt.acceptSnapshot(untrusted),code('GUARDED_STATUS_INVALID'));
  assert.equal(accessed,false);assertAllBlocked(s,'GUARDED_STATUS_SUSPENDED');
  s.rt.acceptSnapshot(f.snapshot(2));
  const revoke=f.snapshot(3,{status:'revoked'});
  const input=new Proxy({action:'close',expectedRevision:s.revision,roundId:s.round},{ownKeys(target){
    s.rt.acceptSnapshot(revoke);
    return Reflect.ownKeys(target);
  }});
  // Guard checks again after copying caller input, so a reentrant revoke blocks command.
  assert.throws(()=>s.host.command(input),code('GUARDED_SESSION_SEALED'));
  assertAllBlocked(s,'GUARDED_SESSION_SEALED');
});
