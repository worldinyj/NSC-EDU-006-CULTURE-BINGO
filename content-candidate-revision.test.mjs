import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviseCandidateArchive} from './content-candidate-revision.mjs';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {reviewHash,stageDraft} from './content-review.mjs';
const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const make=()=>{
  const bundle=structuredClone(base),p=bundle.packs[0],r=p.rounds[0];
  return {archive:{bundle,evidence:[],events:[],trust:[]},packId:p.packId,expectedVersion:p.version,
    edits:{title:p.title+' (교육 예시)',roundId:r.id,scenario:r.scenario+' 안전 관점의 질문도 이어진다.',explanation:r.explanation+' 토론에서 근거를 확인해 보자.'}};
};
const bad=(x,status=400,opts)=>assert.throws(()=>reviseCandidateArchive(x,opts),e=>e.status===status&&e.code===({400:'CONTENT_REVISION_FAILED',409:'CONTENT_VERSION_CONFLICT',413:'TOO_LARGE'})[status]&&!/leak-me|fake@example|secret-key|010-1234-5678|PRIVATE KEY|unknown field/.test(e.message));

test('a revision appends exactly the next version and edits only allowed fields; original untouched',()=>{
  const x=make(),before=JSON.stringify(x);
  const result=reviseCandidateArchive(x);
  assert.equal(result.mode,'development-draft-export');
  assert.equal(result.approvedForProduction,false);
  assert.equal(result.releaseExecuted,false);
  assert.equal(result.version,2);
  assert.equal(result.packId,x.packId);
  assert.equal(result.archive.bundle.packs.length,6);
  assert.deepEqual(result.archive.bundle.packs.slice(0,5),base.packs);
  assert.deepEqual(result.archive.bundle.framework,base.framework);
  assert.deepEqual(result.archive.bundle.behaviors,base.behaviors);
  for(const k of ['evidence','events','trust'])assert.deepEqual(result.archive[k],[]);
  const expected=structuredClone(base.packs[0]);expected.version=2;
  expected.title=x.edits.title;expected.rounds[0].scenario=x.edits.scenario;expected.rounds[0].explanation=x.edits.explanation;
  assert.deepEqual(result.archive.bundle.packs[5],expected);
  assert.equal(result.hash,reviewHash(result.archive.bundle,expected));
  assert.equal(JSON.stringify(x),before);
  const audited=createContentWorkbench({bundle:base}).validateCandidate(result.archive);
  assert.equal(audited.counts.awaitingEvidence,6);
  assert.equal(audited.counts.currentReleaseRecords,0);
});

test('latest version only; chained edits leave prior versions intact; no-ops including whitespace rejected',()=>{
  const x=make(),first=reviseCandidateArchive(x);
  bad({...x,archive:first.archive},409);
  const subsequent={...x,archive:first.archive,expectedVersion:2,edits:{...x.edits,title:x.edits.title+' 2차'}};
  const second=reviseCandidateArchive(subsequent);
  assert.equal(second.version,3);
  assert.deepEqual(second.archive.bundle.packs.slice(0,6),first.archive.bundle.packs);
  bad({...x,packId:'NOT-THERE'},409);
  bad({...x,edits:{title:base.packs[0].title+' ',roundId:'R01',scenario:base.packs[0].rounds[0].scenario,explanation:base.packs[0].rounds[0].explanation}});
  bad({...x,edits:{...x.edits,roundId:'R99'}});
});
test('refuses signed or reviewed candidate and disallowed field edits',()=>{
  for(const k of ['evidence','events','trust']){const x=make();x.archive[k]=[{}];bad(x);}
  for(const key of ['acceptedTileIds','sourceRefs','status','review','sourceType']){const y=make();y.edits[key]=[];bad(y);}
  const x=make();x.archive.bundle.packs[0].status='reviewed';bad(x);
  const y=make();y.archive.bundle.packs[0].sourceType='mixed';y.archive.bundle.packs[0].rounds[0].opisSources=[{eventId:'SYNTHETIC-ONLY',documentTitle:'가상 출처',documentType:'incident_report',pageRef:'가상 1쪽',url:'https://reports.example.invalid/fictional'}];
  bad(y,400,{sourceHosts:new Set(['reports.example.invalid'])});
});
test('rejects sensitive string markers, raw operation details, invalid schema and excessively long edits',()=>{
  for(const text of ['fake@example.invalid','010-1234-5678','900101-1234567','-----BEGIN PRIVATE KEY-----\nsecret-key','api_key: leak-me','https://docs.example.invalid','sudo example','밸브를 수동으로 열어 주세요','5 MPa 설정값 변경']){
    const x=make();x.edits.explanation=text;bad(x);
  }
  const x=make();x.archive.bundle.packs[1].rounds[0].scenario='fake@example.invalid';bad(x);
  const y=make();y.edits.title='x'.repeat(101);bad(y);
  const z=make();z.edits.explanation='  ';bad(z);
  const malformed=make();malformed.archive.bundle.framework.source.name='leak-me';bad(malformed);
  const v=make();v.expectedVersion=1.5;bad(v);
});
test('direct calls are bounded and reject getters, unsafe keys, non-JSON data',()=>{
  bad(undefined);bad({});bad([]);
  const oversized=make();oversized.edits.explanation='x'.repeat(CONTENT_WORKBENCH_MAX_BYTES);bad(oversized,413);
  const bytes=make();bytes.extra=Array(300).fill('한'.repeat(1000));bad(bytes,413);
  const deep=make();deep.extra={};let c=deep.extra;for(let i=0;i<25;i++){c.next={};c=c.next;}bad(deep,413);
  const cycle=make();cycle.edits.extra=cycle;bad(cycle);
  const getter=make();let invoked=false;Object.defineProperty(getter.edits,'scenario',{enumerable:true,get(){invoked=true;return 'leak-me';}});bad(getter);assert.equal(invoked,false);
  const unsafe=make();Object.defineProperty(unsafe,'__proto__',{enumerable:true,value:{}});bad(unsafe);
});
