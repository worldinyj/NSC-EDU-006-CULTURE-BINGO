/** Editor-selected A choices: detached unsigned candidate only.
 * Default is read-only byte reproducibility validation. --write-new may create
 * the adjacent artifact once (never overwrite). No runtime activation.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {canonicalHash,reviewHash,stageDraft} from '../validation/v030/content-review.mjs';
import {createContentWorkbench} from '../validation/v030/content-workbench.mjs';
import {buildReviewQueue} from '../validation/v030/content-review-queue.mjs';
import {loadPacks} from '../validation/v030/server.mjs';
const src=new URL('../content-v3-review/BINGO_V3_CANDIDATE_ARCHIVE.json',import.meta.url);
const activeSrc=new URL('../validation/v030/content-bundle.json',import.meta.url);
const target=new URL('./BINGO_V4_CANDIDATE_ARCHIVE.json',import.meta.url);
const sha=x=>createHash('sha256').update(x).digest('hex');
const raw=readFileSync(src,'utf8'),activeRaw=readFileSync(activeSrc,'utf8'),base=JSON.parse(raw),original=JSON.parse(activeRaw);
const plan=JSON.parse(readFileSync(new URL('./V4_PROPOSED_EDITS.json',import.meta.url),'utf8'));
assert.equal(sha(raw),plan.baseArchiveRawSha256);assert.equal(canonicalHash(base),plan.baseArchiveCanonicalSha256);
assert.equal(sha(activeRaw),plan.activeRawSha256);assert.equal(plan.schemaVersion,1);
assert.equal(plan.classification,'unsigned-editorial-choice-A-candidate');assert.equal(plan.decision,'A');assert.equal(plan.scope,'editorial-draft-only');
assert.deepEqual(plan.unchangedLatestPacks,['BINGO-EMPLOYEE-001','BINGO-SENIOR-001']);
assert.equal(base.bundle.packs.length,15);assert.equal(original.packs.length,5);
for(const k of ['evidence','events','trust'])assert.deepEqual(base[k],[]);
assert.deepEqual(base.bundle.packs.slice(0,5),original.packs);
assert.deepEqual(base.bundle.framework,original.framework);assert.deepEqual(base.bundle.behaviors,original.behaviors);
assert.ok(base.bundle.packs.every(p=>p.status==='draft'&&p.review===null&&p.sourceType==='user_guidelines_fictional_example'));
const ids=['DEMO@R01','DEMO@R02','DEMO@R04','DEMO@R06','DEMO@R07','JUNIOR@R08','MIDDLE@R07'];
assert.deepEqual(plan.edits.map(e=>e.packId.replace('BINGO-','').replace('-001','')+'@'+e.roundId),ids);
assert.deepEqual(plan.edits.filter(e=>['DEMO@R02','DEMO@R06','JUNIOR@R08'].includes(e.packId.replace('BINGO-','').replace('-001','')+'@'+e.roundId))
  .map(e=>[e.acceptedTileIds,e.sourceRefs]),[[['B02'],['QA3']],[['B07'],['PI2']],[['B09'],['JUNIOR-WP-01']]]);
const oldLatest=base.bundle.packs.slice(10),append=[];
let next=base.bundle;
for(const p of oldLatest){
  assert.equal(p.version,3);
  const edits=plan.edits.filter(e=>e.packId===p.packId);
  if(!edits.length){assert.ok(plan.unchangedLatestPacks.includes(p.packId));continue;}
  const revision=structuredClone(p);revision.version=4;
  for(const e of edits){
    assert.deepEqual(Object.keys(e).sort(),['packId','roundId','scenario','explanation','acceptedTileIds','sourceRefs'].sort());
    const r=revision.rounds.find(r=>r.id===e.roundId);assert.ok(r);
    assert.ok(typeof e.scenario==='string'&&e.scenario.length<=240&&e.scenario!==r.scenario);
    assert.ok(typeof e.explanation==='string'&&e.explanation.length<=600&&e.explanation!==r.explanation);
    const retained=e.acceptedTileIds.every(id=>r.acceptedTileIds.includes(id));
    assert.ok(retained); // selected A never adds a new answer tile
    const narrow=['DEMO@R02','DEMO@R06','JUNIOR@R08'].includes(e.packId.replace('BINGO-','').replace('-001','')+'@'+e.roundId);
    if(!narrow){assert.deepEqual(e.acceptedTileIds,r.acceptedTileIds);assert.deepEqual(e.sourceRefs,r.sourceRefs);}
    const refs=[...new Set(e.acceptedTileIds.flatMap(id=>{
      const t=p.tiles.find(t=>t.id===id);assert.ok(t);
      return [...t.attributeRefs,...t.behaviorRefs];
    }))];
    assert.deepEqual(new Set(e.sourceRefs),new Set(refs));assert.equal(e.sourceRefs.length,refs.length);
    r.scenario=e.scenario;r.explanation=e.explanation;r.acceptedTileIds=[...e.acceptedTileIds];r.sourceRefs=[...e.sourceRefs];
  }
  const reachable=new Set(revision.rounds.flatMap(r=>r.acceptedTileIds));
  assert.deepEqual(reachable,new Set(revision.tiles.map(t=>t.id)));
  next=stageDraft(next,revision);
  append.push(revision);
}
assert.deepEqual(append.map(p=>p.packId),['BINGO-DEMO-001','BINGO-JUNIOR-001','BINGO-MIDDLE-001']);
const archive={bundle:next,evidence:[],events:[],trust:[]};
const suffix='\n  ]\n},\n  "evidence": [],\n  "events": [],\n  "trust": []\n}\n';
assert.ok(raw.endsWith(suffix));
const prefix=raw.slice(0,-suffix.length);
const added=append.map(p=>JSON.stringify(p,null,2).split('\n').map(l=>'    '+l).join('\n')).join(',\n');
const generated=prefix+',\n'+added+suffix;
assert.deepEqual(JSON.parse(generated),archive);assert.ok(generated.startsWith(prefix+',\n'));
assert.ok(Buffer.byteLength(generated)<512*1024);
assert.deepEqual(next.packs.slice(0,15),base.bundle.packs);
for(const [i,pack] of base.bundle.packs.entries())assert.equal(reviewHash(next,next.packs[i]),reviewHash(base.bundle,pack));
const validated=createContentWorkbench({bundle:base.bundle}).validateCandidate(archive);
assert.equal(validated.counts.packs,18);assert.equal(validated.counts.awaitingEvidence,18);assert.equal(validated.counts.currentReleaseRecords,0);
assert.equal(validated.approvedForProduction,false);assert.equal(validated.releaseExecuted,false);
const queue=buildReviewQueue(archive);
assert.deepEqual(queue.counts,{packs:5,versions:18,latest:5,awaitingEvidence:18,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0});
assert.equal(queue.approvedForProduction,false);assert.equal(queue.releaseExecuted,false);
const hashes=[];
for(const p of oldLatest){
  const newest=append.find(x=>x.packId===p.packId)??p;
  const versions=next.packs.filter(x=>x.packId===p.packId);
  const currentHash=reviewHash(next,newest);
  assert.deepEqual(new Set(newest.rounds.flatMap(r=>r.acceptedTileIds)),new Set(newest.tiles.map(t=>t.id)));
  const latest=queue.records.find(r=>r.packId===p.packId&&r.latest);
  assert.equal(latest.version,newest.version);assert.equal(latest.hash,currentHash);
  const edits=plan.edits.filter(e=>e.packId===p.packId);
  if(edits.length){
    const restored=structuredClone(newest);restored.version=3;
    for(const e of edits){
      const dst=restored.rounds.find(r=>r.id===e.roundId),src=p.rounds.find(r=>r.id===e.roundId);
      Object.assign(dst,{scenario:src.scenario,explanation:src.explanation,acceptedTileIds:src.acceptedTileIds,sourceRefs:src.sourceRefs});
    }
    assert.deepEqual(restored,p);
    const refsChanged=edits.some(e=>JSON.stringify(e.sourceRefs)!==JSON.stringify(p.rounds.find(r=>r.id===e.roundId).sourceRefs));
    assert.deepEqual(latest.changedSections,refsChanged?['rounds','sourceRefs']:['rounds']);
    assert.deepEqual(latest.tileChanges,{added:0,removed:0,changed:0});
    assert.deepEqual(latest.roundChanges,{added:0,removed:0,changed:edits.length});
    assert.equal(latest.priorHash,reviewHash(base.bundle,p));
  }else assert.equal(newest.version,3);
  hashes.push({packId:p.packId,version:newest.version,priorVersions:versions.filter(x=>x.version<4).map(x=>({version:x.version,hash:reviewHash(next,x)})),latestHash:currentHash,roundChanges:edits.length});
}
const active=loadPacks({bundlePath:fileURLToPath(activeSrc),sourceHosts:new Set()});
assert.deepEqual(active,original.packs);
const args=process.argv.slice(2);assert.ok(args.length===0||args.length===1&&args[0]==='--write-new');
if(args.length)writeFileSync(target,generated,{flag:'wx',mode:0o600});
else assert.equal(readFileSync(target,'utf8'),generated,'reproducibility failure');
assert.equal(readFileSync(src,'utf8'),raw);assert.equal(readFileSync(activeSrc,'utf8'),activeRaw);
console.log(JSON.stringify({status:'UNSIGNED_DETACHED_V4_CANDIDATE_VALIDATED',approvedForProduction:false,releaseExecuted:false,
  previousRawSha256:sha(raw),activeRawSha256:sha(activeRaw),archiveRawSha256:sha(generated),archiveCanonicalSha256:canonicalHash(archive),
  counts:queue.counts,hashes,activeVersions:active.map(p=>p.version)},null,2));
