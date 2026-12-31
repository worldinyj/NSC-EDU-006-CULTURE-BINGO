import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createServer} from './server.mjs';import {SnapshotStore} from './snapshot-store.mjs';
test('durable snapshot restart, token hash, stable board, idempotency, host recovery and revoke',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bingo-durable-'));const dataFile=path.join(dir,'state.json');let now=1000,instance,base;
 async function start(){instance=createServer({hostKey:'persist-test-host-key',clock:()=>now,dataFile});await new Promise(r=>instance.server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+instance.server.address().port+'/api/v1';}
 async function stop(){if(instance?.server.listening)await new Promise(r=>instance.server.close(r));}
 t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true});});
 async function req(p,method='GET',b,token){let headers={};if(token)headers.Authorization='Bearer '+token;if(b!==undefined)headers['Content-Type']='application/json';const r=await fetch(base+p,{method,headers,...b!==undefined?{body:JSON.stringify(b)}:{}});return {status:r.status,x:await r.json()};}
 await start();const host=(await req('/auth/host','POST',{key:'persist-test-host-key'})).x.token;const guest=(await req('/auth/guest','POST',{})).x.token;
 const c=await req('/sessions','POST',{packId:'BINGO-DEMO-001',durationSec:10,roundCount:8},host);const sid=c.x.sid,p='/sessions/'+sid;const join=await req('/sessions/join','POST',{code:c.x.code},guest);
 assert.equal(join.status,200);const board=join.x.me.board;const st=await req(p+'/state','GET',undefined,host);
 const open=(await req(p+'/command','POST',{action:'start',expectedRevision:st.x.revision},host)).x;const rid=open.round.rid,submit=p+'/rounds/'+rid+'/submit';
 const payload={type:'select',tileId:'B01',idempotencyKey:'persist-submission-1'};assert.equal((await req(submit,'POST',payload,guest)).status,200);
 assert.throws(()=>new SnapshotStore(dataFile),/already in use/);
 const saved=fs.readFileSync(dataFile,'utf8');assert.ok(!saved.includes(host)&&!saved.includes(guest)&&!saved.includes('persist-test-host-key'));assert.equal(fs.statSync(dataFile).mode&0o777,0o600);
 await stop();now+=11000;await start();
 const restored=await req(p+'/state','GET',undefined,guest);assert.equal(restored.status,200);assert.equal(restored.x.phase,'ROUND_CLOSED');assert.deepEqual(restored.x.me.board,board);assert.equal(restored.x.me.receipt.tileId,'B01');assert.equal(restored.x.round.reveal,undefined);
 assert.equal((await req(submit,'POST',payload,guest)).status,200);assert.equal((await req(submit,'POST',{...payload,tileId:'B08',idempotencyKey:'other-request-1'},guest)).status,409);
 // A new instructor login can recover the local instructor's session; no guest can list or control it.
 const host2=(await req('/auth/host','POST',{key:'persist-test-host-key'})).x.token;const list=await req('/sessions','GET',undefined,host2);assert.ok(list.x.some(s=>s.sid===sid));assert.equal((await req('/sessions','GET',undefined,guest)).status,403);
 const rev=(await req(p+'/state','GET',undefined,host2)).x.revision;assert.equal((await req(p+'/command','POST',{action:'reveal',expectedRevision:rev,roundId:rid},host2)).status,200);
 assert.deepEqual((await req(p+'/state','GET',undefined,guest)).x.me.marked,['B01']);
 assert.equal((await req('/auth/logout','POST',{},host2)).status,200);assert.equal((await req(p+'/state','GET',undefined,host2)).status,401);
 await stop();await start();assert.equal((await req(p+'/state','GET',undefined,host2)).status,401);assert.deepEqual((await req(p+'/state','GET',undefined,guest)).x.me.marked,['B01']);
});
test('corrupted data fails closed instead of overwriting',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bingo-corrupt-'));const f=path.join(dir,'state.json');try{fs.writeFileSync(f,'not-json');assert.throws(()=>createServer({dataFile:f}));assert.equal(fs.readFileSync(f,'utf8'),'not-json');assert.equal(fs.existsSync(f+'.lock'),false);}finally{fs.rmSync(dir,{recursive:true,force:true});}});
