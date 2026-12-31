import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {canonicalHash,reviewHash,reviewRequest,signReviewRequest} from './content-review.mjs';
import {CRITERIA,reviewNote,publishNote} from './approval-workflow.mjs';
import {createOfflineStagingAdapter} from './staging-adapter.mjs';
import {createStagingEvidenceBridge} from './staging-evidence-bridge.mjs';

const release={version:'0.4.6-dev',commit:'c'.repeat(40),tree:'d'.repeat(40)};
const ref={contentType:'educational_paraphrase',sourceRef:'Synthetic example',reviewStatus:'draft'};
const provenance={type:'user_supplied',receivedAt:'2026-12-31'};
function syntheticPack(packId,version){
  return {schemaVersion:'1.0',packId,version,status:'draft',title:'Synthetic bridge fixture',
    sourceType:'user_guidelines_fictional_example',audience:['all'],frameworkVersion:'user-provided-2026-12-31',review:null,
    tiles:Array.from({length:9},(_,i)=>({id:'B0'+(i+1),label:'Fixture tile '+i,
      principleRefs:['AA'],attributeRefs:['AA1'],behaviorRefs:[],...ref})),
    rounds:Array.from({length:5},(_,i)=>({id:'R0'+(i+1),scenario:'Synthetic exercise '+i,scenarioType:'fictional',
      acceptedTileIds:(i?[2*i,2*i+1]:[1]).map(n=>'B0'+n),explanation:'Synthetic explanation',
      sourceRefs:['AA1'],reviewStatus:'draft'}))};
}
const hash=s=>canonicalHash('BRIDGE-SYNTHETIC:'+s);
function fixture(){
  const bundle={framework:{schemaVersion:'1.0',source:provenance,principles:Array.from({length:10},(_,i)=>{
    const id='A'+String.fromCharCode(65+i);
    return {id,number:i+1,title:'Fixture principle '+i,english:'Fixture '+i,
      attributes:Array.from({length:4},(_,k)=>({id:id+(k+1),title:'Fixture',definition:'Synthetic definition'}))};
  })},behaviors:{schemaVersion:'1.0',source:provenance,behaviors:[{id:'SYN-BRIDGE-ACTION',
    role:'employee',principleId:'AA',label:'Synthetic action',attributeRefs:['AA1'],...ref}]},
    packs:[syntheticPack('SYN-BRIDGE-ONE',1),syntheticPack('SYN-BRIDGE-ONE',2),syntheticPack('SYN-BRIDGE-TWO',1)]};
  const keys=['reviewer','publisher'].map(role=>({role,keyId:'bridge-fixture-'+role,...generateKeyPairSync('ed25519')}));
  const trust=keys.map(({role,keyId,publicKey})=>({role,keyId,publicKeyPem:publicKey.export({type:'spki',format:'pem'})}));
  const times=['2026-12-31T00:00:00.000Z','2026-12-31T00:00:01.000Z','2026-12-31T00:00:02.000Z','2026-12-31T00:00:03.000Z'];
  const evidenceFor=p=>({schemaVersion:1,packId:p.packId,packVersion:p.version,contentHash:reviewHash(bundle,p),
    completedAt:times[0],reviewerKeyId:keys[0].keyId,
    checks:Object.fromEntries(CRITERIA.map(c=>[c,{status:'pass',recordHash:hash(c)}])),
    sourceProofs:{officialEditionHash:hash('edition'),sourceComparisonHash:hash('comparison'),distributionAuthorizationHash:hash('distribution'),opisEvidenceHash:null}});
  const event=(p,action,note,at=times[action==='review'?1:action==='publish'?2:3],i=action==='review'?0:1)=>
    signReviewRequest(reviewRequest(bundle,p.packId,p.version,action,keys[i].keyId,note,at),keys[i].privateKey);
  const signed=(p,e,legacy=false)=>{
    const review=event(p,'review',legacy?'legacy review':reviewNote(e));
    return [review,event(p,'publish',legacy?'legacy publish':publishNote(e,review))];
  };
  const p=bundle.packs[0],e=evidenceFor(p);
  const candidate={manifest:{schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},
    packs:[{packId:p.packId,version:p.version,hash:reviewHash(bundle,p)}],sourceHosts:[]},
    bundle,events:signed(p,e),trust};
  return {input:{candidate,evidence:[e]},p,e,event,signed,evidenceFor,times};
}
// Synthetic test helper; no real release authority or production content.
function pins(input){
  const {candidate,evidence}=input;
  Object.assign(candidate.manifest,{bundleSha256:canonicalHash(candidate.bundle),
    eventsSha256:canonicalHash(candidate.events),trustSha256:canonicalHash(candidate.trust)});
  const releasePin={schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},manifestSha256:canonicalHash(candidate.manifest)};
  return {releasePin,evidencePin:{schemaVersion:1,app:releasePin.app,mode:releasePin.mode,manifestSha256:releasePin.manifestSha256,evidenceSha256:canonicalHash(evidence)}};
}
const code=c=>({code:c});
const load=(input,p=pins(input))=>createStagingEvidenceBridge(p).loadCandidate(input);
test('defaults and either absent pin fail closed; evidence pin must bind the exact release manifest',()=>{
  const {input}=fixture(),p=pins(input),bridge=createStagingEvidenceBridge();
  assert.equal(bridge.status.status,'BLOCKED_NO_EXTERNAL_PINS');
  assert.throws(()=>bridge.loadCandidate(input),code('BOTH_EXTERNAL_PINS_REQUIRED'));
  assert.throws(()=>createStagingEvidenceBridge({releasePin:p.releasePin}),code('BOTH_EXTERNAL_PINS_REQUIRED'));
  assert.throws(()=>createStagingEvidenceBridge({evidencePin:p.evidencePin}),code('BOTH_EXTERNAL_PINS_REQUIRED'));
  assert.throws(()=>createStagingEvidenceBridge({...p,evidencePin:{...p.evidencePin,manifestSha256:'f'.repeat(64)}}),code('EVIDENCE_PIN_RELEASE_MISMATCH'));
  assert.throws(()=>createStagingEvidenceBridge({...p,evidencePin:{...p.evidencePin,mode:'staging'}}),code('INVALID_EVIDENCE_PIN'));
});
test('only selected exact current evidence-bound pack can be read; no runtime and no source mutation',()=>{
  const {input,evidenceFor,signed}=fixture(),c=input.candidate,extra=c.bundle.packs[2],extraEvidence=evidenceFor(extra);
  input.evidence.push(extraEvidence); c.events.push(...signed(extra,extraEvidence));
  const p=pins(input),bridge=createStagingEvidenceBridge(p);
  const result=bridge.loadCandidate(input),selected=result.listPacks()[0];
  assert.equal(result.listPacks().length,1);
  assert.equal(result.summary.status,'SYNTHETIC_EVIDENCE_BOUND_CANDIDATE_VALIDATED');
  assert.equal(result.summary.runtimeAvailable,false);assert.equal(result.summary.deployAllowed,false);
  assert.equal(result.summary.releaseExecuted,false);assert.equal(result.summary.networkCalls+result.summary.writes,0);
  assert.equal(selected.evidenceHash,canonicalHash(input.evidence[0]));
  assert.throws(()=>result.loadPack(selected.packId,selected.version,selected.hash),code('EXACT_EVIDENCE_BOUND_PACK_REQUIRED'));
  assert.throws(()=>result.loadPack(extra.packId,extra.version,reviewHash(c.bundle,extra),canonicalHash(extraEvidence)),code('EXACT_EVIDENCE_BOUND_PACK_REQUIRED'));
  assert.throws(()=>result.loadPack(selected.packId,2,selected.hash,selected.evidenceHash),code('EXACT_EVIDENCE_BOUND_PACK_REQUIRED'));
  const copy=result.loadPack(selected.packId,selected.version,selected.hash,selected.evidenceHash);
  copy.title='changed';c.bundle.packs[0].title='changed';
  assert.equal(result.loadPack(selected.packId,selected.version,selected.hash,selected.evidenceHash).title,'Synthetic bridge fixture');
});
test('legacy-valid signature path cannot bypass independent evidence audit',()=>{
  const {input,p,e,signed}=fixture();input.candidate.events=signed(p,e,true);
  const external=pins(input);
  assert.equal(createOfflineStagingAdapter({releasePin:external.releasePin}).loadCandidate(input.candidate).listPacks().length,1);
  assert.throws(()=>load(input,external),code('EVIDENCE_WORKFLOW_REJECTED'));
});
test('evidence omitted, altered, incomplete, wrong version and mismatched signed review rejected',()=>{
  const {input}=fixture(),external=pins(input);
  assert.throws(()=>load({...input,evidence:[]},external),code('EVIDENCE_LIST_REQUIRED'));
  input.evidence[0].checks.answerFairness.recordHash=hash('changed');
  assert.throws(()=>load(input,external),code('EVIDENCE_DIGEST_MISMATCH'));
  assert.throws(()=>load(input),code('EVIDENCE_WORKFLOW_REJECTED')); // even when externally re-pinned
  for(const mutate of [
    f=>{f.input.evidence[0].checks.answerFairness.status='pending';},
    f=>{f.input.evidence[0].packVersion=2;},
    f=>{f.input.evidence[0].reviewerKeyId='bridge-fixture-publisher';},
    f=>{f.input.candidate.events[1].note='altered';},
    f=>{const r=f.input.candidate.events[0];f.input.candidate.events[1]=f.event(f.p,'publish',publishNote(f.e,r),f.times[1]);}
  ]){
    const f=fixture();mutate(f);
    assert.throws(()=>load(f.input));
  }
});
test('retired, superseded or draft-only version cannot fall back to previous version',()=>{
  let f=fixture();f.input.candidate.events.push(f.event(f.p,'retire','Synthetic retirement'));
  assert.throws(()=>load(f.input),code('PACK_NOT_CURRENTLY_APPROVED'));
  f=fixture();const v2=f.input.candidate.bundle.packs[1],e2=f.evidenceFor(v2);
  f.input.evidence.push(e2);f.input.candidate.events.push(...f.signed(v2,e2));
  assert.throws(()=>load(f.input),code('PACK_NOT_CURRENTLY_APPROVED'));
  f=fixture();f.input.candidate.events.pop();
  assert.throws(()=>load(f.input),code('PACK_NOT_CURRENTLY_APPROVED'));
});
test('CLI blocks activation even for valid evidence and redacts input on rejection',t=>{
  const {input}=fixture(),p=pins(input),d=mkdtempSync(join(tmpdir(),'nsc-evidence-bridge-'));
  t.after(()=>rmSync(d,{recursive:true,force:true}));
  const paths=['release','evidence','input'].map(name=>join(d,name+'.json'));
  [p.releasePin,p.evidencePin,input].forEach((v,i)=>writeFileSync(paths[i],JSON.stringify(v)));
  const run=(args)=>spawnSync(process.execPath,[fileURLToPath(new URL('./staging-evidence-bridge.mjs',import.meta.url)),...args],{encoding:'utf8',timeout:5000});
  assert.equal(run([]).status,2);
  const good=run(paths);assert.equal(good.status,2);assert.equal(JSON.parse(good.stdout).approvedPackCount,1);
  assert.doesNotMatch(good.stdout,/SYN-BRIDGE|bridge-fixture|Synthetic bridge fixture/);
  writeFileSync(paths[2],'{SECRET_VALUE:');
  const bad=run(paths);assert.equal(bad.status,1);assert.equal(bad.stdout,'');
  assert.equal(bad.stderr.trim(),'STAGING_EVIDENCE_BRIDGE_FAILED: INVALID_OR_UNVERIFIED_INPUT');
});
