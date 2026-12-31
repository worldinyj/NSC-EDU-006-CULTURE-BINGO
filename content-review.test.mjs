import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalHash, reviewHash, validateCatalog, stageDraft, newestDraftPacks, reviewRequest, signReviewRequest, reviewCatalog, publishedCatalog, readJsonFile, allowedHosts } from './content-review.mjs';
import { loadPacks, createServer } from './server.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { InMemoryFirestoreDouble } from './test-firestore-double.mjs';
const base=readJsonFile(new URL('./content-bundle.json',import.meta.url));
const next=()=>({...structuredClone(base.packs[0]),version:2,title:'가상 교육 사례 v2'});
const date='2026-12-31T01:00:00.000Z';
function fixture(){
 const reviewer=generateKeyPairSync('ed25519'),publisher=generateKeyPairSync('ed25519');
 const trust=[{keyId:'synthetic-reviewer',role:'reviewer',publicKeyPem:reviewer.publicKey.export({type:'spki',format:'pem'})},{keyId:'synthetic-publisher',role:'publisher',publicKeyPem:publisher.publicKey.export({type:'spki',format:'pem'})}];
 const bundle=stageDraft(base,next()),id=base.packs[0].packId;
 const event=(v,act,k,at=date)=>signReviewRequest(reviewRequest(bundle,id,v,act,k,'가상 승인 테스트 전용',at),k==='synthetic-reviewer'?reviewer.privateKey:publisher.privateKey);
 return {reviewer,publisher,trust,bundle,id,event};
}
test('five original packs remain draft, canonical hash independent of object key order, no self-publication',()=>{
 assert.equal(validateCatalog(base).packs.length,5);
 const reversed=Object.fromEntries(Object.entries(base.packs[0]).reverse());
 assert.equal(canonicalHash(reversed),canonicalHash(base.packs[0]));
 assert.deepEqual(publishedCatalog(base,[],[]),[]);
 assert.ok(reviewCatalog(base,[],[]).every(p=>p.status==='draft'));
 const bad=structuredClone(base);bad.packs[0].status='published';
 assert.throws(()=>validateCatalog(bad),/draft header/);
 const wrong=structuredClone(base);wrong.packs.push(structuredClone(wrong.packs[0]));
 assert.throws(()=>validateCatalog(wrong),/duplicate immutable version/);
});
test('append-only staging preserves prior version, exact repeat idempotent, mutation and skipped revision rejected',()=>{
 const p=next(),b=stageDraft(base,p);
 assert.equal(b.packs.length,6);assert.equal(base.packs.length,5);
 assert.deepEqual(stageDraft(b,structuredClone(p)),b);
 assert.throws(()=>stageDraft(b,{...p,title:'다른 가상 문구'}),/immutable/);
 assert.throws(()=>stageDraft(base,{...p,version:3}),/next integer/);
 const gap=structuredClone(b);gap.packs=gap.packs.filter(x=>x.packId!==p.packId||x.version!==1);assert.throws(()=>validateCatalog(gap),/contiguous/);
 assert.equal(newestDraftPacks(b).find(x=>x.packId===p.packId).version,2);
 assert.equal(newestDraftPacks(base).find(x=>x.packId===p.packId).version,1);
 const changedFramework=structuredClone(base);changedFramework.framework.principles[0].title+=' (가상 테스트)';
 assert.notEqual(reviewHash(base,base.packs[0]),reviewHash(changedFramework,changedFramework.packs[0]));
});
test('strict fictional source intake rejects malformed, unsafe or missing public provenance',()=>{
 for(const mutate of [
  p=>p.version=1.5,p=>p.frameworkVersion='unknown',p=>p.extra='internal note',
  p=>p.tiles[0].label='<script>bad</script>',p=>p.tiles[0].attributeRefs=['XX9'],
  p=>p.rounds[0].scenarioType='opis_derived',p=>p.sourceType='opis_derived',
  p=>p.audience=['all','employee'],p=>p.rounds[0].acceptedTileIds=['B99'],
 ]){let b=structuredClone(base);mutate(b.packs[0]);assert.throws(()=>validateCatalog(b));}
 const b=structuredClone(base);
 const p=b.packs[0];p.sourceType='mixed';p.rounds[0].opisSources=[{eventId:'SYNTHETIC-ONLY',documentTitle:'가상 출처 메타데이터 검사',documentType:'incident_report',pageRef:'가상 1쪽',url:'https://reports.example.invalid/fictional'}];
 assert.throws(()=>validateCatalog(b),/public report provenance/);
 const hosts=allowedHosts('reports.example.invalid');assert.equal(validateCatalog(b,{sourceHosts:hosts}).packs.length,5);
 p.rounds[0].opisSources[0].url='https://reports.example.invalid@private.example.invalid/x';assert.throws(()=>validateCatalog(b,{sourceHosts:hosts}));
 p.rounds[0].opisSources[0].url='https://reports.example.invalid/fictional?access_token=synthetic';assert.throws(()=>validateCatalog(b,{sourceHosts:hosts}));
 assert.throws(()=>allowedHosts('127.0.0.1'));
});
test('separate trusted review and publisher signatures bind exact version; retired latest does not fall back',()=>{
 const f=fixture(),{bundle,trust,event,id}=f;
 const review=event(2,'review','synthetic-reviewer'),publish=event(2,'publish','synthetic-publisher');
 assert.equal(reviewCatalog(bundle,[review],trust).find(p=>p.version===2).status,'reviewed');
 assert.deepEqual(publishedCatalog(bundle,[review],trust),[]);
 assert.equal(publishedCatalog(bundle,[review,publish],trust)[0].version,2);
 assert.throws(()=>reviewCatalog(bundle,[publish],trust),/publication requires/);
 assert.throws(()=>reviewCatalog(bundle,[review,{...publish,note:'tampered'}],trust),/tampered signature/);
 assert.throws(()=>reviewCatalog(bundle,[review,publish],trust.slice(0,1)),/untrusted/);
 assert.throws(()=>reviewCatalog(bundle,[review,review],trust),/review role\/state/);
 assert.throws(()=>reviewCatalog(bundle,[event(2,'review','synthetic-publisher')],trust),/review role\/state/);
 assert.throws(()=>reviewCatalog(bundle,[review,event(2,'publish','synthetic-reviewer')],trust),/publication requires/);
 const tampered=structuredClone(bundle);tampered.packs.find(p=>p.version===2).title+=' 가상변경';
 assert.throws(()=>reviewCatalog(tampered,[review],trust),/version\/hash mismatch/);
 const oneKey=[trust[0],{...trust[1],publicKeyPem:trust[0].publicKeyPem}];
 assert.throws(()=>reviewCatalog(bundle,[],oneKey),/duplicate key material/);
 const history=[event(1,'review','synthetic-reviewer'),event(1,'publish','synthetic-publisher'),review,publish,event(2,'retire','synthetic-publisher')];
 assert.equal(reviewCatalog(bundle,history,trust).find(p=>p.packId===id&&p.version===2).status,'retired');
 assert.deepEqual(publishedCatalog(bundle,history,trust),[]);
});
test('real HTTP development intake loads latest stage, rejects stale version and freezes existing session on restart',async t=>{
 const temp=mkdtempSync(join(tmpdir(),'nsc-review-'));t.after(()=>rmSync(temp,{recursive:true,force:true}));
 const archive=join(temp,'staged.json');writeFileSync(archive,JSON.stringify(stageDraft(base,next())));
 const staged=loadPacks({bundlePath:archive});
 assert.equal(staged.find(p=>p.packId===base.packs[0].packId).version,2);
 const snapshot=join(temp,'local.json');
 const hostKey='synthetic-test-host';
 const boot=async packs=>{
  const {server}=createServer({hostKey,packs,dataFile:snapshot});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const req=async(path,method='GET',data,token)=>{
   const res=await fetch('http://127.0.0.1:'+server.address().port+'/api/v1'+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{})},...(data!==undefined?{body:JSON.stringify(data)}:{})});
   return {status:res.status,data:await res.json()};
  };
  return {server,req,close:()=>new Promise(r=>server.close(r))};
 };
 let a=await boot(loadPacks());t.after(()=>a.server.listening?a.close():undefined);
 const login=await a.req('/auth/host','POST',{key:hostKey});assert.equal(login.status,200);
 const token=login.data.token,packId=base.packs[0].packId;
 const old=await a.req('/sessions','POST',{packId,packVersion:1,roundCount:5},token);assert.equal(old.status,201);assert.equal(old.data.pack.version,1);
 await a.close();a=await boot(staged);
 const preserved=await a.req('/sessions/'+old.data.sid+'/state','GET',undefined,token);assert.equal(preserved.data.pack.version,1);
 const stale=await a.req('/sessions','POST',{packId,packVersion:1,roundCount:5},token);assert.equal(stale.status,409);assert.equal(stale.data.error.code,'PACK_VERSION_CHANGED');
 const fresh=await a.req('/sessions','POST',{packId,packVersion:2,roundCount:5},token);assert.equal(fresh.status,201);assert.equal(fresh.data.pack.version,2);assert.equal(fresh.data.pack.draft,true);
 const list=await a.req('/packs','GET',undefined,token);assert.equal(list.data.find(p=>p.id===packId).version,2);assert.equal(list.data.find(p=>p.id===packId).rounds,undefined);
});
test('Firestore adapter freezes earlier pack while new repository offers new draft version',async()=>{
 const db=new InMemoryFirestoreDouble(),packId=base.packs[0].packId;
 const a=new FirestoreGameRepository({db,packs:newestDraftPacks(base)});
 const s=await a.createSession('host',{packId,packVersion:1,roundCount:5});
 const b=new FirestoreGameRepository({db,packs:newestDraftPacks(stageDraft(base,next()))});
 assert.equal((await b.getPublicState(s.sid,'host')).pack.version,1);
 await assert.rejects(b.createSession('host',{packId,packVersion:1,roundCount:5}),{code:'PACK_VERSION_CHANGED'});
 assert.equal((await b.createSession('host',{packId,packVersion:2,roundCount:5})).pack.version,2);
});

test('CLI staged JSON to detached signed review and publish, no source overwrite, synthetic keys only',t=>{
 const dir=mkdtempSync(join(tmpdir(),'nsc-review-cli-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const paths=Object.fromEntries(['base','candidate','staged','review','publication','reviewed','published','trust','events','reviewKey','publishKey'].map(n=>[n,join(dir,n+'.json')]));
 const f=fixture(),id=base.packs[0].packId;
 writeFileSync(paths.base,JSON.stringify(base));writeFileSync(paths.candidate,JSON.stringify(next()));
 const original=readFileSync(paths.base,'utf8');
 const cli=(...args)=>spawnSync(process.execPath,['content-review.mjs',...args],{encoding:'utf8',env:{...process.env,CONTENT_PUBLIC_SOURCE_HOSTS:''}});
 const good=(...args)=>{let r=cli(...args);assert.equal(r.status,0,r.stderr);return r.stdout;};
 good('stage',paths.base,paths.candidate,paths.staged);
 assert.equal(readFileSync(paths.base,'utf8'),original);
 assert.notEqual(cli('stage',paths.base,paths.candidate,paths.staged).status,0);
 const valid=JSON.parse(good('validate',paths.staged));assert.equal(valid.versions.length,6);assert.ok(valid.versions.every(p=>p.status==='draft'));
 writeFileSync(paths.reviewKey,f.reviewer.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 writeFileSync(paths.publishKey,f.publisher.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
 good('request',paths.staged,id,'2','review','synthetic-reviewer','가상 테스트',paths.review);
 good('sign',paths.review,paths.reviewKey,paths.reviewed);
 good('request',paths.staged,id,'2','publish','synthetic-publisher','가상 테스트',paths.publication);
 good('sign',paths.publication,paths.publishKey,paths.published);
 writeFileSync(paths.trust,JSON.stringify(f.trust));writeFileSync(paths.events,JSON.stringify([readJsonFile(paths.reviewed),readJsonFile(paths.published)]));
 const summary=JSON.parse(good('verify',paths.staged,paths.events,paths.trust));
 assert.equal(summary.runtime,'development-only');assert.equal(summary.published.length,1);assert.equal(summary.published[0].version,2);
 assert.ok(!JSON.stringify(summary).includes('PRIVATE KEY'));
});

// Opt-in isolated real Firestore Emulator only. No real content is approved,
// no external cloud resources are used, and no existing fixture is overwritten.
if(process.env.CONTENT_REAL_EMULATOR_TEST==='1'){
 test('actual isolated Firestore emulator retains old session snapshot and rejects stale version',async()=>{
  assert.equal(process.env.FIREBASE_PROJECT_ID,'demo-nsc-edu-006-content-fixture');
  const {initEmulatorAdmin}=await import('./firebase-emulator-guard.mjs');
  const admin=initEmulatorAdmin({requireAuth:false,requireFirestore:true});
  try{
   assert.ok((await admin.db.collection('sessions').limit(1).get()).empty);
   assert.ok((await admin.db.collection('joinCodes').limit(1).get()).empty);
   const packId=base.packs[0].packId;
   const a=new FirestoreGameRepository({db:admin.db,packs:newestDraftPacks(base)});
   const s=await a.createSession('synthetic-host',{packId,packVersion:1,roundCount:5});
   const b=new FirestoreGameRepository({db:admin.db,packs:newestDraftPacks(stageDraft(base,next()))});
   await assert.rejects(b.createSession('synthetic-host',{packId,packVersion:1,roundCount:5}),{code:'PACK_VERSION_CHANGED'});
   const fresh=await b.createSession('synthetic-host',{packId,packVersion:2,roundCount:5});
   const old=await b.getPublicState(s.sid,'synthetic-host');
   assert.equal(old.pack.version,1);assert.equal(fresh.pack.version,2);assert.equal(fresh.pack.draft,true);
   const oldPrivate=await admin.db.collection('sessions').doc(s.sid).collection('private').doc('content').get();
   assert.equal(oldPrivate.data().pack.version,1);
   const freshPrivate=await admin.db.collection('sessions').doc(fresh.sid).collection('private').doc('content').get();
   assert.equal(freshPrivate.data().pack.version,2);
   assert.equal(freshPrivate.data().pack.status,'draft');
  }finally{await admin.close();}
 });
}
