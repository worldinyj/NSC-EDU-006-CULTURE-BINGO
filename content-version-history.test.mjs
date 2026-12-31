import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildVersionHistory} from './content-version-history.mjs';
import {stageDraft,reviewHash} from './content-review.mjs';
import {CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const seed=base.packs[0];
const next=(p=seed)=>({...structuredClone(p),version:p.version+1});
const zero={added:0,removed:0,changed:0};
const reject=(x,status=400,opts)=>assert.throws(()=>buildVersionHistory(x,opts),e=>e.status===status&&e.code===(status===413?'TOO_LARGE':'CONTENT_HISTORY_INVALID')&&!/leak-me|secret-key|example\.invalid/.test(e.message));

test('actual 5 draft packs have initial entries only, exact hash, no raw content and original unmodified',()=>{
  const b=structuredClone(base),before=JSON.stringify(b),history=buildVersionHistory(b);
  assert.equal(history.length,5);
  assert.deepEqual(history.map(r=>r.packId),base.packs.map(p=>p.packId).sort());
  for(const row of history){
    assert.deepEqual(row,{packId:row.packId,version:1,hash:reviewHash(base,base.packs.find(p=>p.packId===row.packId)),priorHash:null,kind:'initial',changedSections:[],tileChanges:zero,roundChanges:zero});
  }
  assert.equal(JSON.stringify(b),before);
  const data=JSON.stringify(history);
  for(const p of base.packs){
    assert.ok(!data.includes(p.title));
    for(const t of p.tiles)assert.ok(!data.includes(t.label));
    for(const r of p.rounds)assert.ok(!data.includes(r.scenario));
  }
  assert.deepEqual(history,buildVersionHistory({...b,packs:[...b.packs].reverse()}));
});

test('successive revisions compare immediately preceding immutable versions, sorted and deterministic',()=>{
  const p2=next();p2.title='합성 제목 수정';p2.rounds[0].scenario+=' 합성 상황 추가.';p2.rounds[0].explanation+=' 합성 설명.';
  const b2=stageDraft(base,p2);
  const p3=next(p2);p3.coverageNote='합성 검토 범위 변경';
  const b3=stageDraft(b2,p3);
  const p4=next(p3); // version-only change intentionally allowed by catalog.
  const b4=stageDraft(b3,p4);
  const h=buildVersionHistory(b4),ours=h.filter(r=>r.packId===seed.packId);
  assert.deepEqual(ours.map(r=>r.version),[4,3,2,1]);
  assert.deepEqual(ours[0],{packId:seed.packId,version:4,hash:reviewHash(b4,p4),priorHash:reviewHash(b4,p3),kind:'revision',changedSections:[],tileChanges:zero,roundChanges:zero});
  assert.deepEqual(ours[1].changedSections,['coverageNote']);
  assert.deepEqual(ours[2].changedSections,['title','rounds']);
  assert.deepEqual(ours[2].tileChanges,zero);
  assert.deepEqual(ours[2].roundChanges,{added:0,removed:0,changed:1});
  assert.equal(ours[2].priorHash,ours[3].hash);
  assert.equal(ours[1].priorHash,ours[2].hash);
  assert.notEqual(ours[0].hash,ours[0].priorHash);
  assert.doesNotMatch(JSON.stringify(h),/합성 제목|합성 상황|합성 설명|합성 검토/);
});

test('guideline provenance edits and OPIS source changes are separately classified',()=>{
  const p2=next();p2.tiles[0].sourceRef='합성 출처 위치';p2.rounds[0].sourceRefs.reverse();
  const b2=stageDraft(base,p2);
  const h2=buildVersionHistory(b2)[0];
  assert.deepEqual(h2.changedSections,['sourceRefs']);
  assert.deepEqual(h2.tileChanges,{added:0,removed:0,changed:1});
  assert.deepEqual(h2.roundChanges,{added:0,removed:0,changed:1});
  const p3=next(p2);p3.sourceType='mixed';p3.rounds[0].opisSources=[{eventId:'SYNTHETIC-ONLY',documentTitle:'가상 출처',documentType:'incident_report',pageRef:'p. 1',url:'https://reports.example.invalid/public/doc'}];
  const opts={sourceHosts:new Set(['reports.example.invalid'])};
  const b3=stageDraft(b2,p3,opts);
  reject(b3);
  const h3=buildVersionHistory(b3,opts)[0];
  assert.deepEqual(h3.changedSections,['sourceType','opisRefs']);
  assert.deepEqual(h3.tileChanges,zero);
  assert.deepEqual(h3.roundChanges,{added:0,removed:0,changed:1});
  assert.doesNotMatch(JSON.stringify(h3),/SYNTHETIC|가상 출처|example\.invalid|pageRef|sourceRef"/);
});

test('ID-based row changes distinguish added, removed, changed and reorder-only',()=>{
  const p2=next();p2.tiles[0].id='B10';
  p2.tiles[1].label+=' 새 문구';
  for(const r of p2.rounds)r.acceptedTileIds=r.acceptedTileIds.map(id=>id==='B01'?'B10':id);
  p2.rounds[0].id='R10';
  const b2=stageDraft(base,p2);
  const delta=buildVersionHistory(b2)[0];
  assert.deepEqual(delta.changedSections,['tiles','rounds','sourceRefs']);
  assert.deepEqual(delta.tileChanges,{added:1,removed:1,changed:1});
  const expectedChanged=p2.rounds.filter(r=>seed.rounds.find(old=>old.id===r.id)?.acceptedTileIds.includes('B01')).length;
  assert.deepEqual(delta.roundChanges,{added:1,removed:1,changed:expectedChanged});
  const p3=next(p2);p3.tiles.reverse();p3.rounds.reverse();
  const b3=stageDraft(b2,p3),reordered=buildVersionHistory(b3)[0];
  assert.deepEqual(reordered.changedSections,['tiles','rounds']);
  assert.deepEqual(reordered.tileChanges,zero);assert.deepEqual(reordered.roundChanges,zero);
});

test('malformed, rogue, noncontiguous, duplicate versions and metadata rejected safely',()=>{
  const variants=[
    b=>b.packs[0].version=2,b=>b.packs[0].status='published',
    b=>b.packs.push(structuredClone(b.packs[0])),
    b=>b.packs[0].rounds[0].acceptedTileIds=['B99'],
    b=>b.packs[0].frameworkVersion='rogue',
    b=>b.packs[0].extra='leak-me',
    b=>b.framework.source.reviewerEmail='leak-me@example.invalid',
    b=>b.packs[0].rounds[0].scenario='-----BEGIN PRIVATE KEY-----\nsecret-key',
  ];
  reject(null);reject({});
  for(const mutate of variants){const b=structuredClone(base);mutate(b);reject(b);}
});

test('bounded direct inputs reject getters, cycles, sparse arrays, unsafe fields and oversized content',()=>{
  const excessive=structuredClone(base);excessive.extra='x'.repeat(CONTENT_WORKBENCH_MAX_BYTES);reject(excessive,413);
  const size=structuredClone(base);size.extra=Array(300).fill('한'.repeat(1000));reject(size,413);
  const sparse=structuredClone(base);delete sparse.packs[1];reject(sparse);
  const c=structuredClone(base);c.extra=c;reject(c);
  const unsafe=structuredClone(base);Object.defineProperty(unsafe,'__proto__',{value:{},enumerable:true});reject(unsafe);
  const getter=structuredClone(base);let invoked=false;Object.defineProperty(getter,'packs',{enumerable:true,get(){invoked=true;return base.packs;}});
  reject(getter);assert.equal(invoked,false);
});
