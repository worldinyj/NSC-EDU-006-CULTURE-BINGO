import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,loadPacks} from './server.mjs';
import {InMemoryFirestoreDouble} from './test-firestore-double.mjs';
import {FirestoreGameRepository} from './firestore-repository.mjs';
import {createFirebaseAuthVerifier} from './firebase-auth-adapter.mjs';
// 6-digit projector pairing codes: single use, 10 minutes, rate limited. Synthetic data only.
async function start(t,opts){const out=createServer(opts);await new Promise(r=>out.server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>out.server.close(r)));return 'http://127.0.0.1:'+out.server.address().port+'/api/v1';}
const mk=base=>async(p,{method='GET',tok,data}={})=>{const r=await fetch(base+p,{method,headers:{...(tok?{authorization:'Bearer '+tok}:{}),...(method!=='GET'?{'content-type':'application/json',origin:base.replace('/api/v1','')}:{})},...(method!=='GET'?{body:JSON.stringify(data??{})}:{})});const ct=r.headers.get('content-type')||'';return {status:r.status,x:ct.includes('json')?await r.json():null};};
test('local mode: pair code joins a projector once, expires, is rate limited and dies on revoke',async t=>{
 let now=2000000;const base=await start(t,{hostKey:'pair-host-key-0001',clock:()=>now});const call=mk(base);
 const host=(await call('/auth/host',{method:'POST',data:{key:'pair-host-key-0001'}})).x.token;
 const s=(await call('/sessions',{method:'POST',tok:host,data:{packId:'BINGO-DEMO-001'}})).x;
 const issued=(await call('/sessions/'+s.sid+'/projector',{method:'POST',tok:host})).x;assert.match(issued.pairCode,/^\d{6}$/);assert.equal(issued.pairExpiresAt,now+600000);
 assert.equal((await call('/projector/pair',{method:'POST',data:{code:'12345'}})).status,400);
 const wrong=String((Number(issued.pairCode)+1)%1000000).padStart(6,'0');assert.equal((await call('/projector/pair',{method:'POST',data:{code:wrong}})).status,404);
 const paired=await call('/projector/pair',{method:'POST',data:{code:issued.pairCode}});assert.equal(paired.status,201);assert.match(paired.x.projectorToken,/^[A-Za-z0-9_-]{43}$/);
 assert.equal(JSON.stringify(paired.x).includes(s.sid),false);
 assert.equal((await call('/projector/state',{tok:paired.x.projectorToken})).x.role,'projector');
 assert.equal((await call('/projector/pair',{method:'POST',data:{code:issued.pairCode}})).status,404,'single use');
 // A newer code replaces the older unused one; codes expire after 10 minutes.
 const a=(await call('/sessions/'+s.sid+'/projector',{method:'POST',tok:host})).x.pairCode;const b=(await call('/sessions/'+s.sid+'/projector',{method:'POST',tok:host})).x.pairCode;
 if(a!==b)assert.equal((await call('/projector/pair',{method:'POST',data:{code:a}})).status,404);
 now+=600001;assert.equal((await call('/projector/pair',{method:'POST',data:{code:b}})).status,404,'expired');
 // Revoke removes pending codes too.
 const c=(await call('/sessions/'+s.sid+'/projector',{method:'POST',tok:host})).x.pairCode;await call('/sessions/'+s.sid+'/projector/revoke',{method:'POST',tok:host});
 assert.equal((await call('/projector/pair',{method:'POST',data:{code:c}})).status,404);
 // At most 10 guesses a minute from one address.
 let limited=false;for(let i=0;i<12;i++){const r=await call('/projector/pair',{method:'POST',data:{code:String(i).padStart(6,'0')}});if(r.status===429){limited=true;break;}}
 assert.ok(limited,'pairing attempts are rate limited');
});
test('preview mode (AI Studio demo): pair code gives a separate read-only projector with no identities',async t=>{
 let now=3000000;const base=await start(t,{previewDemoMode:true,clock:()=>now});const call=mk(base);
 const a=(await call('/preview/start',{method:'POST'})).x;const sid=a.hostState.sid;
 const issued=(await call('/preview/sessions/'+sid+'/projector',{method:'POST',tok:a.token})).x;assert.match(issued.pairCode,/^\d{6}$/);assert.equal(issued.previewOnly,true);
 const paired=await call('/preview/projector/pair',{method:'POST',data:{code:issued.pairCode}});assert.equal(paired.status,201);const pt=paired.x.projectorToken;
 const st=(await call('/preview/projector/state',{tok:pt})).x;
 assert.equal(st.role,'projector');assert.equal(st.previewOnly,true);assert.equal(st.code,'DEMO00');assert.equal(st.participants,6);
 assert.doesNotMatch(JSON.stringify(st),/미리보기 체험자|모의 참여자|preview-host|preview-guest|preview-bot/);assert.equal(st.me,undefined);
 // The projector token opens nothing else in the preview API.
 for(const [p,method] of [['/preview/sessions/'+sid+'/state','GET'],['/preview/sessions/'+sid+'/command','POST'],['/preview/sessions','POST'],['/preview/sessions/'+sid+'/projector','POST']])assert.equal((await call(p,{method,tok:pt,data:{action:'start'}})).status,401,method+' '+p);
 // Round state: live count, no answer until reveal.
 const opened=(await call('/preview/sessions/'+sid+'/command',{method:'POST',tok:a.token,data:{action:'start',expectedRevision:a.hostState.revision}})).x.hostState;
 const live=(await call('/preview/projector/state',{tok:pt})).x;assert.equal(live.phase,'ROUND_OPEN');assert.equal(live.code,'');assert.equal(live.round.reveal,undefined);assert.notEqual(live.round.rid,opened.round.rid);
 // Revoke and logout end it.
 assert.equal((await call('/preview/sessions/'+sid+'/projector/revoke',{method:'POST',tok:a.token})).x.revoked,2); // link token + paired token
 assert.equal((await call('/preview/projector/state',{tok:pt})).status,401);
 const again=(await call('/preview/sessions/'+sid+'/projector',{method:'POST',tok:a.token})).x;
 await call('/preview/logout',{method:'POST',tok:a.token});
 assert.equal((await call('/preview/projector/state',{tok:again.projectorToken})).status,401);
 assert.equal((await call('/preview/projector/pair',{method:'POST',data:{code:again.pairCode}})).status,404);
});
test('Firebase mode: pair code stored hashed, redeemed once across two server instances',async t=>{
 const db=new InMemoryFirestoreDouble();let now=4000000;const packs=loadPacks();
 const tokens=new Map([['tok-host',{uid:'uid-host',email:'h@demo.invalid',firebase:{sign_in_provider:'google.com'}}]]);
 const auth={async verifyIdToken(tok){const d=tokens.get(tok);if(!d)throw Error('bad');return d;}};
 const boot=async()=>{const repo=new FirestoreGameRepository({db,packs,clock:()=>now});await repo.setInstructorAllowlist('uid-host',{enabled:true});
  const verifyBearerToken=createFirebaseAuthVerifier({auth,isInstructorAllowed:uid=>repo.isInstructorAllowed(uid)});
  return start(t,{baseUrl:'https://emu-test.example',clock:()=>now,packs,previewDemoMode:false,emulatorAdapter:{projectId:'demo-nsc-edu-006',verifyBearerToken,repo}});};
 const A=mk(await boot()),B=mk(await boot());
 const s=(await A('/sessions',{method:'POST',tok:'tok-host',data:{packId:'BINGO-DEMO-001'}})).x;
 const issued=(await A('/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host'})).x;assert.match(issued.pairCode,/^\d{6}$/);
 assert.ok(![...db.docs.keys()].some(k=>k.includes(issued.pairCode)),'raw code is not a document id');
 assert.ok(!JSON.stringify([...db.docs.values()]).includes('"'+issued.pairCode+'"'),'raw code not stored');
 const paired=await B('/projector/pair',{method:'POST',data:{code:issued.pairCode}});assert.equal(paired.status,201);
 assert.equal((await A('/projector/state',{tok:paired.x.projectorToken})).x.role,'projector');
 assert.equal((await A('/projector/pair',{method:'POST',data:{code:issued.pairCode}})).status,404,'single use across instances');
 const c=(await A('/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host'})).x.pairCode;now+=600001;
 assert.equal((await B('/projector/pair',{method:'POST',data:{code:c}})).status,404,'expired');
 const d=(await A('/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host'})).x.pairCode;await B('/sessions/'+s.sid+'/projector/revoke',{method:'POST',tok:'tok-host'});
 assert.equal((await A('/projector/pair',{method:'POST',data:{code:d}})).status,404,'revoked');
});
