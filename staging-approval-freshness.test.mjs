import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {canonicalHash,canonicalJson} from './content-review.mjs';
import {makeStagingRuntimeFixture} from './staging-runtime-fixture.mjs';
import {createSyntheticApprovalGate,approvalSnapshotSigningBytes,SYNTHETIC_APPROVAL_MAX_AGE_MS} from './staging-approval-freshness.mjs';

const T=Date.parse('2026-12-31T00:00:00.000Z');
function fixture(){
  const {releasePin,evidencePin,selection,input}=makeStagingRuntimeFixture();
  const authority=generateKeyPairSync('ed25519');
  const authorityPublicKeyPem=authority.publicKey.export({type:'spki',format:'pem'});
  assert.ok(input.candidate.trust.every(k=>k.publicKeyPem!==authorityPublicKeyPem));
  const binding={releasePin,evidencePin,selection};
  const payload={schemaVersion:1,mode:'synthetic_test',generation:1,issuedAt:T,expiresAt:T+60000,status:'valid',
    releasePinHash:canonicalHash(releasePin),evidencePinHash:canonicalHash(evidencePin),selectionHash:canonicalHash(selection)};
  const snapshot=(overrides={},key=authority.privateKey)=>{
    const p={...payload,...overrides};
    return {...p,signature:sign(null,approvalSnapshotSigningBytes(p),key).toString('base64url')};
  };
  let now=T;
  return {binding,payload,snapshot,gate:createSyntheticApprovalGate({authorityPublicKeyPem,clock:()=>now}),setTime:t=>{now=t;},authorityPublicKeyPem};
}
const code=c=>({code:c});
test('explicit independent Ed25519 key, exact protocol bytes and exact pinned status needed',()=>{
  const f=fixture();
  assert.throws(()=>createSyntheticApprovalGate(),code('SYNTHETIC_APPROVAL_AUTHORITY_REQUIRED'));
  const rsa=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey.export({type:'spki',format:'pem'});
  assert.throws(()=>createSyntheticApprovalGate({authorityPublicKeyPem:rsa}),code('INVALID_SYNTHETIC_APPROVAL_AUTHORITY'));
  assert.deepEqual(approvalSnapshotSigningBytes(f.payload),Buffer.from(canonicalJson(f.payload),'utf8'));
  assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_SNAPSHOT_REQUIRED'));
  const accepted=f.gate.accept(f.snapshot());
  const summary=f.gate.assertCurrent(f.binding);
  assert.deepEqual(accepted,summary);assert.equal(summary.status,'valid');assert.equal(summary.runtimeAvailable,false);
  assert.equal(summary.deployAllowed,false);assert.equal(summary.approvedForProduction,false);
  assert.equal(summary.releaseExecuted,false);assert.equal(summary.authorityIdentityVerification,'not-performed');
  assert.ok(Object.isFrozen(summary));
  assert.doesNotMatch(JSON.stringify(summary),/signature|PUBLIC KEY|releasePinHash|selectionHash|SYN-RUNTIME/);
});
test('expired, future, malformed or overlong snapshots fail; exact expiry boundary and clock rollback cannot revive',()=>{
  const f=fixture();
  for(const [overrides,expected] of [
    [{issuedAt:T+1,expiresAt:T+1000},'SYNTHETIC_APPROVAL_FUTURE'],
    [{issuedAt:T-1000,expiresAt:T},'SYNTHETIC_APPROVAL_EXPIRED'],
    [{expiresAt:T+SYNTHETIC_APPROVAL_MAX_AGE_MS+1},'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'],
    [{expiresAt:T},'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'],
    [{generation:0},'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'],
    [{mode:'production'},'INVALID_SYNTHETIC_APPROVAL_SNAPSHOT']
  ]) assert.throws(()=>f.gate.accept(f.snapshot(overrides)),code(expected));
  f.gate.accept(f.snapshot());f.setTime(T+59999);
  assert.equal(f.gate.assertCurrent(f.binding).status,'valid');
  f.setTime(T+60000);assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_EXPIRED'));
  f.setTime(T+59999);assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_CLOCK_INVALID'));
});
test('bad authority signature, tamper, malformed input and same generation conflict do not authenticate status changes',()=>{
  const f=fixture(),untrusted=generateKeyPairSync('ed25519');
  const initial=f.snapshot();f.gate.accept(initial);
  assert.throws(()=>f.gate.accept(f.snapshot({generation:2,status:'revoked'},untrusted.privateKey)),code('INVALID_SYNTHETIC_APPROVAL_SIGNATURE'));
  assert.throws(()=>f.gate.accept({...initial,status:'revoked'}),code('INVALID_SYNTHETIC_APPROVAL_SIGNATURE'));
  assert.throws(()=>f.gate.accept({...initial,signature:'A'.repeat(85)}),code('INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'));
  assert.throws(()=>f.gate.accept({...initial,secret:'SENTINEL'}),code('INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'));
  let accessed=false;
  const fake={...initial};Object.defineProperty(fake,'signature',{enumerable:true,get(){accessed=true;throw Error('SENTINEL');}});
  assert.throws(()=>f.gate.accept(fake),code('INVALID_SYNTHETIC_APPROVAL_SNAPSHOT'));assert.equal(accessed,false);
  assert.throws(()=>f.gate.accept(f.snapshot({status:'revoked'})),code('SYNTHETIC_APPROVAL_GENERATION_CONFLICT'));
  assert.equal(f.gate.accept(initial).generation,1);
  assert.equal(f.gate.assertCurrent(f.binding).status,'valid');
});
test('monotonic generation and issued time; identical replay allowed, rollback and conflicting generations rejected',()=>{
  const f=fixture();
  f.gate.accept(f.snapshot());f.setTime(T+1);
  const second=f.snapshot({generation:2,issuedAt:T+1,expiresAt:T+60001});
  f.gate.accept(second);assert.equal(f.gate.accept(second).generation,2);
  assert.throws(()=>f.gate.accept(f.snapshot()),code('SYNTHETIC_APPROVAL_ROLLBACK'));
  assert.throws(()=>f.gate.accept(f.snapshot({generation:3})),code('SYNTHETIC_APPROVAL_ROLLBACK'));
  assert.throws(()=>f.gate.accept(f.snapshot({generation:2,issuedAt:T+1,expiresAt:T+60002})),code('SYNTHETIC_APPROVAL_GENERATION_CONFLICT'));
  assert.equal(f.gate.assertCurrent(f.binding).generation,2);
});
test('fresh authority revocation is terminal; prior, future higher valid, alternate pins cannot revive',()=>{
  const f=fixture();f.gate.accept(f.snapshot());
  const revoked=f.snapshot({generation:2,status:'revoked'});
  assert.equal(f.gate.accept(revoked).status,'revoked');
  assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_REVOKED'));
  assert.throws(()=>f.gate.accept(f.snapshot()),code('SYNTHETIC_APPROVAL_ROLLBACK'));
  assert.throws(()=>f.gate.accept(f.snapshot({generation:3})),code('SYNTHETIC_APPROVAL_REVOKED'));
  assert.equal(f.gate.accept(revoked).status,'revoked');
  assert.equal(f.gate.accept(f.snapshot({generation:4,status:'revoked'})).status,'revoked');
  assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_REVOKED'));
});
test('all three pin domains exact; higher authenticated changed binding permanently closes the old gate',()=>{
  const f=fixture();f.gate.accept(f.snapshot());
  for(const mutant of [
    b=>{b.releasePin.release.commit='f'.repeat(40);},
    b=>{b.evidencePin.evidenceSha256='f'.repeat(64);},
    b=>{b.selection.evidenceHash='f'.repeat(64);},
    b=>{b.selection.version++;},
  ]){
    const changed=structuredClone(f.binding);mutant(changed);
    assert.throws(()=>f.gate.assertCurrent(changed),code('SYNTHETIC_APPROVAL_BINDING_MISMATCH'));
  }
  assert.equal(f.gate.assertCurrent(f.binding).status,'valid');
  const changedPin=f.snapshot({generation:2,selectionHash:'f'.repeat(64)});
  assert.throws(()=>f.gate.accept(changedPin),code('SYNTHETIC_APPROVAL_BINDING_MISMATCH'));
  assert.throws(()=>f.gate.assertCurrent(f.binding),code('SYNTHETIC_APPROVAL_BINDING_MISMATCH'));
  assert.throws(()=>f.gate.accept(f.snapshot({generation:3})),code('SYNTHETIC_APPROVAL_BINDING_MISMATCH'));
});
