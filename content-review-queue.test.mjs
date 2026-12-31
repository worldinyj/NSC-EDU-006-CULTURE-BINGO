import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {canonicalHash,reviewHash,reviewRequest,signReviewRequest,stageDraft} from './content-review.mjs';
import {CRITERIA,reviewNote,publishNote} from './approval-workflow.mjs';
import {buildReviewQueue} from './content-review-queue.mjs';

const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const draft=()=>({bundle:structuredClone(base),evidence:[],events:[],trust:[]});
const T=['2026-12-31T00:00:00.000Z','2026-12-31T00:00:01.000Z','2026-12-31T00:00:02.000Z','2026-12-31T00:00:03.000Z'];
const hash=x=>canonicalHash('QUEUE-SYNTHETIC:'+x);
const always=['SOURCE_IDENTITY_UNVERIFIED','SIGNER_IDENTITY_UNVERIFIED','ACTUAL_RELEASE_NOT_AUTHORIZED'];
function fixture(){
  const input=draft(),p=structuredClone(input.bundle.packs[0]);
  p.packId='SYNTHETIC-QUEUE-001';p.title='SENTINEL-TITLE';p.rounds[0].scenario='SENTINEL-FICTIONAL-ROUND';
  input.bundle.packs=[p];
  const keys=['reviewer','publisher'].map(role=>({role,keyId:'synthetic-queue-'+role,...generateKeyPairSync('ed25519')}));
  input.trust=keys.map(({role,keyId,publicKey})=>({role,keyId,publicKeyPem:publicKey.export({type:'spki',format:'pem'})}));
  const evidenceFor=pack=>({schemaVersion:1,packId:pack.packId,packVersion:pack.version,contentHash:reviewHash(input.bundle,pack),
    completedAt:T[0],reviewerKeyId:keys[0].keyId,checks:Object.fromEntries(CRITERIA.map(c=>[c,{status:'pass',recordHash:hash(c)}])),
    sourceProofs:{officialEditionHash:hash('edition'),sourceComparisonHash:hash('comparison'),distributionAuthorizationHash:hash('distribution'),opisEvidenceHash:null}});
  const event=(pack,action,note,stamp,idx)=>signReviewRequest(reviewRequest(input.bundle,pack.packId,pack.version,action,keys[idx].keyId,note,stamp),keys[idx].privateKey);
  const evidence=evidenceFor(p);
  const signPair=(pack,e)=>{
    const review=event(pack,'review',reviewNote(e),T[1],0);
    return [review,event(pack,'publish',publishNote(e,review),T[2],1)];
  };
  return {input,p,evidence,evidenceFor,event,signPair};
}
const rejected=e=>e.code==='CONTENT_REVIEW_QUEUE_INVALID'&&!/SENTINEL|synthetic-queue|PRIVATE KEY/i.test(e.message);

test('five existing draft packs all await evidence; counts, sorting and no raw content',()=>{
  const x=draft(),before=JSON.stringify(x),r=buildReviewQueue(x);
  assert.deepEqual(r.counts,{packs:5,versions:5,latest:5,awaitingEvidence:5,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0});
  assert.equal(r.mode,'development-review-queue');assert.equal(r.approvedForProduction,false);assert.equal(r.releaseExecuted,false);
  assert.equal(r.sourceProofVerification,'not-performed');assert.equal(r.signerIdentityVerification,'not-performed');
  assert.deepEqual(r.records.map(x=>x.packId),[...r.records.map(x=>x.packId)].sort());
  for(const record of r.records){
    assert.equal(record.kind,'initial');assert.equal(record.priorHash,null);assert.equal(record.latest,true);
    assert.deepEqual(record.changedSections,[]);assert.deepEqual(record.tileChanges,{added:0,removed:0,changed:0});
    assert.deepEqual(record.roundChanges,{added:0,removed:0,changed:0});
    assert.deepEqual(record.blockers,['EVIDENCE_PENDING','REVIEW_SIGNATURE_PENDING','PUBLISH_SIGNATURE_PENDING',...always]);
    assert.deepEqual(Object.keys(record).sort(),['packId','version','hash','priorHash','kind','changedSections','tileChanges','roundChanges','workflowState','latest','blockers'].sort());
  }
  assert.equal(JSON.stringify(x),before);
});
test('synthetic evidence, review and publication stages retain non-authorization and do not expose note, keys or raw content',()=>{
  const {input,p,evidence,signPair}=fixture();
  const row=()=>buildReviewQueue(input).records[0];
  assert.equal(row().workflowState,'awaiting-evidence');
  input.evidence=[evidence];let r=row();
  assert.equal(r.workflowState,'evidence-awaiting-review');assert.deepEqual(r.blockers,['REVIEW_SIGNATURE_PENDING','PUBLISH_SIGNATURE_PENDING',...always]);
  const events=signPair(p,evidence);input.events=[events[0]];r=row();
  assert.equal(r.workflowState,'review-evidence-signature-valid');assert.deepEqual(r.blockers,['PUBLISH_SIGNATURE_PENDING',...always]);
  input.events=events;const result=buildReviewQueue(input);
  assert.equal(result.records[0].workflowState,'release-evidence-signatures-valid');
  assert.deepEqual(result.records[0].blockers,always);assert.equal(result.counts.currentReleaseRecords,1);
  assert.equal(result.approvedForProduction,false);assert.equal(result.releaseExecuted,false);
  assert.doesNotMatch(JSON.stringify(result),/SENTINEL|synthetic-queue-reviewer|synthetic-queue-publisher|evidence-sha256|publicKeyPem|signature"|evidenceHash/);
});
test('all immutable versions joined by exact hash; prior, delta, latest, superseded and retired workflow remain distinct',()=>{
  const {input,p,evidence,evidenceFor,event,signPair}=fixture();
  input.evidence=[evidence];input.events=signPair(p,evidence);
  const next=structuredClone(p);next.version=2;next.title='SENTINEL-REVISED-TITLE';
  next.rounds[0].explanation='SENTINEL-CHANGED-ROUND';
  input.bundle=stageDraft(input.bundle,next);
  let result=buildReviewQueue(input);
  assert.deepEqual(result.counts,{packs:1,versions:2,latest:1,awaitingEvidence:1,awaitingReview:0,reviewRecords:0,currentReleaseRecords:1});
  assert.equal(result.records[0].latest,false);assert.equal(result.records[0].workflowState,'release-evidence-signatures-valid');
  assert.ok(result.records[0].blockers.includes('SUPERSEDED_VERSION'));
  assert.equal(result.records[1].latest,true);assert.equal(result.records[1].priorHash,result.records[0].hash);
  assert.equal(result.records[1].hash,reviewHash(input.bundle,next));assert.equal(result.records[1].kind,'revision');
  assert.deepEqual(new Set(result.records[1].changedSections),new Set(['title','rounds']));
  assert.equal(result.records[1].roundChanges.changed,1);
  const e2=evidenceFor(next);input.evidence.push(e2);input.events.push(...signPair(next,e2));
  result=buildReviewQueue(input);assert.equal(result.records[0].workflowState,'superseded-release-record');
  assert.equal(result.records[1].workflowState,'release-evidence-signatures-valid');
  input.events.push(event(next,'retire','SENTINEL-RETIRE-NOTE',T[3],1));
  result=buildReviewQueue(input);assert.equal(result.records[1].workflowState,'retirement-record-valid');
  assert.ok(result.records[1].blockers.includes('RETIRED_VERSION'));assert.equal(result.counts.currentReleaseRecords,0);
  assert.doesNotMatch(JSON.stringify(result),/SENTINEL/);
});
test('wrong evidence, tampered signature, unbound signed note, missing versions, unsafe inputs fail closed',()=>{
  for(const mutate of [
    f=>{f.input.evidence=[f.evidence];f.input.events=f.signPair(f.p,f.evidence);f.input.events[1].note='SENTINEL';},
    f=>{f.input.evidence=[f.evidence];f.input.events=[f.event(f.p,'review','SENTINEL-LEGACY',T[1],0)];},
    f=>{f.input.evidence=[{...f.evidence,contentHash:hash('wrong')}];},
    f=>{f.input.trust[0].publicKeyPem='-----BEGIN PRIVATE KEY----- SENTINEL';},
    f=>{f.input.bundle.packs[0].version=2;},
    f=>{f.input.extra='SENTINEL';},
  ]){
    const f=fixture();mutate(f);assert.throws(()=>buildReviewQueue(f.input),rejected);
  }
  const x=draft();let accessed=false;
  Object.defineProperty(x,'bundle',{enumerable:true,get(){accessed=true;throw Error('SENTINEL');}});
  assert.throws(()=>buildReviewQueue(x),rejected);assert.equal(accessed,false);
  const big=draft();big.extra='x'.repeat(600000);assert.throws(()=>buildReviewQueue(big),e=>e.code==='TOO_LARGE');
});
test('CLI default and explicit input summary only; malformed input redacts path/content',t=>{
  const d=mkdtempSync(join(tmpdir(),'nsc-review-queue-'));t.after(()=>rmSync(d,{recursive:true,force:true}));
  const file=join(d,'SENTINEL-PATH.json');
  const run=args=>spawnSync(process.execPath,[fileURLToPath(new URL('./content-review-queue.mjs',import.meta.url)),...args],{encoding:'utf8',timeout:5000});
  const first=run([]);assert.equal(first.status,0);const summary=JSON.parse(first.stdout);assert.equal(summary.counts.versions,5);assert.equal(summary.records,undefined);
  const f=fixture();f.input.evidence=[f.evidence];f.input.events=f.signPair(f.p,f.evidence);
  writeFileSync(file,JSON.stringify(f.input));const second=run([file]);assert.equal(second.status,0);
  assert.equal(JSON.parse(second.stdout).counts.currentReleaseRecords,1);assert.doesNotMatch(second.stdout,/SENTINEL|SYNTHETIC|synthetic-queue|archive|records"/);
  writeFileSync(file,'{SENTINEL');const bad=run([file]);assert.equal(bad.status,1);
  assert.equal(bad.stderr.trim(),'CONTENT_REVIEW_QUEUE_FAILED: INVALID_OR_UNVERIFIED_INPUT');assert.equal(bad.stdout,'');
});
