import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {canonicalHash,reviewHash,reviewRequest,signReviewRequest} from './content-review.mjs';
import {CRITERIA,reviewNote,publishNote} from './approval-workflow.mjs';

const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const input=(bundle=structuredClone(base))=>({bundle,evidence:[],events:[],trust:[]});
const stamp=['2040-01-01T00:00:00.000Z','2040-01-01T00:00:01.000Z','2040-01-01T00:00:02.000Z'];
function synthetic(){
  const b=structuredClone(base);b.packs=[b.packs[0]];
  const p=b.packs[0];p.packId='SYNTHETIC-WORKBENCH-TEST';p.title='합성 워크벤치 검사 (실제 승인 아님)';
  const rev=generateKeyPairSync('ed25519'),pub=generateKeyPairSync('ed25519');
  const trust=[['synthetic-reviewer','reviewer',rev],['synthetic-publisher','publisher',pub]].map(([keyId,role,k])=>({keyId,role,publicKeyPem:k.publicKey.export({type:'spki',format:'pem'})}));
  const hash=x=>canonicalHash('synthetic-only:'+x);
  const evidence={schemaVersion:1,packId:p.packId,packVersion:p.version,contentHash:reviewHash(b,p),completedAt:stamp[0],reviewerKeyId:'synthetic-reviewer',
    checks:Object.fromEntries(CRITERIA.map(c=>[c,{status:'pass',recordHash:hash(c)}])),
    sourceProofs:{officialEditionHash:hash('edition'),sourceComparisonHash:hash('comparison'),distributionAuthorizationHash:hash('authorization'),opisEvidenceHash:null}};
  const r=signReviewRequest(reviewRequest(b,p.packId,p.version,'review','synthetic-reviewer',reviewNote(evidence),stamp[1]),rev.privateKey);
  const e=signReviewRequest(reviewRequest(b,p.packId,p.version,'publish','synthetic-publisher',publishNote(evidence,r),stamp[2]),pub.privateKey);
  return {bundle:b,evidence:[evidence],events:[r,e],trust};
}
const publicShape=result=>{
  assert.equal(result.mode,'development-read-only');
  assert.equal(result.approvedForProduction,false);
  assert.equal(result.releaseExecuted,false);
  assert.equal(result.sourceProofVerification,'not-performed');
  assert.equal(result.signerIdentityVerification,'not-performed');
  assert.ok(result.records.every(r=>Object.keys(r).sort().join(',')==='evidenceHash,hash,packId,version,workflowState'));
  assert.deepEqual(Object.keys(result.counts).sort(),['awaitingEvidence','awaitingReview','currentReleaseRecords','packs','reviewRecords']);
};
const bad=(w,v,status=400)=>assert.throws(()=>w.validateCandidate(v),e=>e.status===status&&e.code===(status===413?'TOO_LARGE':'CONTENT_VALIDATION_FAILED')&&!/leak-me|secret-key|synthetic-reviewer|PRIVATE KEY|unknown field|invalid event/i.test(e.message));

test('actual catalog is a private immutable snapshot; candidate validates without changing it',()=>{
  const original=structuredClone(base),before=JSON.stringify(original);
  const w=createContentWorkbench({bundle:original});
  const catalog=w.catalog();publicShape(catalog);
  assert.equal(catalog.trustBasis,'none');assert.equal(catalog.counts.packs,5);assert.equal(catalog.counts.awaitingEvidence,5);
  for(const p of base.packs)assert.equal(catalog.records.find(r=>r.packId===p.packId).hash,reviewHash(base,p));
  const candidate=input(original);
  const view=w.validateCandidate(candidate);publicShape(view);
  assert.equal(view.trustBasis,'caller-supplied-preview');
  assert.deepEqual(view.records,catalog.records);
  assert.equal(JSON.stringify(original),before);
  const modified=input();modified.bundle.packs[0].rounds[0].explanation+=' 초안 후보.';
  assert.notEqual(w.validateCandidate(modified).records[0].hash,catalog.records[0].hash);
  original.packs.length=0;
  catalog.records.length=0;view.counts.packs=0;
  assert.equal(w.catalog().records.length,5);assert.equal(w.catalog().counts.packs,5);
});

test('supplied synthetic signatures yield preview records, never approval or active catalog changes',()=>{
  const w=createContentWorkbench({bundle:base}),data=synthetic(),before=JSON.stringify(data);
  const result=w.validateCandidate(data);publicShape(result);
  assert.equal(result.trustBasis,'caller-supplied-preview');
  assert.equal(result.records[0].workflowState,'release-evidence-signatures-valid');
  assert.equal(result.counts.currentReleaseRecords,1);
  const text=JSON.stringify(result);
  assert.doesNotMatch(text,/synthetic-reviewer|synthetic-publisher|publicKeyPem|BEGIN PUBLIC KEY|signature"|가상|합성/);
  assert.equal(JSON.stringify(data),before);
  assert.equal(w.catalog().counts.currentReleaseRecords,0);
  const untrusted=structuredClone(data);untrusted.trust=[];
  bad(w,untrusted);
  const tampered=structuredClone(data);tampered.events[0].note='leak-me';
  bad(w,tampered);
});

test('malformed input, unknown fields (including source metadata), forbidden keys and private PEM fail closed',()=>{
  const w=createContentWorkbench({bundle:base});
  for(const x of [undefined,null,[],1,{}, {bundle:base,evidence:[],events:[]}, {...input(),extra:'leak-me'}, {...input(),events:{}}, {...input(),trust:null}])bad(w,x);
  const x=input();x.bundle.framework.source.reviewerEmail='leak-me@example.invalid';bad(w,x);
  const y=input();y.bundle.packs[0].learner='leak-me';bad(w,y);
  const z=synthetic();z.trust[0].publicKeyPem=generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'});bad(w,z);
  const p=input();p.bundle.packs[0].rounds[0].explanation='-----BEGIN PRIVATE KEY-----\nsecret-key\n-----END PRIVATE KEY-----';bad(w,p);
  const polluted=JSON.parse('{"bundle":{},"evidence":[],"events":[],"trust":[],"__proto__":{}}');bad(w,polluted);
  const a=input();let invoked=false;Object.defineProperty(a,'events',{enumerable:true,get(){invoked=true;return [];}});
  bad(w,a);assert.equal(invoked,false);
});

test('bounded objects reject excessive size, depth, array lengths, and cyclic / non-JSON values',()=>{
  const w=createContentWorkbench({bundle:base});
  const large=input();large.bundle.framework.source.note='x'.repeat(CONTENT_WORKBENCH_MAX_BYTES);bad(w,large,413);
  const nested=input();nested.extra={};let last=nested.extra;for(let i=0;i<20;i++){last.next={};last=last.next;}bad(w,nested,413);
  const array=input();array.events=Array(5001).fill(null);bad(w,array,413);
  const bytes=input();bytes.extra=Array.from({length:200},()=> '한'.repeat(1000));bad(w,bytes,413);
  const cycle=input();cycle.evidence.push(cycle);bad(w,cycle);
  const sparse=input();sparse.events=Array(3);bad(w,sparse);
  const nonJSON=input();nonJSON.evidence=[new Date()];bad(w,nonJSON);
});

test('OPIS source host authorization is server configured and never taken from candidate',()=>{
  const c=input();const p=c.bundle.packs[0];p.sourceType='mixed';
  p.rounds[0].opisSources=[{eventId:'SYNTHETIC-ONLY',documentTitle:'가상 출처',documentType:'incident_report',pageRef:'가상 1쪽',url:'https://reports.example.invalid/example'}];
  bad(createContentWorkbench({bundle:base}),c);
  const hosts=new Set(['reports.example.invalid']);
  const w=createContentWorkbench({bundle:base,sourceHosts:hosts});
  hosts.clear();
  const ok=w.validateCandidate(c);publicShape(ok);
  assert.equal(ok.counts.packs,5);
  assert.equal(ok.sourceProofVerification,'not-performed');
  c.bundle.packs[0].rounds[0].opisSources[0].url='https://reports.example.invalid/example?token=leak-me';
  bad(w,c);
});
