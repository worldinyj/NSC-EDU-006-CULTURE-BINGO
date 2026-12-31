import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStagingSessionCatalog} from './staging-session-catalog.mjs';
import {createStagingEvidenceBridge} from './staging-evidence-bridge.mjs';
import {makeStagingRuntimeFixture} from './staging-runtime-fixture.mjs';
import {canonicalHash,reviewHash} from './content-review.mjs';
import {MemoryGame} from './game.mjs';

const args=f=>({releasePin:f.releasePin,evidencePin:f.evidencePin,input:f.input});
const denied={code:'STAGING_SESSION_CATALOG_INVALID',message:'STAGING_SESSION_CATALOG_INVALID'};
const wrong={code:'EXACT_EVIDENCE_BOUND_PACK_REQUIRED'};
const load=(catalog,p)=>catalog.loadPack(p.packId,p.version,p.hash,p.evidenceHash);
function repin(f){
  const {candidate,evidence}=f.input;
  Object.assign(candidate.manifest,{bundleSha256:canonicalHash(candidate.bundle),eventsSha256:canonicalHash(candidate.events),trustSha256:canonicalHash(candidate.trust)});
  const manifestSha256=canonicalHash(candidate.manifest);
  f.releasePin.manifestSha256=manifestSha256;f.evidencePin.manifestSha256=manifestSha256;f.evidencePin.evidenceSha256=canonicalHash(evidence);
}

test('explicit three args only; missing pins, wrong pins, fallback and unknown properties fail',()=>{
  const f=makeStagingRuntimeFixture();
  for(const input of [
    undefined,null,{}, {releasePin:f.releasePin}, {releasePin:f.releasePin,evidencePin:f.evidencePin},
    {...args(f),bundle:f.input.candidate.bundle}, {...args(f),releasePin:{...f.releasePin,mode:'staging'}},
    {...args(f),evidencePin:{...f.evidencePin,manifestSha256:'e'.repeat(64)}},
  ])assert.throws(()=>createStagingSessionCatalog(input),denied);
});
test('read-only catalog equals bridge, exact selected evidence-bound pack is game eligible and isolated',()=>{
  const f=makeStagingRuntimeFixture(),bridge=createStagingEvidenceBridge({releasePin:f.releasePin,evidencePin:f.evidencePin}).loadCandidate(f.input);
  const original=JSON.stringify(f.input);
  const c=createStagingSessionCatalog(args(f));
  assert.ok(Object.isFrozen(c)&&Object.isFrozen(c.summary)&&Object.isFrozen(c.listPacks())&&Object.isFrozen(c.listPacks()[0]));
  assert.deepEqual(c.summary,bridge.summary);
  assert.deepEqual(c.listPacks(),[f.selection]);
  assert.equal(c.summary.mode,'synthetic_test');assert.equal(c.summary.runtimeAvailable,false);
  assert.equal(c.summary.deployAllowed,false);assert.equal(c.summary.releaseExecuted,false);
  assert.equal(c.summary.networkCalls+c.summary.writes,0);
  assert.doesNotMatch(JSON.stringify(c.summary),/publicKeyPem|runtime-fixture|SYN-RUNTIME|sha256|signature/);
  const p=load(c,f.selection),untouched=load(c,f.selection);
  assert.equal(p.status,'draft');assert.equal(p.sourceType,'user_guidelines_fictional_example');
  assert.equal(p.rounds.length,5);assert.deepEqual(p,bridge.loadPack(f.selection.packId,f.selection.version,f.selection.hash,f.selection.evidenceHash));
  const game=new MemoryGame([p],{clock:()=>1000});const session=game.create('fixture-host',{packId:p.packId,packVersion:p.version,roundCount:5});
  assert.equal(session.pack.packId,p.packId);assert.equal(JSON.stringify(f.input),original);
  p.title='edited detached copy';f.input.candidate.bundle.packs[0].title='edited caller';
  assert.deepEqual(load(c,f.selection),untouched);
});
test('wrong selector, unsigned higher version and other drafts cannot be loaded',()=>{
  const f=makeStagingRuntimeFixture(),c=createStagingSessionCatalog(args(f)),p=f.selection;
  for(const edit of [{version:2},{packId:'SYN-RUNTIME-DRAFT'},{hash:'a'.repeat(64)},{evidenceHash:'b'.repeat(64)},{evidenceHash:undefined}]){
    assert.throws(()=>load(c,{...p,...edit}),wrong);
  }
  const draft=f.input.candidate.bundle.packs[1];f.input.candidate.manifest.packs=[{packId:draft.packId,version:draft.version,hash:reviewHash(f.input.candidate.bundle,draft)}];
  repin(f);assert.throws(()=>createStagingSessionCatalog(args(f)),denied);
});
test('changed pack, evidence, missing evidence, draft-only event and rogue selection reject even if re-pinned',()=>{
  for(const [mutate,repinIt] of [
    [f=>f.input.candidate.bundle.packs[0].title='leak-me',false],
    [f=>f.input.candidate.bundle.packs[0].title='leak-me',true],
    [f=>f.input.evidence[0].checks.answerFairness.status='pending',true],
    [f=>f.input.evidence=[],true],
    [f=>f.input.candidate.events.pop(),true],
    [f=>f.input.candidate.manifest.packs.push({...f.input.candidate.manifest.packs[0]}),true],
    [f=>f.input.candidate.bundle.packs[0].rounds[0].acceptedTileIds=['B99'],true],
  ]){
    const f=makeStagingRuntimeFixture();mutate(f);if(repinIt)repin(f);
    assert.throws(()=>createStagingSessionCatalog(args(f)),denied);
  }
});
test('malformed/direct non-JSON and private key markers fail redacted without invoking getters',()=>{
  const f=makeStagingRuntimeFixture(),hostile=args(f);let invoked=false;
  Object.defineProperty(hostile,'input',{enumerable:true,get(){invoked=true;return f.input;}});
  assert.throws(()=>createStagingSessionCatalog(hostile),denied);assert.equal(invoked,false);
  const cyc=args(f);cyc.input.cycle=cyc;assert.throws(()=>createStagingSessionCatalog(cyc),denied);delete cyc.input.cycle;
  const x=args(f);x.input.candidate.trust[0].publicKeyPem='-----BEGIN PRIVATE KEY-----\nleak-me\n-----END PRIVATE KEY-----';
  assert.throws(()=>createStagingSessionCatalog(x),denied);
});
test('even evidence-bound synthetic mixed source pack is excluded from rehearsal catalog',()=>{
  const f=makeStagingRuntimeFixture({sourceType:'mixed'});
  const bridge=createStagingEvidenceBridge({releasePin:f.releasePin,evidencePin:f.evidencePin}).loadCandidate(f.input);
  const verified=bridge.loadPack(f.selection.packId,f.selection.version,f.selection.hash,f.selection.evidenceHash);
  assert.equal(verified.sourceType,'mixed');
  assert.ok(verified.rounds.some(r=>r.opisSources?.length));
  assert.throws(()=>createStagingSessionCatalog(args(f)),denied);
});
