import test from 'node:test';import assert from 'node:assert/strict';import {createServer} from './server.mjs';
test('HTTP real 100-client round, duplicate, privacy, eight rounds and practice',async t=>{
 let now=100000;const {server,game}=createServer({hostKey:'test-host-key-001',clock:()=>now});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>new Promise(r=>server.close(r)));const base='http://127.0.0.1:'+server.address().port+'/api/v1';
 async function req(path,method='GET',b,token){let headers={};if(token)headers.Authorization='Bearer '+token;if(b!==undefined)headers['Content-Type']='application/json';let r=await fetch(base+path,{method,headers,...(b!==undefined?{body:JSON.stringify(b)}:{})});let x=await r.json();return {status:r.status,x};}
 const actor=(await req('/auth/host','POST',{key:'test-host-key-001'})).x.token;
 assert.equal((await req('/auth/host','POST',{key:'wrong'})).status,401);
 const packs=await req('/packs','GET',undefined,actor);assert.equal(packs.x.length,5);
 let create=await req('/sessions','POST',{packId:'BINGO-DEMO-001',roundCount:8,durationSec:10,manualClose:false},actor);assert.equal(create.status,201);let sid=create.x.sid;let code=create.x.code;
 const prefix='/sessions/'+sid;const clients=await Promise.all(Array.from({length:100},async()=>{const a=await req('/auth/guest','POST',{});assert.equal(a.status,200);const j=await req('/sessions/join','POST',{code},a.x.token);assert.equal(j.status,200);assert.equal(new Set(j.x.me.board.map(v=>v.id)).size,9);return a.x.token;}));
 const outsider=(await req('/auth/guest','POST',{})).x.token;assert.equal((await req(prefix+'/state','GET',undefined,outsider)).status,403);assert.equal((await req('/sessions/join','POST',{code},outsider)).status,409);
 let st=()=>req(prefix+'/state','GET',undefined,actor);
 let cmd=async(action,token=actor)=>{let v=(await st()).x;return req(prefix+'/command','POST',{action,expectedRevision:v.revision,roundId:v.round?.rid},token);};
 assert.equal((await cmd('start')).status,200);assert.equal((await cmd('close',clients[0])).status,403);
 let current=(await st()).x;assert.equal(current.participants,100);assert.equal(current.round.reveal,undefined);
 let publicGuest=(await req(prefix+'/state','GET',undefined,clients[0])).x;assert.equal(publicGuest.round.reveal,undefined);assert.equal(publicGuest.me.marked.length,0);
 const dest=prefix+'/rounds/'+current.round.rid+'/submit';const start=performance.now();
 let lat=[];const outcomes=await Promise.all(clients.map(async(guest,i)=>{const tt=performance.now();const r=await req(dest,'POST',{type:'select',tileId:'B01',idempotencyKey:'test-submit-'+i},guest);lat.push(performance.now()-tt);return r;}));
 assert.ok(outcomes.every(o=>o.status===200));assert.equal(outcomes.length,100);
 let replay=await req(dest,'POST',{type:'select',tileId:'B01',idempotencyKey:'test-submit-0'},clients[0]);assert.equal(replay.status,200);assert.equal((await req(dest,'POST',{type:'select',tileId:'B08',idempotencyKey:'otheround-key-0'},clients[0])).status,409);
 assert.equal((await st()).x.round.submittedCount,100);now+=10000;assert.equal((await st()).x.phase,'ROUND_CLOSED');assert.equal((await st()).x.round.reveal,undefined);
 assert.equal((await cmd('reveal')).status,200);
 let revealed=(await st()).x;assert.equal(revealed.round.reveal.aggregate.submitted,100);assert.equal(revealed.round.reveal.aggregate.privacySuppressed,true);assert.equal(revealed.round.reveal.aggregate.counts,undefined);
 let after=(await req(prefix+'/state','GET',undefined,clients[0])).x;assert.deepEqual(after.me.marked,['B01']);
 lat.sort((a,b)=>a-b);t.diagnostic('100 independent HTTP guests submitted 100/100; unique='+game.get(sid).rounds[0].submissions.size+'; elapsed='+Math.round(performance.now()-start)+'ms; p95 submission='+Math.round(lat[Math.ceil(lat.length*.95)-1])+'ms (local loopback, simulated clock).');
 // Exercise full session hidden/closed/revealed, pass and selection across rounds.
 for(let i=1;i<8;i++){assert.equal((await cmd('next')).status,200);let r=(await st()).x.round;let q=game.get(sid).pack.rounds[i];let own=(await req(prefix+'/state','GET',undefined,clients[0])).x.me;let tile=q.acceptedTileIds.find(x=>!own.marked.includes(x));let b=tile?{type:'select',tileId:tile,idempotencyKey:'round-key-'+i}:{type:'pass',tileId:null,idempotencyKey:'round-key-'+i};assert.equal((await req(prefix+'/rounds/'+r.rid+'/submit','POST',b,clients[0])).status,200);assert.equal((await cmd('close')).status,200);assert.equal((await cmd('reveal')).status,200);}
 assert.equal((await cmd('finish')).status,200);let final=(await req(prefix+'/state','GET',undefined,clients[0])).x;assert.equal(final.phase,'FINISHED');assert.ok(final.me.marked.length>=6);
 assert.equal((await req(prefix+'/practice','PUT',{tileId:'B01'},clients[0])).status,200);
 const qrRes=await fetch(base+prefix+'/qr',{headers:{Authorization:'Bearer '+actor}});if(qrRes.status===200){const svg=await qrRes.text();assert.match(svg,/<svg/);t.diagnostic('QR server generated SVG via ReportLab (visual camera scan not verified).');}else{assert.equal(qrRes.status,503);t.diagnostic('Optional QR library unavailable; link/code fallback.');}
 const html=await fetch(base.replace('/api/v1','')+'/join?code='+code);assert.equal(html.status,200);assert.match(await html.text(),/CULTURE BINGO/);assert.equal((await fetch(base.replace('/api/v1','')+'/content/bingo/packs/demo-v1.json')).status,404);
});
