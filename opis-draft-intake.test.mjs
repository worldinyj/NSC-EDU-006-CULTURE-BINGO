import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {prepareOpisCandidate} from './opis-draft-intake.mjs';
import {canonicalHash,reviewHash} from './content-review.mjs';

const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const options={sourceHosts:new Set(['reports.example.invalid'])};
function doc(n,pages){
  return {sourceId:'SYNTHETIC-DOC-00'+n,eventId:'SYNTHETIC-EVENT-00'+n,
    documentTitle:'가상 문서 '+n,documentType:'incident_report',
    url:'https://reports.example.invalid/public/doc-00'+n,pageRefs:pages,
    sha256:canonicalHash('synthetic fixture only '+n),retrievedAt:'2026-12-31T00:00:00.000Z',
    rightsStatus:'pending',reviewStatus:'pending'};
}
function ref(d,pageRef){
  const {eventId,documentTitle,documentType,url}=d;
  return {eventId,documentTitle,documentType,pageRef,url};
}
function fixture(){
  const bundle=structuredClone(base),candidate=structuredClone(bundle.packs[0]);
  candidate.packId='SYNTHETIC-OPIS-DRAFT';candidate.version=1;candidate.title='가상의 교육 토론 카드';
  candidate.sourceType='opis_derived';delete candidate.coverageNote;
  const a=doc(1,['p. 1','p. 2']),b=doc(2,['p. 3']);
  const scenarios=['팀원이 서로의 의견을 요청합니다.','동료가 질문할 기회를 마련합니다.','약속한 행동을 함께 확인합니다.','새로운 관점을 함께 논의합니다.','학습한 내용을 서로 설명합니다.'];
  const refs=[ref(a,'p. 1'),ref(a,'p. 2'),ref(b,'p. 3')];
  candidate.rounds=Array.from({length:5},(_,i)=>{
    const tiles=candidate.tiles.slice(i*2,i*2+2);
    return {id:'R0'+(i+1),scenario:scenarios[i],scenarioType:'fictional',acceptedTileIds:tiles.map(t=>t.id),
      explanation:'참여자의 행동 선택과 판단 근거를 전문가와 토론합니다.',sourceRefs:[...new Set(tiles.flatMap(t=>[...t.attributeRefs,...t.behaviorRefs]))],
      reviewStatus:'draft',opisSources:[refs[i%3]]};
  });
  return {bundle,candidate,manifest:{schemaVersion:1,classification:'unverified-public-source-metadata',documents:[a,b]}};
}
const prepare=(x,opts=options)=>prepareOpisCandidate(x,opts);
const rejected=e=>e.code==='OPIS_DRAFT_INTAKE_INVALID'&&!/SENTINEL|example.invalid|SYNTHETIC-EVENT|PRIVATE KEY/i.test(e.message);

test('strictly fictional synthetic five-round intake yields detached unsigned archive and only pending receipt metadata',()=>{
  const x=fixture(),original=JSON.stringify(x),result=prepare(x);
  assert.equal(result.mode,'development-opis-draft-intake');
  assert.equal(result.rightsStatus,'pending');assert.equal(result.reviewStatus,'pending');
  assert.equal(result.approvedForProduction,false);assert.equal(result.releaseExecuted,false);
  assert.equal(result.sourceProofVerification,'not-performed');assert.equal(result.networkCalls+result.writes,0);
  assert.deepEqual(result.sourceIds,['SYNTHETIC-DOC-001','SYNTHETIC-DOC-002']);
  assert.equal(result.manifestHash,canonicalHash(x.manifest));
  assert.deepEqual(result.candidate,{packId:x.candidate.packId,version:1,hash:reviewHash(result.archive.bundle,x.candidate)});
  assert.deepEqual(result.archive.bundle.packs.slice(0,base.packs.length),base.packs);
  assert.deepEqual(result.archive.bundle.packs.at(-1),x.candidate);
  for(const k of ['evidence','events','trust'])assert.deepEqual(result.archive[k],[]);
  assert.equal(JSON.stringify(x),original);
  result.archive.bundle.packs.at(-1).title='Changed external copy';
  assert.equal(JSON.stringify(x),original);
});
test('new next version only: stale, repeated current and skipped versions cannot overwrite existing draft',()=>{
  const x=fixture(),first=prepare(x);
  x.bundle=first.archive.bundle;
  assert.throws(()=>prepare(x),rejected);
  x.candidate.version=3;assert.throws(()=>prepare(x),rejected);
  x.candidate.version=2;x.candidate.title='다음 가상 토론 카드';
  const second=prepare(x);assert.equal(second.candidate.version,2);
  assert.deepEqual(second.archive.bundle.packs.slice(0,-1),first.archive.bundle.packs);
});
test('source receipt exact page/ref, no orphan docs/pages, duplicate conflicts, pending rights and explicit approved hosts',()=>{
  assert.throws(()=>prepare(fixture(),{}),rejected);
  for(const mutate of [
    x=>{x.candidate.rounds[0].opisSources[0].pageRef='1쪽';},
    x=>{x.candidate.rounds[0].opisSources[0].eventId='SYNTHETIC-OTHER';},
    x=>{x.candidate.rounds[0].opisSources[0].url='https://wrong.example.invalid/doc';},
    x=>{x.candidate.rounds[0].opisSources=[];},
    x=>{x.candidate.rounds[0].opisSources.push(x.candidate.rounds[0].opisSources[0]);},
    x=>{x.manifest.documents[0].pageRefs.push('p. 4');},
    x=>{x.manifest.documents.push(doc(3,['p. 4']));},
    x=>{x.manifest.documents[1].sha256=x.manifest.documents[0].sha256;},
    x=>{x.manifest.documents[0].reviewStatus='approved';},
    x=>{x.manifest.documents[0].rightsStatus='approved';},
  ]){
    const x=fixture();mutate(x);assert.throws(()=>prepare(x),rejected);
  }
});
test('private metadata, non-fictional, other source kinds, technical/operational/incident details and unsafe object shapes fail closed',()=>{
  for(const mutate of [
    x=>{x.candidate.rounds[0].scenario='fake@example.invalid';},
    x=>{x.candidate.rounds[0].explanation='010-1234-5678';},
    x=>{x.candidate.rounds[0].scenarioType='real';},
    x=>{x.candidate.sourceType='mixed';},
    x=>{x.candidate.rounds[0].scenario='SENTINEL 42 MPa';},
    x=>{x.candidate.rounds[0].scenario='보호계통 우회 SENTINEL';},
    x=>{x.candidate.rounds[0].scenario='고리 1호기 SENTINEL';},
    x=>{x.candidate.rounds[0].scenario='2026-01-02 SENTINEL';},
    x=>{x.candidate.review={status:'approved'};},
    x=>{x.candidate.rounds[0].opisSources[0].studentName='SENTINEL';},
    x=>{x.extra='SENTINEL';},
  ]){
    const x=fixture();mutate(x);assert.throws(()=>prepare(x),rejected);
  }
  const x=fixture();let read=false;
  Object.defineProperty(x,'candidate',{enumerable:true,get(){read=true;throw Error('SENTINEL');}});
  assert.throws(()=>prepare(x),rejected);assert.equal(read,false);
  const big=fixture();big.extra='x'.repeat(600000);
  assert.throws(()=>prepare(big),e=>e.code==='TOO_LARGE');
});
test('CLI defaults blocked and valid files never reveal paths, metadata, or archive; failure redacted',t=>{
  const x=fixture(),d=mkdtempSync(join(tmpdir(),'nsc-opis-draft-'));
  t.after(()=>rmSync(d,{recursive:true,force:true}));
  const paths=['bundle','candidate','manifest'].map(n=>join(d,n+'.json'));
  [x.bundle,x.candidate,x.manifest].forEach((v,i)=>writeFileSync(paths[i],JSON.stringify(v)));
  const run=args=>spawnSync(process.execPath,[fileURLToPath(new URL('./opis-draft-intake.mjs',import.meta.url)),...args],{encoding:'utf8',timeout:5000});
  const blocked=run([]);assert.equal(blocked.status,2);assert.equal(JSON.parse(blocked.stdout).status,'BLOCKED_NO_EXPLICIT_SOURCE_INPUT');
  const good=run([...paths,'reports.example.invalid']);assert.equal(good.status,2);
  const result=JSON.parse(good.stdout);assert.equal(result.sourceCount,2);assert.equal(result.approvedForProduction,false);
  assert.doesNotMatch(good.stdout,/SYNTHETIC-|example.invalid|archive|가상 문서/);
  writeFileSync(paths[2],'{SENTINEL');
  const bad=run([...paths,'reports.example.invalid']);assert.equal(bad.status,1);
  assert.equal(bad.stderr.trim(),'OPIS_DRAFT_INTAKE_FAILED: INVALID_OR_UNVERIFIED_INPUT');assert.equal(bad.stdout,'');
});
