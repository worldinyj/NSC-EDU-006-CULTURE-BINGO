import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from './server.mjs';
// Separate read-only projector capability (local memory mode). Synthetic guests only.
const FORBIDDEN_KEYS=new Set(['me','board','marked','receipt','receipts','owner','actor','players','submissions','key','idempotencyKey','token','projectorToken','tokenHash','name','practice']);
function keysDeep(x,out=new Set()){if(Array.isArray(x))x.forEach(v=>keysDeep(v,out));else if(x&&typeof x==='object')for(const [k,v] of Object.entries(x)){out.add(k);keysDeep(v,out);}return out;}
test('projector capability: read-only, one session, no identities or answers before reveal',async t=>{
 let now=1000000;const {server}=createServer({hostKey:'projector-host-key-01',clock:()=>now});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const base='http://127.0.0.1:'+server.address().port;
 const call=async(path,{method='GET',token,data}={})=>{const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(method!=='GET'?{'content-type':'application/json',origin:base}:{})},...(method!=='GET'?{body:JSON.stringify(data??{})}:{})});const ct=r.headers.get('content-type')||'';return {status:r.status,x:ct.includes('json')?await r.json():await r.arrayBuffer(),ct};};
 const host=(await call('/api/v1/auth/host',{method:'POST',data:{key:'projector-host-key-01'}})).x.token;
 const s=(await call('/api/v1/sessions',{method:'POST',token:host,data:{packId:'BINGO-DEMO-001',durationSec:10}})).x;
 const other=(await call('/api/v1/sessions',{method:'POST',token:host,data:{packId:'BINGO-DEMO-001',durationSec:10}})).x;
 const guests=[];for(let i=0;i<12;i++){const g=(await call('/api/v1/auth/guest',{method:'POST'})).x.token;assert.equal((await call('/api/v1/sessions/join',{method:'POST',token:g,data:{code:s.code}})).status,200);guests.push(g);}
 // Only the owner can issue; a guest cannot.
 assert.equal((await call('/api/v1/sessions/'+s.sid+'/projector',{method:'POST',token:guests[0]})).status,403);
 const issued=await call('/api/v1/sessions/'+s.sid+'/projector',{method:'POST',token:host});assert.equal(issued.status,201);
 assert.equal(issued.x.readOnly,true);assert.equal(issued.x.projectorPath,'/projector');const pt=issued.x.projectorToken;assert.match(pt,/^[A-Za-z0-9_-]{43}$/);
 const lobby=(await call('/api/v1/projector/state',{token:pt})).x;
 assert.equal(lobby.role,'projector');assert.equal(lobby.sid,'projector');assert.equal(lobby.code,s.code);assert.equal(lobby.participants,12);
 assert.equal(lobby.joinUrl,new URL('/join?code='+s.code,'http://127.0.0.1:3000').href);
 for(const k of keysDeep(lobby))assert.ok(!FORBIDDEN_KEYS.has(k),'projector lobby leaks '+k);
 assert.doesNotMatch(JSON.stringify(lobby),new RegExp(s.sid+'|local-instructor|초록별'));
 const qr=await call('/api/v1/projector/qr?format=svg',{token:pt});assert.equal(qr.status,200);assert.match(qr.ct,/image\/svg\+xml/);
 // Everything outside the projector view is refused for the projector token.
 for(const [path,method] of [['/api/v1/packs','GET'],['/api/v1/sessions','GET'],['/api/v1/sessions','POST'],['/api/v1/sessions/join','POST'],['/api/v1/sessions/'+s.sid+'/state','GET'],['/api/v1/sessions/'+s.sid+'/command','POST'],['/api/v1/sessions/'+s.sid+'/qr','GET'],['/api/v1/sessions/'+s.sid+'/projector','POST'],['/api/v1/sessions/'+s.sid+'/projector/revoke','POST'],['/api/v1/sessions/'+other.sid+'/state','GET']])
  assert.equal((await call(path,{method,token:pt,data:{code:s.code,action:'start',expectedRevision:s.revision}})).status,403,method+' '+path);
 // Guests and the host cannot use the projector endpoint with their own tokens.
 assert.equal((await call('/api/v1/projector/state',{token:guests[0]})).status,404);
 // Round: live count only; no answer, no per-person data, no distribution before reveal.
 let hs=(await call('/api/v1/sessions/'+s.sid+'/command',{method:'POST',token:host,data:{action:'start',expectedRevision:s.revision}})).x;const rid=hs.round.rid;
 for(let i=0;i<12;i++){const st=(await call('/api/v1/sessions/'+s.sid+'/state',{token:guests[i]})).x;const tile=i<9?'B01':'B08';assert.equal((await call('/api/v1/sessions/'+s.sid+'/rounds/'+rid+'/submit',{method:'POST',token:guests[i],data:{type:'select',tileId:st.me.board.find(b=>b.id===tile).id,idempotencyKey:'projector-sub-'+i}})).status,200);}
 const open=(await call('/api/v1/projector/state',{token:pt})).x;
 assert.equal(open.phase,'ROUND_OPEN');assert.equal(open.code,'');assert.equal(open.joinUrl,undefined);assert.equal(open.round.submittedCount,12);assert.equal(open.round.reveal,undefined);
 assert.notEqual(open.round.rid,rid,'real round id is not exposed');for(const k of keysDeep(open))assert.ok(!FORBIDDEN_KEYS.has(k),'projector round leaks '+k);
 assert.equal((await call('/api/v1/projector/qr',{token:pt})).status,409);
 hs=(await call('/api/v1/sessions/'+s.sid+'/command',{method:'POST',token:host,data:{action:'close',expectedRevision:hs.revision,roundId:rid}})).x;
 assert.equal((await call('/api/v1/projector/state',{token:pt})).x.round.reveal,undefined);
 hs=(await call('/api/v1/sessions/'+s.sid+'/command',{method:'POST',token:host,data:{action:'reveal',expectedRevision:hs.revision,roundId:rid}})).x;
 const rev=(await call('/api/v1/projector/state',{token:pt})).x;assert.ok(rev.round.reveal.explanation.length>0);
 assert.deepEqual(rev.round.reveal.aggregate,{submitted:12,pass:0,absent:0,counts:{B01:9,B08:3},suppressed:false}); // 12 picks, 2 rows, each >= 3: shown
 for(const k of keysDeep(rev))assert.ok(!FORBIDDEN_KEYS.has(k),'projector reveal leaks '+k);
 // Revocation by the host ends the capability at once.
 assert.equal((await call('/api/v1/sessions/'+s.sid+'/projector/revoke',{method:'POST',token:host})).x.revoked,1);
 assert.equal((await call('/api/v1/projector/state',{token:pt})).status,401);
 // At most 3 live projector links per session; the oldest is dropped.
 const links=[];for(let i=0;i<4;i++){now+=1000;links.push((await call('/api/v1/sessions/'+s.sid+'/projector',{method:'POST',token:host})).x.projectorToken);}
 assert.equal((await call('/api/v1/projector/state',{token:links[0]})).status,401);
 for(const l of links.slice(1))assert.equal((await call('/api/v1/projector/state',{token:l})).status,200);
 // Projector token expires with its time limit.
 now+=4*60*60*1000+1;assert.equal((await call('/api/v1/projector/state',{token:links[3]})).status,401);
});
