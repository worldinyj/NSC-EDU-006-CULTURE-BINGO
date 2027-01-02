import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { previewRetentionInventory, simulateSyntheticRetention, previewEmulatorRetention, retentionAnchor, accessClass, listDescendantRefs, RETENTION_LIMITS, DEFAULT_ABANDONED_AFTER_MS } from './retention-preview.mjs';

const now = 1_000_000;
const fixture = 'SYNTHETIC_RETENTION_FIXTURE_ONLY';
const sid = 'fixture-session-01';
const expired = {id:sid,sid,status:'FINISHED',expiresAt:now,code:'111111',syntheticFixture:true};
const descendants = [
  'sessions/'+sid+'/private/content',
  'sessions/'+sid+'/participants/fixture-private-person',
  'sessions/'+sid+'/rounds/round-1',
  'sessions/'+sid+'/rounds/round-1/submissions/fixture-private-person',
  'sessions/'+sid+'/rounds/round-1/results/aggregate',
  'sessions/'+sid+'/practice/fixture-private-person',
  'sessions/'+sid+'/events/event1',
];
const join = {id:'111111',sessionId:sid,expiresAt:now,syntheticFixture:true};
const inv = () => ({sessions:[{...expired,descendants:[...descendants]}],joinCodes:[{...join}]});

test('terminal expired boundary counts all known descendant references + matching join code; no IDs or data in aggregate report', () => {
 const input=inv(),original=structuredClone(input);
 const p=previewRetentionInventory(input,{now});
 assert.deepEqual(p.candidateReferenceCounts,{sessions:1,private:1,participants:1,rounds:1,submissions:1,results:1,practice:1,events:1,joinCodes:1});
 assert.equal(p.totalCandidateReferences,9);
 assert.equal(p.writes,0);assert.equal(p.deletes,0);
 assert.equal(p.policy,'dev-default-accepted-2027-01-02');assert.equal(p.realDatabaseApproved,false);assert.equal(p.liveDeletionEnabled,false);
 assert.ok(!('approvedRetentionPolicy' in p));
 assert.equal(p.sessionClassification.eligible,1);
 assert.deepEqual(input,original);
 const output=JSON.stringify(p);
 for(const privateValue of [sid,'111111','fixture-private-person','round-1','event1','/private/content'])assert.ok(!output.includes(privateValue));
});

test('active, unexpired terminal, expired nonterminal, malformed metadata are never eligible',()=>{
 const input=inv();
 input.sessions.push(
  {...expired,id:'fixture-active',sid:'fixture-active',status:'ROUND_OPEN',expiresAt:now+100,code:'222222'},
  {...expired,id:'fixture-expired-active',sid:'fixture-expired-active',status:'LOBBY',code:'333333'},
  {...expired,id:'fixture-unexpired',sid:'fixture-unexpired',status:'CANCELLED',expiresAt:now+1,code:'444444'},
  {...expired,id:'fixture-malformed',sid:'fixture-malformed',expiresAt:'1000000',code:'555555'},
  {...expired,id:'fixture-bad-status',sid:'fixture-bad-status',status:'SOMETHING_ELSE',code:'666666'},
 );
 const p=previewRetentionInventory(input,{now});
 assert.deepEqual(p.sessionClassification,{eligible:1,active:1,notYetExpired:1,expiredNonterminal:1,malformed:2,unknownDescendant:0,joinConflict:0});
 assert.equal(p.totalCandidateReferences,9);
});

test('unknown nested paths and conflicting aliases block the entire candidate; missing inventory fails closed',()=>{
 const a=inv();a.sessions[0].descendants.push('sessions/'+sid+'/rounds/round-1/newType/sensitive');
 assert.equal(previewRetentionInventory(a,{now}).sessionClassification.unknownDescendant,1);
 assert.equal(previewRetentionInventory(a,{now}).totalCandidateReferences,0);
 const b=inv();b.joinCodes.push({...join,id:'222222'});
 assert.equal(previewRetentionInventory(b,{now}).sessionClassification.joinConflict,1);
 assert.equal(previewRetentionInventory(b,{now}).totalCandidateReferences,0);
 const c=inv();c.joinCodes[0].expiresAt=now+1;
 assert.equal(previewRetentionInventory(c,{now}).sessionClassification.joinConflict,1);
 const d=inv();delete d.sessions[0].descendants;
 assert.throws(()=>previewRetentionInventory(d,{now}),/INCOMPLETE_DESCENDANTS/);
});

test('expired old session preserves reassigned join code and reports unmatched orphan reference without targeting',()=>{
 const a=inv();a.joinCodes[0]={...join,sessionId:'fixture-new-session',expiresAt:now+100};
 a.sessions.push({...expired,id:'fixture-new-session',sid:'fixture-new-session',code:'111111',status:'LOBBY',expiresAt:now+100});
 a.joinCodes.push({...join,id:'333333',sessionId:'fixture-no-session'});
 const p=previewRetentionInventory(a,{now});
 assert.equal(p.sessionClassification.eligible,1);
 assert.equal(p.reusedJoinCodesPreserved,1);assert.equal(p.orphanOrUnmatchedJoinCodes,1);
 assert.equal(p.candidateReferenceCounts.joinCodes,0);
 assert.equal(p.totalCandidateReferences,8);
});

test('synthetic no-write simulation validates freshness and refuses nonfixture input',()=>{
 const planned=inv(),current=structuredClone(planned),initial=structuredClone(current);
 const p=simulateSyntheticRetention({planned,current,plannedAt:now,now,fixture});
 assert.equal(p.mode,'SYNTHETIC_CLEANUP_SIMULATION');assert.equal(p.simulatedRemovals,9);
 assert.equal(p.deletes,0);assert.deepEqual(current,initial);
 assert.throws(()=>simulateSyntheticRetention({planned,current,plannedAt:now,now,fixture:'NOT_AUTHORIZED'}),/SYNTHETIC_FIXTURE_REQUIRED/);
 current.sessions[0].status='ROUND_OPEN';
 assert.throws(()=>simulateSyntheticRetention({planned,current,plannedAt:now,now,fixture}),/STALE_RETENTION_PLAN/);
 current.sessions[0].status='FINISHED';current.sessions[0].descendants.push('sessions/'+sid+'/events/new-event');
 assert.throws(()=>simulateSyntheticRetention({planned,current,plannedAt:now,now,fixture}),/STALE_RETENTION_PLAN/);
 current.sessions[0].descendants.pop();current.joinCodes[0].syntheticFixture=false;
 assert.throws(()=>simulateSyntheticRetention({planned,current,plannedAt:now,now,fixture}),/SYNTHETIC_FIXTURE_REQUIRED/);
});

test('abandoned rule: an unfinished session is a candidate only once its access closed and 7 days passed since its anchor',()=>{
 const DAY=24*60*60*1000,t=100*DAY;
 assert.equal(DEFAULT_ABANDONED_AFTER_MS,7*DAY);
 const mk=(id,extra)=>({...expired,id,sid:id,code:'77'+id.slice(-4).replace('-','0'),descendants:['sessions/'+id+'/participants/fixture-p'],...extra});
 const input={sessions:[
  mk('fixture-ab-001',{status:'LOBBY',createdAt:t-8*DAY,expiresAt:t-8*DAY+4*60*60*1000}),
  mk('fixture-ab-002',{status:'ROUND_OPEN',createdAt:t-6*DAY,expiresAt:t-6*DAY+4*60*60*1000}),
  mk('fixture-ab-003',{status:'ROUND_REVEALED',expiresAt:t-7*DAY}), // no createdAt: expiresAt anchors
  mk('fixture-ab-004',{status:'LOBBY',createdAt:t-30*DAY,expiresAt:t+1}), // still open: active
 ],joinCodes:[]};
 const p=previewRetentionInventory(input,{now:t});
 assert.deepEqual(p.sessionClassification,{eligible:2,active:1,notYetExpired:0,expiredNonterminal:1,malformed:0,unknownDescendant:0,joinConflict:0});
 assert.equal(p.abandonedCandidates,2);
 assert.equal(p.candidateReferenceCounts.participants,2);
 // A shorter apply policy shortens the span; an invalid span fails closed.
 assert.equal(previewRetentionInventory(input,{now:t,abandonedAfterMs:DAY}).abandonedCandidates,3);
 assert.throws(()=>previewRetentionInventory(input,{now:t,abandonedAfterMs:0}),/INVALID_INVENTORY/);
 assert.equal(accessClass({...input.sessions[0]},t),'abandoned');
 assert.equal(accessClass({...input.sessions[1]},t),'expiredNonterminal');
 assert.equal(accessClass({...expired,sid:'x'},t),'malformed');
});

test('anchor prefers finishedAt/cancelledAt, falls back to createdAt then expiresAt, and ignores implausible values',()=>{
 const base={status:'FINISHED',createdAt:1000,expiresAt:5000};
 assert.equal(retentionAnchor({...base,finishedAt:3000}),3000);
 assert.equal(retentionAnchor({...base,status:'CANCELLED',cancelledAt:2000}),2000);
 assert.equal(retentionAnchor({...base,status:'CANCELLED',finishedAt:3000}),1000,'only the matching end field counts');
 assert.equal(retentionAnchor({...base}),1000,'legacy document without finishedAt');
 assert.equal(retentionAnchor({...base,finishedAt:9000}),1000,'after access expiry');
 assert.equal(retentionAnchor({...base,finishedAt:500}),1000,'before creation');
 assert.equal(retentionAnchor({...base,finishedAt:'3000'}),1000);
 assert.equal(retentionAnchor({status:'LOBBY',expiresAt:5000}),5000);
 assert.equal(retentionAnchor({status:'LOBBY',createdAt:6000,expiresAt:5000}),5000);
 assert.equal(retentionAnchor({status:'LOBBY'}),null);
});

test('shared reference walk: returns paths, null when over budget, throws at depth and collection caps',async()=>{
 const tree=depth=>({path:'p'+depth,async listCollections(){return depth>=8?[]:[{async listDocuments(){return [tree(depth+1)]}}]}});
 const shallow={path:'r',async listCollections(){return [{async listDocuments(){return [{path:'r/c/a',async listCollections(){return []}},{path:'r/c/b',async listCollections(){return []}}]}}]}};
 assert.deepEqual(await listDescendantRefs(shallow,5),['r/c/a','r/c/b']);
 assert.equal(await listDescendantRefs(shallow,1),null);
 await assert.rejects(listDescendantRefs(tree(0)),/DESCENDANT_DEPTH_LIMIT/);
 const wide={async listCollections(){return Array(RETENTION_LIMITS.collectionsPerDoc+1).fill({async listDocuments(){return []}})}};
 await assert.rejects(listDescendantRefs(wide),/DESCENDANT_LIMIT/);
});

const env={
 FIREBASE_EMULATOR_MODE:'1',FIREBASE_PROJECT_ID:'demo-nsc-edu-006-retention-fixture',
 FIRESTORE_EMULATOR_HOST:'127.0.0.1:8080',RETENTION_SYNTHETIC_TEST:'1'
};
// Read-only fake adapter: inventory traversal must use only projections and
// reference listing. It has no get-by-document, set(), update(), or delete().
function fakeDB(){
 const paths=new Set(['sessions/'+sid,...descendants,'joinCodes/111111']);
 const projected=[],listed=[];
 const getChildPaths=(parent,depth)=>[...paths].filter(p=>p.startsWith(parent+'/')&&p.split('/').length===depth);
 const doc=path=>({path,async listCollections(){
   listed.push(path);
   const names=[...new Set([...paths].filter(p=>p.startsWith(path+'/')).map(p=>p.split('/')[path.split('/').length]))];
   return names.map(n=>col(path+'/'+n));
 }});
 const col=path=>({doc:id=>doc(path+'/'+id),
  async listDocuments(){return getChildPaths(path,path.split('/').length+1).map(doc)},
  select(...fields){projected.push([path,fields]);return {limit(n){return {async get(){
   const root=path==='sessions'?[expired]:[join];
   return {docs:root.slice(0,n).map(r=>({id:r.id,data:()=>Object.fromEntries(fields.map(k=>[k,r[k]]))}))};
  }}}}}
 });
 return {db:{collection:col},projected,listed};
}
test('guarded emulator scanner with synthetic adapter projects only expiry metadata and traverses references',async()=>{
 const f=fakeDB();
 const p=await previewEmulatorRetention({env,now,testDatabase:f.db});
 assert.equal(p.totalCandidateReferences,9);assert.equal(p.writes,0);assert.equal(p.deletes,0);
 assert.deepEqual(f.projected,[['sessions',['sid','code','status','expiresAt','createdAt','finishedAt','cancelledAt']],['joinCodes',['sessionId','expiresAt']]]);
 assert.equal(f.listed.length,1+descendants.length);
 for(const unsafe of [
  {...env,FIREBASE_EMULATOR_MODE:'0'},
  {...env,FIREBASE_PROJECT_ID:'production-project'},
  {...env,FIRESTORE_EMULATOR_HOST:'firestore.googleapis.com:443'},
  {...env,GOOGLE_APPLICATION_CREDENTIALS:'/private/stub.json'},
  {...env,RETENTION_SYNTHETIC_TEST:'0'},
 ]) await assert.rejects(previewEmulatorRetention({env:unsafe,now,testDatabase:{collection(){throw new Error('must-not-touch-db')}}}),e=>!e.message.includes('must-not-touch-db'));
});

test('invalid duplicate inventory, excessive inventory and invalid clock fail closed',()=>{
 const a=inv();a.sessions.push(a.sessions[0]);
 assert.throws(()=>previewRetentionInventory(a,{now}),/INVALID_SESSION_INVENTORY/);
 const b=inv();b.joinCodes.push(b.joinCodes[0]);
 assert.throws(()=>previewRetentionInventory(b,{now}),/INVALID_JOIN_INVENTORY/);
 assert.throws(()=>previewRetentionInventory({sessions:Array(251).fill(expired),joinCodes:[]},{now}),/INVENTORY_LIMIT/);
 assert.throws(()=>previewRetentionInventory(inv(),{now:NaN}),/INVALID_INVENTORY/);
});

test('CLI refuses missing emulator configuration and all execution arguments without revealing sensitive values',()=>{
 const opts={encoding:'utf8',env:{PATH:process.env.PATH,FIREBASE_PROJECT_ID:'production-secret-placeholder'}};
 const missing=spawnSync(process.execPath,['retention-preview.mjs'],opts);
 assert.equal(missing.status,1);
 assert.match(missing.stderr,/RETENTION_PREVIEW_FAILED/);
 assert.doesNotMatch(missing.stderr,/production-secret-placeholder/);
 const prohibited=spawnSync(process.execPath,['retention-preview.mjs','--execute'],opts);
 assert.equal(prohibited.status,1);assert.equal(prohibited.stdout,'');assert.match(prohibited.stderr,/RETENTION_PREVIEW_FAILED/);
});

// Opt-in real Firestore Emulator verification. Fixture seeding is guarded by
// an exact isolated demo project, loopback checks, and empty collections.
// No actual delete operation occurs, even in this integration test.
if (process.env.RETENTION_REAL_EMULATOR_TEST === '1') {
 test('real isolated Firestore emulator: expired fixture projection and recursive references; data unchanged',async()=>{
  assert.equal(process.env.FIREBASE_PROJECT_ID,'demo-nsc-edu-006-retention-fixture');
  const { initEmulatorAdmin }=await import('./firebase-emulator-guard.mjs');
  const handles=initEmulatorAdmin({requireAuth:false,requireFirestore:true});
  try {
   const db=handles.db;
   const s0=await db.collection('sessions').limit(1).get();
   const j0=await db.collection('joinCodes').limit(1).get();
   assert.ok(s0.empty && j0.empty,'fixture database must be empty; refusing to seed otherwise');
   const data=new Map([
    ['sessions/'+sid,{sid,code:'111111',status:'FINISHED',expiresAt:now,syntheticFixture:true}],
    ['joinCodes/111111',{sessionId:sid,expiresAt:now,syntheticFixture:true}],
    ...descendants.map(path=>[path,{syntheticFixture:true,fixtureMarker:'SYNTHETIC-ONLY'}]),
    ['sessions/fixture-active',{sid:'fixture-active',code:'222222',status:'LOBBY',expiresAt:now+1,syntheticFixture:true}],
   ]);
   const batch=db.batch();
   for(const [path,body] of data)batch.create(db.doc(path),body);
   await batch.commit();
   const result=await previewEmulatorRetention({now});
   assert.equal(result.sessionsScanned,2);
   assert.equal(result.sessionClassification.eligible,1);
   assert.equal(result.sessionClassification.active,1);
   assert.equal(result.totalCandidateReferences,9);
   assert.equal(result.writes,0);assert.equal(result.deletes,0);
   for(const [path,body] of data){const snap=await db.doc(path).get();assert.ok(snap.exists);assert.deepEqual(snap.data(),body);}
  } finally {await handles.close();}
 });
}
