/** Reproducible detached, unsigned development archive only. Source and
 * active runtime are read-only. --write-new cannot overwrite an existing file.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
// Local handoff versus GitHub review branch; exact hashes are mandatory.
const inRoot=existsSync(new URL('./content-bundle.json',import.meta.url));
const sourceRoot=inRoot?new URL('./',import.meta.url):new URL('../validation/v030/',import.meta.url);
const {canonicalHash,reviewHash,stageDraft}=await import(new URL('content-review.mjs',sourceRoot).href);
const {createContentWorkbench}=await import(new URL('content-workbench.mjs',sourceRoot).href);
const {buildReviewQueue}=await import(new URL('content-review-queue.mjs',sourceRoot).href);
const {loadPacks}=await import(new URL('server.mjs',sourceRoot).href);
const src=inRoot?new URL('./BINGO_V2_CANDIDATE_ARCHIVE.json',import.meta.url):new URL('../content-v2-review/BINGO_V2_CANDIDATE_ARCHIVE.json',import.meta.url);
const activeSrc=new URL('content-bundle.json',sourceRoot);
const target=new URL('./BINGO_V3_CANDIDATE_ARCHIVE.json',import.meta.url);
const sha=x=>createHash('sha256').update(x).digest('hex');
const raw=readFileSync(src,'utf8'),activeRaw=readFileSync(activeSrc,'utf8'),base=JSON.parse(raw),original=JSON.parse(activeRaw);
const plan=JSON.parse(readFileSync(new URL('./V3_PROPOSED_EDITS.json',import.meta.url),'utf8'));
assert.equal(sha(raw),plan.baseArchiveRawSha256,'v2 source changed');
assert.equal(canonicalHash(base),plan.baseArchiveCanonicalSha256);
assert.equal(sha(activeRaw),plan.activeRawSha256,'active v1 source changed');
assert.equal(plan.schemaVersion,1);
assert.equal(plan.classification,'unsigned-ai-pedagogical-clarification-candidate');
assert.equal(base.bundle.packs.length,10);assert.equal(original.packs.length,5);
for(const k of ['evidence','events','trust'])assert.deepEqual(base[k],[]);
assert.deepEqual(base.bundle.packs.slice(0,5),original.packs);
assert.deepEqual(base.bundle.framework,original.framework);assert.deepEqual(base.bundle.behaviors,original.behaviors);
const ids=['DEMO@R01','DEMO@R02','DEMO@R04','DEMO@R07','DEMO@R08','EMPLOYEE@R04','EMPLOYEE@R07','JUNIOR@R04','MIDDLE@R01','MIDDLE@R05','MIDDLE@R07','SENIOR@R01','SENIOR@R07'];
assert.deepEqual(plan.edits.map(e=>e.packId.replace('BINGO-','').replace('-001','')+'@'+e.roundId),ids);
assert.ok(base.bundle.packs.every(p=>p.status==='draft'&&p.review===null&&p.sourceType==='user_guidelines_fictional_example'));
let next=base.bundle;
const oldV2=base.bundle.packs.slice(5);
for(const p of oldV2){
  assert.equal(p.version,2);
  const revision=structuredClone(p);revision.version=3;
  const edits=plan.edits.filter(e=>e.packId===p.packId);assert.ok(edits.length>0);
  for(const e of edits){
    assert.deepEqual(Object.keys(e).sort(),['packId','roundId','scenario','explanation'].sort());
    const r=revision.rounds.find(r=>r.id===e.roundId);assert.ok(r);
    assert.ok(typeof e.scenario==='string'&&e.scenario.length<=240&&e.scenario!==r.scenario);
    assert.ok(typeof e.explanation==='string'&&e.explanation.length<=600&&e.explanation!==r.explanation);
    r.scenario=e.scenario;r.explanation=e.explanation;
  }
  next=stageDraft(next,revision);
}
const candidate={bundle:next,evidence:[],events:[],trust:[]};
const v3s=next.packs.slice(10);
// Preserve original serialized v1 and v2 pack bytes by retaining exact prefix
// of the pinned archive; close the list after appended v3 pack objects.
const suffix='\n  ]\n},\n  "evidence": [],\n  "events": [],\n  "trust": []\n}\n';
assert.ok(raw.endsWith(suffix));
const prefix=raw.slice(0,-suffix.length);
const appended=v3s.map(p=>JSON.stringify(p,null,2).split('\n').map(l=>'    '+l).join('\n')).join(',\n');
const generated=prefix+',\n'+appended+suffix;
assert.deepEqual(JSON.parse(generated),candidate);assert.ok(generated.startsWith(prefix+',\n'));
assert.ok(Buffer.byteLength(generated)<512*1024);
assert.deepEqual(next.packs.slice(0,10),base.bundle.packs);
const validated=createContentWorkbench({bundle:base.bundle}).validateCandidate(candidate);
assert.equal(validated.counts.packs,15);assert.equal(validated.counts.awaitingEvidence,15);assert.equal(validated.counts.currentReleaseRecords,0);
assert.equal(validated.approvedForProduction,false);assert.equal(validated.releaseExecuted,false);
const queue=buildReviewQueue(candidate);
assert.deepEqual(queue.counts,{packs:5,versions:15,latest:5,awaitingEvidence:15,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0});
assert.equal(queue.approvedForProduction,false);assert.equal(queue.releaseExecuted,false);
const hashes=[];
for(const [i,p] of oldV2.entries()){
  const p1=base.bundle.packs[i],p3=v3s[i];
  assert.equal(p1.packId,p.packId);assert.equal(p3.packId,p.packId);
  const v1=reviewHash(base.bundle,p1),v2=reviewHash(base.bundle,p),v3=reviewHash(next,p3);
  assert.equal(reviewHash(next,next.packs[i]),v1);
  assert.equal(reviewHash(next,next.packs[i+5]),v2);
  assert.notEqual(v3,v2);
  const q=queue.records.find(r=>r.packId===p.packId&&r.version===3);
  assert.equal(q.hash,v3);assert.equal(q.priorHash,v2);assert.equal(q.latest,true);
  assert.deepEqual(q.changedSections,['rounds']);assert.deepEqual(q.tileChanges,{added:0,removed:0,changed:0});
  const edits=plan.edits.filter(e=>e.packId===p.packId);
  assert.deepEqual(q.roundChanges,{added:0,removed:0,changed:edits.length});
  const restored=structuredClone(p3);restored.version=2;
  for(const e of edits){
    const a=restored.rounds.find(r=>r.id===e.roundId),b=p.rounds.find(r=>r.id===e.roundId);
    a.scenario=b.scenario;a.explanation=b.explanation;
  }
  assert.deepEqual(restored,p);
  hashes.push({packId:p.packId,v1,v2,v3,roundChanges:edits.length});
}
const active=loadPacks({bundlePath:fileURLToPath(activeSrc),sourceHosts:new Set()});
assert.deepEqual(active,original.packs);
const args=process.argv.slice(2);assert.ok(args.length===0||args.length===1&&args[0]==='--write-new');
if(args.length)writeFileSync(target,generated,{flag:'wx',mode:0o600});
else assert.equal(readFileSync(target,'utf8'),generated,'regenerated archive must be byte-identical');
assert.equal(readFileSync(src,'utf8'),raw);assert.equal(readFileSync(activeSrc,'utf8'),activeRaw);
console.log(JSON.stringify({status:'UNSIGNED_DETACHED_V3_CANDIDATE_VALIDATED',approvedForProduction:false,releaseExecuted:false,
  previousRawSha256:sha(raw),activeRawSha256:sha(activeRaw),archiveRawSha256:sha(generated),archiveCanonicalSha256:canonicalHash(candidate),
  counts:queue.counts,hashes,activeVersions:active.map(p=>p.version)},null,2));
