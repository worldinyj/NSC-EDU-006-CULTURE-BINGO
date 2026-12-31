import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {auditApprovalWorkflow,CRITERIA,validateEvidence,reviewNote,publishNote} from './approval-workflow.mjs';
import {canonicalHash,reviewHash,reviewRequest,signReviewRequest,stageDraft} from './content-review.mjs';

const real=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const root=fileURLToPath(new URL('./',import.meta.url));
const T=['2040-01-01T00:00:00.000Z','2040-01-01T00:00:01.000Z','2040-01-01T00:00:02.000Z','2040-01-01T00:00:03.000Z'];
const hash=x=>canonicalHash('SYNTHETIC-ONLY:'+x);
function fixture(){
  const bundle=structuredClone(real);
  const p=structuredClone(bundle.packs[0]);
  // Sign only a clearly distinct synthetic pack ID/title, never actual draft versions.
  p.packId='SYNTHETIC-WORKFLOW-TEST';p.title='합성 테스트 데이터 (승인·배포 금지)';
  bundle.packs=[p];
  const reviewer=generateKeyPairSync('ed25519'),publisher=generateKeyPairSync('ed25519');
  const trust=[['fixture-reviewer','reviewer',reviewer],['fixture-publisher','publisher',publisher]].map(([keyId,role,pair])=>({keyId,role,publicKeyPem:pair.publicKey.export({type:'spki',format:'pem'})}));
  const e={schemaVersion:1,packId:p.packId,packVersion:p.version,contentHash:reviewHash(bundle,p),completedAt:T[0],reviewerKeyId:'fixture-reviewer',
    checks:Object.fromEntries(CRITERIA.map(c=>[c,{status:'pass',recordHash:hash(c)}])),
    sourceProofs:{officialEditionHash:hash('edition'),sourceComparisonHash:hash('comparison'),distributionAuthorizationHash:hash('distribution'),opisEvidenceHash:null}};
  const review=(evidence=e,stamp=T[1],note=reviewNote(evidence))=>signReviewRequest(reviewRequest(bundle,p.packId,p.version,'review','fixture-reviewer',note,stamp),reviewer.privateKey);
  const publish=(r,evidence=e,stamp=T[2],note=publishNote(evidence,r))=>signReviewRequest(reviewRequest(bundle,p.packId,p.version,'publish','fixture-publisher',note,stamp),publisher.privateKey);
  const retire=()=>signReviewRequest(reviewRequest(bundle,p.packId,p.version,'retire','fixture-publisher','synthetic retirement',T[3]),publisher.privateKey);
  return {bundle,p,e,trust,review,publish,retire};
}

test('actual five draft packs remain unsigned; no evidence or releases',()=>{
  const before=JSON.stringify(real);
  const result=auditApprovalWorkflow(real);
  assert.equal(result.counts.packs,5);
  assert.equal(result.counts.awaitingEvidence,5);
  assert.equal(result.counts.currentReleaseRecords,0);
  assert.ok(result.records.every(r=>r.evidenceHash===null));
  assert.equal(result.approvedForProduction,false);
  assert.equal(result.releaseExecuted,false);
  assert.equal(JSON.stringify(real),before);
});

test('synthetic evidence, review and publish follow explicit linked states; never deploy',()=>{
  const {bundle,e,trust,review,publish,retire}=fixture();
  const r=review(),p=publish(r);
  assert.equal(auditApprovalWorkflow(bundle,[e],[],trust).records[0].workflowState,'evidence-awaiting-review');
  assert.equal(auditApprovalWorkflow(bundle,[e],[r],trust).records[0].workflowState,'review-evidence-signature-valid');
  const ready=auditApprovalWorkflow(bundle,[e],[r,p],trust);
  assert.equal(ready.records[0].workflowState,'release-evidence-signatures-valid');
  assert.equal(ready.records[0].evidenceHash,canonicalHash(e));
  assert.equal(ready.counts.currentReleaseRecords,1);
  assert.equal(ready.sourceProofVerification,'not-performed');
  assert.equal(ready.signerIdentityVerification,'not-performed');
  assert.equal(ready.releaseExecuted,false);
  assert.equal(ready.approvedForProduction,false);
  assert.doesNotMatch(JSON.stringify(ready),/publicKeyPem|PRIVATE KEY|fixture-reviewer|fixture-publisher|signature"/);
  const retired=auditApprovalWorkflow(bundle,[e],[r,p,retire()],trust);
  assert.equal(retired.records[0].workflowState,'retirement-record-valid');
  assert.equal(retired.counts.currentReleaseRecords,0);
});

test('pending, missing, or inapplicable evidence and added personal metadata fail closed',()=>{
  const {bundle,e,trust}=fixture();
  for(const mutate of [
    x=>x.checks.answerFairness.status='pending',
    x=>delete x.checks.comprehensibility,
    x=>x.checks.nontechnicalSafety.recordHash='0'.repeat(64),
    x=>x.sourceProofs.officialEditionHash=null,
    x=>x.sourceProofs.distributionAuthorizationHash=null,
    x=>x.sourceProofs.opisEvidenceHash=hash('fake OPIS reference'),
    x=>x.reviewerName='not permitted',
    x=>x.checks.evidenceAccuracy.note='PII not allowed',
    x=>x.reviewerKeyId='unknown-reviewer',
    x=>x.contentHash=hash('different version')
  ]) {
    const bad=structuredClone(e);mutate(bad);
    assert.throws(()=>auditApprovalWorkflow(bundle,[bad],[],trust));
  }
  assert.throws(()=>auditApprovalWorkflow(bundle,[e,e],[],trust),/duplicate evidence/);
});

test('signed legacy arbitrary note cannot bypass the evidence gate',()=>{
  const {bundle,e,trust,review,publish}=fixture();
  assert.throws(()=>auditApprovalWorkflow(bundle,[],[review()],trust),/bind completed evidence/);
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[review(e,T[1],'approved')],trust),/bind completed evidence/);
  const r=review();
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[r,publish(r,e,T[2],'ok')],trust),/exact evidence/);
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[publish(r)],trust));
});

test('evidence tampering, time ordering, reviewer identity mismatch, and wrong signed review refuse',()=>{
  const {bundle,e,trust,review,publish}=fixture();
  const r=review();
  const changed=structuredClone(e);changed.checks.answerFairness.recordHash=hash('changed');
  assert.throws(()=>auditApprovalWorkflow(bundle,[changed],[r],trust),/bind completed evidence/);
  const late=structuredClone(e);late.completedAt=T[2];
  assert.throws(()=>auditApprovalWorkflow(bundle,[late],[review(late,T[1])],trust),/bind completed evidence/);
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[r,publish(r,e,T[1])],trust),/prior signed review/);
  const second=review(e,T[2]);
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[r,publish(second,e,T[3])],trust),/exact evidence/);
  const swapped=structuredClone(trust);swapped[0].role='publisher';
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[r],swapped));
  const forged=structuredClone(r);forged.signature='A'.repeat(86);
  assert.throws(()=>auditApprovalWorkflow(bundle,[e],[forged],trust));
});

test('changed content or next version needs a fresh evidence record; previous version not inherited',()=>{
  const {bundle,p,e,trust}=fixture();
  const modified=structuredClone(bundle);
  modified.packs[0].rounds[0].explanation+=' 합성 변경.';
  assert.throws(()=>validateEvidence(modified,e),/version\/hash/);
  const next=structuredClone(p);next.version=2;
  const staged=stageDraft(bundle,next);
  const state=auditApprovalWorkflow(staged,[e],[],trust);
  assert.equal(state.records[1].workflowState,'awaiting-evidence');
  const fakeV2={...e,packVersion:2};
  assert.throws(()=>validateEvidence(staged,fakeV2),/version\/hash/);
});

test('cli audit and verify read local JSON only and omit key material; invalid input is rejected',()=>{
  const dir=mkdtempSync(join(tmpdir(),'nsc-approval-test-'));
  try{
    const {bundle,e,trust,review,publish}=fixture(),r=review();
    const inputs=[bundle,[e],[r,publish(r)],trust].map((x,i)=>{
      const path=join(dir,i+'.json');writeFileSync(path,JSON.stringify(x));return path;
    });
    const audit=spawnSync(process.execPath,['approval-workflow.mjs','audit'],{cwd:root,encoding:'utf8'});
    assert.equal(audit.status,0,audit.stderr);assert.equal(JSON.parse(audit.stdout).counts.awaitingEvidence,5);
    const verify=spawnSync(process.execPath,['approval-workflow.mjs','verify',...inputs],{cwd:root,encoding:'utf8'});
    assert.equal(verify.status,0,verify.stderr);assert.equal(JSON.parse(verify.stdout).counts.currentReleaseRecords,1);
    assert.doesNotMatch(verify.stdout,/publicKeyPem|BEGIN PUBLIC KEY|fixture-reviewer/);
    const bad=spawnSync(process.execPath,['approval-workflow.mjs','verify',...inputs.slice(0,3)],{cwd:root,encoding:'utf8'});
    assert.equal(bad.status,1);assert.equal(bad.stdout,'');
  }finally{rmSync(dir,{recursive:true,force:true});}
});
