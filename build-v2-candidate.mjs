/** Reproducible offline development-candidate generator. Only writes the
 * detached adjacent candidate when --write-new is given; never replaces source
 * or existing output, signs, approves, publishes, serves or activates anything.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
// The local handoff folder is adjacent to validation/v030; on the docs branch
// the script and pinned source are at the repository root. No fallback to a
// different source hash is allowed in either layout.
const sourceRoot=existsSync(new URL('./content-bundle.json',import.meta.url))?new URL('./',import.meta.url):new URL('../validation/v030/',import.meta.url);
const {canonicalHash,reviewHash,stageDraft}=await import(new URL('content-review.mjs',sourceRoot).href);
const {createContentWorkbench}=await import(new URL('content-workbench.mjs',sourceRoot).href);
const {buildReviewQueue}=await import(new URL('content-review-queue.mjs',sourceRoot).href);
const {loadPacks}=await import(new URL('server.mjs',sourceRoot).href);
const src=new URL('content-bundle.json',sourceRoot);
const editsPath=new URL('./PROPOSED_EDITS.json',import.meta.url);
const target=new URL('./BINGO_V2_CANDIDATE_ARCHIVE.json',import.meta.url);
const sha=x=>createHash('sha256').update(x).digest('hex');
const raw=readFileSync(src,'utf8'),base=JSON.parse(raw),plan=JSON.parse(readFileSync(editsPath,'utf8'));
assert.equal(sha(raw),plan.baseRawSha256,'source file changed; independent new review required');
assert.equal(canonicalHash(base),plan.baseCanonicalSha256);
assert.equal(plan.schemaVersion,1);
assert.equal(plan.classification,'unsigned-ai-pedagogical-revision-candidate');
assert.equal(base.packs.length,5);
assert.equal(plan.edits.length,6);
assert.ok(base.packs.every(p=>p.version===1&&p.status==='draft'&&p.review===null));
const expectedIds=['BINGO-DEMO-001@R06','BINGO-EMPLOYEE-001@R05','BINGO-JUNIOR-001@R05','BINGO-JUNIOR-001@R08','BINGO-MIDDLE-001@R04','BINGO-SENIOR-001@R03'];
assert.deepEqual(plan.edits.map(e=>e.packId+'@'+e.roundId),expectedIds);
let next=base;
for(const p of base.packs){
  const revision=structuredClone(p);
  revision.version=2;
  const edits=plan.edits.filter(e=>e.packId===p.packId);
  assert.ok(edits.length>0);
  for(const edit of edits){
    assert.deepEqual(Object.keys(edit).sort(),['packId','roundId','scenario','explanation'].sort());
    const r=revision.rounds.find(r=>r.id===edit.roundId);
    assert.ok(r);assert.notEqual(edit.scenario,r.scenario);assert.notEqual(edit.explanation,r.explanation);
    assert.ok(typeof edit.scenario==='string'&&edit.scenario.length<=240);
    assert.ok(typeof edit.explanation==='string'&&edit.explanation.length<=600);
    r.scenario=edit.scenario;r.explanation=edit.explanation;
  }
  next=stageDraft(next,revision);
}
const archive={bundle:next,evidence:[],events:[],trust:[]};
// Preserve original v1 serialized bytes, not merely object equality.
// Exact hashed input ends with the closing packs array and bundle object.
// Nest the untouched raw source prefix as the bundle value, append only new v2
// serialized pack objects with its original pack indentation, then close wrapper.
const end='\n  ]\n}\n';
assert.ok(raw.endsWith(end),'unexpected pinned source framing');
const prefix=raw.slice(0,-end.length);
const v2s=next.packs.slice(base.packs.length);
const appended=v2s.map(p=>JSON.stringify(p,null,2).split('\n').map(line=>'    '+line).join('\n')).join(',\n');
const candidateRaw='{\n  "bundle": '+prefix+',\n'+appended+'\n  ]\n},\n  "evidence": [],\n  "events": [],\n  "trust": []\n}\n';
assert.deepEqual(JSON.parse(candidateRaw),archive);
assert.ok(candidateRaw.startsWith('{\n  "bundle": '+prefix+',\n'));
assert.ok(Buffer.byteLength(candidateRaw)<512*1024);
assert.deepEqual(next.packs.slice(0,5),base.packs);
assert.deepEqual(next.framework,base.framework);assert.deepEqual(next.behaviors,base.behaviors);
const result=createContentWorkbench({bundle:base}).validateCandidate(archive);
assert.equal(result.counts.packs,10);assert.equal(result.counts.awaitingEvidence,10);assert.equal(result.counts.currentReleaseRecords,0);
assert.equal(result.approvedForProduction,false);assert.equal(result.releaseExecuted,false);
const queue=buildReviewQueue(archive);
assert.deepEqual(queue.counts,{packs:5,versions:10,latest:5,awaitingEvidence:10,awaitingReview:0,reviewRecords:0,currentReleaseRecords:0});
assert.equal(queue.approvedForProduction,false);assert.equal(queue.releaseExecuted,false);
const hashes=[];
for(const [i,p] of base.packs.entries()){
  const v2=v2s[i],oldHash=reviewHash(base,p),newHash=reviewHash(next,v2);
  assert.equal(reviewHash(next,next.packs[i]),oldHash);assert.notEqual(newHash,oldHash);
  const row=queue.records.find(r=>r.packId===p.packId&&r.version===2);
  assert.equal(row.hash,newHash);assert.equal(row.priorHash,oldHash);assert.equal(row.latest,true);
  assert.deepEqual(row.changedSections,['rounds']);
  assert.deepEqual(row.tileChanges,{added:0,removed:0,changed:0});
  assert.deepEqual(row.roundChanges,{added:0,removed:0,changed:plan.edits.filter(e=>e.packId===p.packId).length});
  // Reconstruct original v1 from v2 by reverting only explicitly permitted
  // fields and version; all labels/IDs/references/other content must remain.
  const restored=structuredClone(v2);restored.version=1;
  for(const edit of plan.edits.filter(e=>e.packId===p.packId)){
    const a=restored.rounds.find(r=>r.id===edit.roundId),b=p.rounds.find(r=>r.id===edit.roundId);
    a.scenario=b.scenario;a.explanation=b.explanation;
  }
  assert.deepEqual(restored,p);
  hashes.push({packId:p.packId,v1:oldHash,v2:newHash,roundChanges:row.roundChanges.changed});
}
// Do not start or modify the runtime. Read existing loader with explicit
// original source path; detached candidate is not configured as active bundle.
const active=loadPacks({bundlePath:fileURLToPath(src),sourceHosts:new Set()});
assert.deepEqual(active,base.packs);
const args=process.argv.slice(2);
assert.ok(args.length===0||args.length===1&&args[0]==='--write-new');
if(args.length)writeFileSync(target,candidateRaw,{flag:'wx',mode:0o600});
else assert.equal(readFileSync(target,'utf8'),candidateRaw,'regenerated archive must be byte-identical');
assert.equal(readFileSync(src,'utf8'),raw,'original source bytes unchanged');
console.log(JSON.stringify({status:'UNSIGNED_DETACHED_CANDIDATE_VALIDATED',approvedForProduction:false,releaseExecuted:false,
  originalRawSha256:sha(raw),archiveRawSha256:sha(candidateRaw),archiveCanonicalSha256:canonicalHash(archive),
  counts:queue.counts,hashes,activeVersions:active.map(p=>p.version)},null,2));
