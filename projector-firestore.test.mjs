import {test} from 'node:test';
import assert from 'node:assert/strict';
import {InMemoryFirestoreDouble} from './test-firestore-double.mjs';
import {FirestoreGameRepository} from './firestore-repository.mjs';
import {createFirebaseAuthVerifier} from './firebase-auth-adapter.mjs';
import {createServer,loadPacks} from './server.mjs';
// Firebase mode projector capability, verified with the in-memory Firestore double
// (NOT the real Firestore Emulator or Rules engine; that run stays not_run here).
const FORBIDDEN_KEYS=new Set(['me','board','marked','receipt','owner','ownerUid','actor','players','submissions','idempotencyKey','token','projectorToken','name','practice','email','uid']);
function keysDeep(x,out=new Set()){if(Array.isArray(x))x.forEach(v=>keysDeep(v,out));else if(x&&typeof x==='object')for(const [k,v] of Object.entries(x)){out.add(k);keysDeep(v,out);}return out;}
test('Firebase mode projector capability: hashed storage, shared across server instances, read-only, revocable',async t=>{
 const db=new InMemoryFirestoreDouble();let now=500000;const packs=loadPacks();
 const tokens=new Map([['tok-host',{uid:'uid-host',email:'host@demo.invalid',firebase:{sign_in_provider:'google.com'}}],['tok-host-b',{uid:'uid-host-b',email:'hostb@demo.invalid',firebase:{sign_in_provider:'google.com'}}]]);
 for(let i=0;i<12;i++)tokens.set('tok-g'+i,{uid:'uid-g'+i,firebase:{sign_in_provider:'anonymous'}});
 const auth={async verifyIdToken(tok){const d=tokens.get(tok);if(!d)throw Error('bad');return d;}};
 const boot=async()=>{const repo=new FirestoreGameRepository({db,packs,clock:()=>now});await repo.setInstructorAllowlist('uid-host',{enabled:true});await repo.setInstructorAllowlist('uid-host-b',{enabled:true});
  const verifyBearerToken=createFirebaseAuthVerifier({auth,isInstructorAllowed:uid=>repo.isInstructorAllowed(uid)});
  const {server}=createServer({baseUrl:'https://emu-test.example',clock:()=>now,packs,previewDemoMode:false,emulatorAdapter:{projectId:'demo-nsc-edu-006',verifyBearerToken,repo}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));return 'http://127.0.0.1:'+server.address().port+'/api/v1';};
 const A=await boot(),B=await boot(); // two server instances sharing one Firestore
 const call=async(base,p,{method='GET',tok,data}={})=>{const r=await fetch(base+p,{method,headers:{...(tok?{authorization:'Bearer '+tok}:{}),...(method!=='GET'?{'content-type':'application/json'}:{})},...(method!=='GET'?{body:JSON.stringify(data??{})}:{})});const ct=r.headers.get('content-type')||'';return {status:r.status,x:ct.includes('json')?await r.json():null,ct};};
 const s=(await call(A,'/sessions',{method:'POST',tok:'tok-host',data:{packId:'BINGO-DEMO-001',durationSec:10}})).x;
 for(let i=0;i<12;i++)assert.equal((await call(A,'/sessions/join',{method:'POST',tok:'tok-g'+i,data:{code:s.code}})).status,200);
 assert.equal((await call(A,'/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-g0'})).status,403);
 assert.equal((await call(A,'/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host-b'})).status,403,'another instructor cannot issue');
 const issued=await call(A,'/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host'});assert.equal(issued.status,201);const pt=issued.x.projectorToken;
 // Raw token is never stored; only its SHA-256 hash is a document id.
 const capDocs=[...db.docs.keys()].filter(k=>k.startsWith('projectorCapabilities/'));assert.equal(capDocs.length,1);
 assert.ok(!JSON.stringify([...db.docs.entries()]).includes(pt));assert.match(capDocs[0],/^projectorCapabilities\/[a-f0-9]{64}$/);
 // Instance B reads what instance A issued.
 const lobby=(await call(B,'/projector/state',{tok:pt})).x;
 assert.equal(lobby.role,'projector');assert.equal(lobby.code,s.code);assert.equal(lobby.joinUrl,'https://emu-test.example/join?code='+s.code);assert.equal(lobby.participants,12);
 for(const k of keysDeep(lobby))assert.ok(!FORBIDDEN_KEYS.has(k),'leaks '+k);assert.doesNotMatch(JSON.stringify(lobby),new RegExp(s.sid+'|uid-'));
 assert.equal((await call(B,'/projector/qr?format=svg',{tok:pt})).status,200);
 // A projector token is not a Firebase ID token and opens nothing else.
 for(const [p,method] of [['/packs','GET'],['/sessions','GET'],['/sessions/'+s.sid+'/state','GET'],['/sessions/'+s.sid+'/command','POST'],['/sessions/'+s.sid+'/projector','POST']])
  assert.equal((await call(A,p,{method,tok:pt,data:{action:'start'}})).status,401,method+' '+p);
 assert.equal((await call(A,'/projector/state',{tok:'tok-host'})).status,401,'a Firebase token is not a projector capability');
 // Round: counts only, reveal only after the instructor reveals.
 let hs=(await call(A,'/sessions/'+s.sid+'/command',{method:'POST',tok:'tok-host',data:{action:'start',expectedRevision:s.revision}})).x;const rid=hs.round.rid;
 for(let i=0;i<12;i++){assert.equal((await call(A,'/sessions/'+s.sid+'/rounds/'+rid+'/submit',{method:'POST',tok:'tok-g'+i,data:{type:'select',tileId:i<9?'B01':'B08',idempotencyKey:'fs-projector-'+i}})).status,200);}
 const open=(await call(B,'/projector/state',{tok:pt})).x;assert.equal(open.code,'');assert.equal(open.round.submittedCount,12);assert.equal(open.round.reveal,undefined);assert.notEqual(open.round.rid,rid);
 assert.equal((await call(B,'/projector/qr',{tok:pt})).status,409);
 hs=(await call(A,'/sessions/'+s.sid+'/command',{method:'POST',tok:'tok-host',data:{action:'close',expectedRevision:hs.revision,roundId:rid}})).x;
 assert.equal((await call(B,'/projector/state',{tok:pt})).x.round.reveal,undefined);
 hs=(await call(A,'/sessions/'+s.sid+'/command',{method:'POST',tok:'tok-host',data:{action:'reveal',expectedRevision:hs.revision,roundId:rid}})).x;
 const rev=(await call(B,'/projector/state',{tok:pt})).x;assert.deepEqual(rev.round.reveal.aggregate,{submitted:12,pass:0,absent:0,counts:{B01:9,B08:3},suppressed:false});
 for(const k of keysDeep(rev))assert.ok(!FORBIDDEN_KEYS.has(k),'leaks '+k);
 // Revoke on B, refused on A at once; cap of 3 live links; expiry.
 assert.equal((await call(B,'/sessions/'+s.sid+'/projector/revoke',{method:'POST',tok:'tok-host'})).x.revoked,1);
 assert.equal((await call(A,'/projector/state',{tok:pt})).status,401);
 const links=[];for(let i=0;i<4;i++){now+=1000;links.push((await call(A,'/sessions/'+s.sid+'/projector',{method:'POST',tok:'tok-host'})).x.projectorToken);}
 assert.equal((await call(B,'/projector/state',{tok:links[0]})).status,401);for(const l of links.slice(1))assert.equal((await call(B,'/projector/state',{tok:l})).status,200);
 now+=4*60*60*1000+1;assert.equal((await call(B,'/projector/state',{tok:links[3]})).status,401);
});
