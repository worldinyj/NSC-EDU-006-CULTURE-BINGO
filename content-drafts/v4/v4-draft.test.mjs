/** v4 가상 초안 후보 아카이브 검사 (개발용). 저장소의 기존 검증기를 그대로 쓴다.
 * 아카이브는 활성 콘텐츠(content-bundle.json)와 분리되어 있으며 승인·게시되지 않는다.
 */
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContentWorkbench} from '../../content-workbench.mjs';
import {buildReviewQueue} from '../../content-review-queue.mjs';
import {validateCatalog,reviewCatalog,publishedCatalog} from '../../content-review.mjs';
import {reviseCandidateArchive} from '../../content-candidate-revision.mjs';
import {validatePack} from '../../game.mjs';
import {buildArchive,serialize,ARCHIVE_PATH,BUNDLE_PATH} from './build-v4.mjs';
import {NEW_PACKS} from './source.mjs';

const text=readFileSync(ARCHIVE_PATH,'utf8');
const archive=JSON.parse(text);
const base=JSON.parse(readFileSync(BUNDLE_PATH,'utf8'));
const packs=archive.bundle.packs;
const newPacks=packs.slice(base.packs.length);
const principleIds=base.framework.principles.map(p=>p.id);
const attributeIds=base.framework.principles.flatMap(p=>p.attributes.map(a=>a.id));

// 실제 설비 조작·수치 기준·실제 장소 이름처럼 보이는 표현은 가상 초안에 없어야 한다.
const BANNED=[
  /원자로/,/설정값/,/안전\s*계통/,/우회/,/취약점/,/인터록/,/제어봉/,/밸브/,/펌프/,/차단기/,/안전주입/,/보호계통/,
  /\d+\s*호기/,/발전소/,/원전/,/고리\s*\d|신고리/,/한빛/,/한울|신한울/,/월성/,/새울/,/후쿠시마/,/체르노빌/,/스리마일|\bTMI\b/i,
  /\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy|%)/i,
  /https?:\/\//i,/@/,/\d{3,}/,
];
const packTexts=p=>[p.title,p.coverageNote??'',...p.tiles.flatMap(t=>[t.label,t.sourceRef]),...p.rounds.flatMap(r=>[r.scenario,r.explanation])];

test('v4 archive is exactly what build-v4.mjs generates (deterministic, one editable source)',()=>{
  assert.equal(serialize(buildArchive()),text);
  assert.equal(serialize(buildArchive()),serialize(buildArchive()));
});

test('v4 archive passes the repo validators: catalog, workbench, review queue, revision tool',()=>{
  assert.doesNotThrow(()=>validateCatalog(archive.bundle));
  for(const p of packs)assert.doesNotThrow(()=>validatePack(p,archive.bundle.framework,archive.bundle.behaviors),p.packId);
  const wb=createContentWorkbench({bundle:base}).validateCandidate(archive);
  assert.equal(wb.approvedForProduction,false);assert.equal(wb.releaseExecuted,false);
  assert.deepEqual(wb.counts,{packs:packs.length,awaitingEvidence:packs.length,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0});
  const q=buildReviewQueue(archive);
  assert.equal(q.approvedForProduction,false);assert.equal(q.releaseExecuted,false);
  assert.equal(q.counts.packs,packs.length);assert.equal(q.counts.currentReleaseRecords,0);
  assert.ok(q.records.every(r=>r.workflowState==='awaiting-evidence'&&r.blockers.includes('ACTUAL_RELEASE_NOT_AUTHORIZED')));
  // The offline revision tool accepts the archive as a fictional unsigned candidate
  // (in memory only; nothing is written).
  const target=newPacks[0];
  const out=reviseCandidateArchive({archive:structuredClone(archive),packId:target.packId,expectedVersion:1,
    edits:{title:target.title,roundId:'R01',scenario:target.rounds[0].scenario,explanation:target.rounds[0].explanation+' 함께 이야기해 본다.'}});
  assert.equal(out.version,2);assert.equal(out.approvedForProduction,false);assert.equal(out.releaseExecuted,false);
});

test('v4 adds at least 5 new fictional draft packs of 9 tiles and 8 rounds',()=>{
  assert.equal(newPacks.length,NEW_PACKS.length);
  assert.ok(newPacks.length>=5);
  for(const p of newPacks){
    assert.equal(p.tiles.length,9,p.packId);assert.equal(p.rounds.length,8,p.packId);
    assert.equal(p.sourceType,'user_guidelines_fictional_example');
    assert.ok(p.tiles.every(t=>t.contentType==='educational_paraphrase'&&t.behaviorRefs.length===0&&t.sourceRef==='사용자 제공 10원칙·40속성: '+t.attributeRefs.join(', ')));
    assert.ok(p.rounds.every(r=>r.scenarioType==='fictional'&&!Object.hasOwn(r,'opisSources')));
    assert.ok(p.rounds.every(r=>r.acceptedTileIds.length>=1&&r.acceptedTileIds.length<=3),p.packId+' 1–3 accepted tiles');
    assert.ok(/^v4 가상 초안/.test(p.coverageNote));
  }
});

test('ids unique, accepted tiles exist, every tile accepted at least once',()=>{
  const packIds=packs.map(p=>p.packId);
  assert.equal(new Set(packIds).size,packIds.length);
  for(const p of packs){
    const tileIds=p.tiles.map(t=>t.id),roundIds=p.rounds.map(r=>r.id);
    assert.equal(new Set(tileIds).size,9,p.packId);assert.equal(new Set(roundIds).size,roundIds.length,p.packId);
    assert.equal(new Set(p.tiles.map(t=>t.label)).size,9,p.packId+' labels');
    const accepted=new Set();
    for(const r of p.rounds)for(const id of r.acceptedTileIds){assert.ok(tileIds.includes(id),p.packId+' '+r.id+' '+id);accepted.add(id);}
    assert.deepEqual([...accepted].sort(),[...tileIds].sort(),p.packId+' every tile accepted');
  }
});

test('principle/attribute ids come from the framework index; new packs cover all 10 principles',()=>{
  const usedP=new Set(),usedA=new Set();
  for(const p of newPacks)for(const t of p.tiles){
    for(const x of t.principleRefs){assert.ok(principleIds.includes(x),x);usedP.add(x);}
    for(const x of t.attributeRefs){assert.ok(attributeIds.includes(x),x);assert.ok(t.principleRefs.includes(x.slice(0,2)));usedA.add(x);}
  }
  assert.deepEqual([...usedP].sort(),[...principleIds].sort());
  assert.ok(usedA.size>=30,'attribute coverage '+usedA.size);
  for(const p of newPacks)for(const r of p.rounds)for(const x of r.sourceRefs)assert.ok(attributeIds.includes(x));
});

test('existing 5 packs and shared reference data are unchanged from content-bundle.json',()=>{
  assert.equal(JSON.stringify(archive.bundle.framework),JSON.stringify(base.framework));
  assert.equal(JSON.stringify(archive.bundle.behaviors),JSON.stringify(base.behaviors));
  assert.equal(base.packs.length,5);
  base.packs.forEach((p,i)=>assert.equal(JSON.stringify(packs[i]),JSON.stringify(p),p.packId));
  assert.deepEqual(Object.keys(archive),['bundle','evidence','events','trust']);
  for(const k of ['evidence','events','trust'])assert.deepEqual(archive[k],[]);
});

test('nothing is approved, reviewed or published',()=>{
  for(const p of packs){
    assert.equal(p.status,'draft');assert.equal(p.review,null);
    assert.ok(p.tiles.every(t=>t.reviewStatus==='draft'));assert.ok(p.rounds.every(r=>r.reviewStatus==='draft'));
  }
  assert.ok(reviewCatalog(archive.bundle,[],[]).every(r=>r.status==='draft'));
  assert.deepEqual(publishedCatalog(archive.bundle,[],[]),[]);
  assert.ok(!/"(?:status|reviewStatus)":\s*"(?:approved|reviewed|published)"/.test(text));
});

test('banned technical / real-place / personal-data patterns are absent',()=>{
  for(const sample of ['원자로 조작','설정값 변경','안전계통 조작','절차 우회','취약점','3호기','한빛','10 MPa'])assert.ok(BANNED.some(re=>re.test(sample)),'self-check '+sample);
  for(const p of packs)for(const s of packTexts(p))for(const re of BANNED){
    assert.ok(!re.test(s),p.packId+': '+re+' in '+s);
  }
});

test('new rounds: short fictional situation, 2–3 sentence explanation',()=>{
  const sentences=s=>s.split(/(?<=[.!?])\s+/).filter(Boolean).length;
  for(const p of newPacks)for(const r of p.rounds){
    assert.ok(r.scenario.length<=120,p.packId+' '+r.id+' scenario length');
    const n=sentences(r.explanation);assert.ok(n>=2&&n<=3,p.packId+' '+r.id+' sentences '+n);
  }
});
