import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { canonicalHash, reviewHash, reviewRequest, signReviewRequest } from './content-review.mjs';
import { createOfflineStagingAdapter } from './staging-adapter.mjs';
import { createServer } from './server.mjs';

const fixtureDate = '2026-12-31T00:00:00.000Z';
const release = {version:'0.4.5-dev',commit:'a'.repeat(40),tree:'b'.repeat(40)};
const provenance = {type:'user_supplied',receivedAt:'2026-12-31'};
const ref = {contentType:'educational_paraphrase',sourceRef:'Synthetic example',reviewStatus:'draft'};
function syntheticPack(packId, version) {
  return {schemaVersion:'1.0',packId,version,status:'draft',title:'Synthetic internal card',
    sourceType:'user_guidelines_fictional_example',audience:['all'],frameworkVersion:'user-provided-2026-12-31',review:null,
    tiles:Array.from({length:9}, (_,i) => ({id:'B0'+(i+1),label:'Fixture tile '+i,
      principleRefs:['AA'],attributeRefs:['AA1'],behaviorRefs:[],...ref})),
    rounds:Array.from({length:5}, (_,i) => ({id:'R0'+(i+1),scenario:'Synthetic exercise '+i,scenarioType:'fictional',
      acceptedTileIds:(i ? [2*i,2*i+1] : [1]).map(n => 'B0'+n),explanation:'Synthetic explanation',
      sourceRefs:['AA1'],reviewStatus:'draft'})),
  };
}
function fixture() {
  const bundle = {
    framework:{schemaVersion:'1.0',source:provenance,principles:Array.from({length:10}, (_,i) => {
      const id = 'A'+String.fromCharCode(65+i);
      return {id,number:i+1,title:'Fixture principle '+i,english:'Fixture '+i,
        attributes:Array.from({length:4}, (_,k) => ({id:id+(k+1),title:'Fixture',definition:'Synthetic definition'}))};
    })},
    behaviors:{schemaVersion:'1.0',source:provenance,behaviors:[{id:'SYN-BEHAVIOR',role:'employee',
      principleId:'AA',label:'Synthetic action',attributeRefs:['AA1'],...ref}]},
    packs:[syntheticPack('SYN-ONE',1),syntheticPack('SYN-ONE',2),syntheticPack('SYN-TWO',1)],
  };
  const roles = ['reviewer','publisher'];
  const keypairs = roles.map(() => generateKeyPairSync('ed25519')); // Ephemeral test keys only.
  const trust = roles.map((role,i) => ({keyId:'test-'+role,role,
    publicKeyPem:keypairs[i].publicKey.export({type:'spki',format:'pem'})}));
  const [p] = bundle.packs;
  const event = (pack,action,i) => signReviewRequest(
    reviewRequest(bundle,pack.packId,pack.version,action,trust[i].keyId,'Synthetic fixture',fixtureDate),
    keypairs[i].privateKey,
  );
  const events = [event(p,'review',0),event(p,'publish',1)];
  const candidate = {manifest:{schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},
    sourceHosts:[],packs:[{packId:p.packId,version:p.version,hash:reviewHash(bundle,p)}]},bundle,events,trust};
  return {candidate,event,pin: repinFixture(candidate)};
}
// Test helper ONLY: an independent release owner supplies pins in the real trust model.
function repinFixture(c) {
  Object.assign(c.manifest,{bundleSha256:canonicalHash(c.bundle),eventsSha256:canonicalHash(c.events),
    trustSha256:canonicalHash(c.trust)});
  return {schemaVersion:1,app:'NSC-EDU-006',mode:'synthetic_test',release:{...release},
    manifestSha256:canonicalHash(c.manifest)};
}
const load = (candidate,releasePin) => createOfflineStagingAdapter({releasePin}).loadCandidate(candidate);
const code = c => ({code:c});

test('missing independent pin and non-synthetic mode fail closed', () => {
  const {candidate,pin} = fixture();
  const adapter = createOfflineStagingAdapter();
  assert.equal(adapter.status.status,'BLOCKED_NO_TRUSTED_RELEASE_PIN');
  assert.throws(() => adapter.loadCandidate({...candidate,releasePin:pin}),code('TRUSTED_RELEASE_PIN_REQUIRED'));
  assert.throws(() => load(candidate,{...pin,mode:'staging'}),code('INVALID_RELEASE_PIN'));
  assert.throws(() => load({...candidate,manifest:{...candidate.manifest,mode:'staging'}},pin),code('INVALID_MANIFEST'));
});
test('release identity, manifest, payload, signature log and trust are independently pinned', () => {
  for (const key of ['version','commit','tree']) {
    const {candidate,pin} = fixture();
    candidate.manifest.release[key] = key === 'version' ? '0.4.6-dev' : 'c'.repeat(40);
    pin.manifestSha256 = canonicalHash(candidate.manifest);
    assert.throws(() => load(candidate,pin),code('PINNED_RELEASE_MISMATCH'));
  }
  for (const [expected,mutate] of [
    ['PINNED_MANIFEST_MISMATCH',c=>c.manifest.sourceHosts.push('new.example.invalid')],
    ['BUNDLE_DIGEST_MISMATCH',c=>{c.bundle.packs[0].title='Altered';}],
    ['EVENT_LOG_DIGEST_MISMATCH',c=>{c.events.pop();}],
    ['CONTENT_TRUST_DIGEST_MISMATCH',c=>{c.trust.pop();}],
  ]) {
    const {candidate,pin} = fixture();
    mutate(candidate);
    assert.throws(() => load(candidate,pin),code(expected));
  }
});
test('only active signed and explicitly release-pinned pack/version/hash is loaded; no runtime actions', () => {
  const {candidate,pin,event} = fixture(), p = candidate.bundle.packs[2], [entry] = candidate.manifest.packs;
  candidate.events.push(event(p,'review',0),event(p,'publish',1)); // Valid but outside this release selection.
  const adapter = createOfflineStagingAdapter({releasePin:repinFixture(candidate)});
  const loaded = adapter.loadCandidate(candidate);
  assert.deepEqual(loaded.listPacks(),[entry]);
  assert.deepEqual(Object.keys(loaded).sort(),['listPacks','loadPack','summary']);
  assert.equal(loaded.summary.status,'SYNTHETIC_CANDIDATE_VALIDATED');
  assert.equal(loaded.summary.deployAllowed,false);
  assert.equal(loaded.summary.runtimeAvailable,false);
  assert.equal(loaded.summary.networkCalls+loaded.summary.writes,0);
  for (const args of [[entry.packId],[entry.packId,entry.version,'0'.repeat(64)],
    [entry.packId,2,entry.hash],[p.packId,p.version,reviewHash(candidate.bundle,p)]]) {
    assert.throws(() => loaded.loadPack(...args),code('PACK_PIN_REQUIRED_OR_UNAVAILABLE'));
  }
  const first = loaded.loadPack(entry.packId,entry.version,entry.hash);
  first.title = 'Tamper with exported copy';
  candidate.bundle.packs[0].title = 'Tamper with source after validation';
  assert.equal(loaded.loadPack(entry.packId,entry.version,entry.hash).title,'Synthetic internal card');
  assert.deepEqual(release,pin.release);
});
test('valid pinned manifest cannot substitute for distinct signatures or current publication', () => {
  for (const [expected,mutate] of [
    ['CONTENT_VERIFICATION_FAILED',c=>{c.events[1].note='tampered';}],
    ['CONTENT_VERIFICATION_FAILED',c=>{c.trust[1].publicKeyPem=c.trust[0].publicKeyPem;}],
    ['PACK_NOT_CURRENTLY_APPROVED',c=>{c.events.pop();}],
    ['PACK_NOT_CURRENTLY_APPROVED',c=>{c.manifest.packs[0].hash='1'.repeat(64);}],
    ['PACK_NOT_CURRENTLY_APPROVED',(c,event)=>c.events.push(event(c.bundle.packs[0],'retire',1))],
    ['PACK_NOT_CURRENTLY_APPROVED',(c,event)=>c.events.push(event(c.bundle.packs[1],'review',0),event(c.bundle.packs[1],'publish',1))],
    ['INVALID_PACK_SELECTION',c=>c.manifest.packs.push(c.manifest.packs[0])],
    ['INVALID_PACK_SELECTION',c=>{c.manifest.packs=[];}],
  ]) {
    const {candidate,event} = fixture();
    mutate(candidate,event);
    assert.throws(() => load(candidate,repinFixture(candidate)),code(expected));
  }
});
const run = (script,args=[],env=process.env) => spawnSync(process.execPath,
  [fileURLToPath(new URL(script,import.meta.url)),...args],{env,encoding:'utf8',timeout:5000});
test('CLI does not echo content or local path; blocked exit persists even on valid input', t => {
  const {candidate,pin} = fixture();
  const dir = mkdtempSync(join(tmpdir(),'nsc-offline-stage-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a = join(dir,'pin.json'), b = join(dir,'redacted-candidate.json');
  writeFileSync(a,JSON.stringify(pin)); writeFileSync(b,JSON.stringify(candidate));
  const noPin = run('./staging-adapter.mjs');
  assert.equal(noPin.status,2);
  assert.equal(JSON.parse(noPin.stdout).status,'BLOCKED_NO_TRUSTED_RELEASE_PIN');
  const good = run('./staging-adapter.mjs',[a,b]);
  assert.equal(good.status,2);
  assert.equal(JSON.parse(good.stdout).approvedPackCount,1);
  assert.doesNotMatch(good.stdout,/Synthetic internal card|SYN-ONE|test-publisher/);
  writeFileSync(b,'{"secret":"DO-NOT-PRINT",');
  const bad = run('./staging-adapter.mjs',[a,b]);
  assert.equal(bad.status,1); assert.equal(bad.stdout,'');
  assert.equal(bad.stderr.trim(),'STAGING_ADAPTER_FAILED: INVALID_LOCAL_JSON');
});
test('real server keeps fail-closed startup and does not serve adapter or its docs', async t => {
  const attempt = run('./server.mjs',[],{...process.env,LOCAL_DEMO:'0',FIREBASE_EMULATOR_MODE:'0',
    STAGING_MODE:'1',STAGING_PIN_SHA256:'a'.repeat(64)});
  assert.equal(attempt.status,1);
  assert.match(attempt.stderr,/운영 환경에 사용하지 마세요/);
  const {server} = createServer();
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const url = 'http://127.0.0.1:'+server.address().port;
  for (const name of ['staging-adapter.mjs','staging-adapter.test.mjs','STAGING_ADAPTER_v0.4.5-dev.md']) {
    assert.equal((await fetch(url+'/'+name)).status,404);
  }
});
