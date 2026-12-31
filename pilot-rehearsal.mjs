// A tabletop exercise against the real local Node HTTP routes, NOT a physical pilot.
// It uses process-memory-only fictional clients, a virtual clock and loopback only.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {createServer} from './server.mjs';
import {encodeJoinQr} from './qr-encoder.mjs';

export const REHEARSAL_SIZES = Object.freeze([8,30,100]);
const BUILD_ORIGIN='http://127.0.0.1:3000'; // QR payload mock origin, never contacted.
const scopedKeys=['sid','role','code','phase','revision','serverNow','pack','settings','participants','round','me','practiceCollection','practiceSummary','joinUrl'];
const assertPublic=(state,role)=>{
  assert.ok(Object.keys(state).every(k=>scopedKeys.includes(k)),'unexpected public state property');
  assert.equal(state.role,role);
  if(role==='host')assert.equal(state.me,undefined);
  else{
    assert.equal(state.practiceSummary,undefined);
    assert.equal(state.joinUrl,undefined);
    assert.ok(Object.keys(state.me).every(k=>['name','board','marked','lines','practice','receipt','recognized'].includes(k)));
  }
};
const chunks=async(values,fn)=>{
  const out=[];
  for(let i=0;i<values.length;i+=20)out.push(...await Promise.all(values.slice(i,i+20).map((v,j)=>fn(v,i+j))));
  return out;
};

// Never accept URL, host, credentials, or externally supplied participant data.
export async function runRehearsal(simulatedCount) {
  if(!REHEARSAL_SIZES.includes(simulatedCount))throw new Error('Allowed synthetic stages: 8, 30, 100');
  const key=randomBytes(24).toString('hex');
  let virtualNow=1_000_000, failQr=false;
  const {server}=createServer({
    hostKey:key,baseUrl:BUILD_ORIGIN,clock:()=>virtualNow,dataFile:null,
    maxPlayers:100,previewDemoMode:false,emulatorAdapter:null,
    qrEncoder:(...args)=>failQr?Promise.reject(new Error('synthetic QR failure')):encodeJoinQr(...args),
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  const root='http://127.0.0.1:'+server.address().port;
  const base=root+'/api/v1';
  const ok=async(route,token,method='GET',body,expected=200)=>{
    const response=await fetch(base+route,{method,headers:{
      ...(token?{Authorization:'Bearer '+token}:{}),
      ...(body!==undefined?{'Content-Type':'application/json'}:{}),
    },...(body!==undefined?{body:JSON.stringify(body)}:{})});
    const value=await response.json();
    assert.equal(response.status,expected,'unexpected HTTP status: '+expected);
    return value;
  };
  const error=async(route,token,method,body,status,code)=>{
    const value=await ok(route,token,method,body,status);
    assert.equal(value.error?.code,code);
  };
  let receipts=0,reconnects=0,rounds=0,practiceCount=0,qrDecoded=false;
  try{
    const runtime=await ok('/runtime');
    assert.equal(runtime.previewDemoAvailable,false);
    for(const route of ['/','/host','/projector','/join']){
      const res=await fetch(root+route);
      assert.equal(res.status,200);
      assert.match(await res.text(),/CULTURE BINGO/);
    }
    const host=(await ok('/auth/host',null,'POST',{key})).token;
    const catalog=await ok('/packs',host);
    const pack=catalog.find(p=>p.id==='BINGO-DEMO-001');
    assert.equal(pack.draft,true);
    const created=await ok('/sessions',host,'POST',{packId:pack.id,packVersion:pack.version,roundCount:5,durationSec:10,manualClose:false},201);
    const prefix='/sessions/'+created.sid;
    const state=actor=>ok(prefix+'/state',actor);
    const command=async(action,actor=host,expected=200)=>{
      const latest=await state(host);
      return ok(prefix+'/command',actor,'POST',{action,expectedRevision:latest.revision,roundId:latest.round?.rid},expected);
    };
    // Decode the emitted PNG in memory, not through a camera or physical display.
    const qr=await fetch(base+prefix+'/qr?format=png',{headers:{Authorization:'Bearer '+host}});
    assert.equal(qr.status,200);
    const png=PNG.sync.read(Buffer.from(await qr.arrayBuffer()));
    const payload=jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data;
    assert.equal(payload,created.joinUrl);
    const target=new URL(payload);
    assert.equal(target.origin,BUILD_ORIGIN);assert.equal(target.pathname,'/join');
    assert.equal(target.searchParams.get('code'),created.code);
    qrDecoded=true;
    const joinPage=await fetch(root+target.pathname+target.search);
    assert.equal(joinPage.status,200);assert.match(await joinPage.text(),/CULTURE BINGO/);
    const indices=Array.from({length:simulatedCount},(_,i)=>i);
    const clients=await chunks(indices,async()=>{
      const token=(await ok('/auth/guest',null,'POST',{})).token;
      const joined=await ok('/sessions/join',token,'POST',{code:created.code});
      assertPublic(joined,'guest');
      assert.equal(joined.phase,'LOBBY');
      assert.equal(new Set(joined.me.board.map(x=>x.id)).size,9);
      return {token,board:joined.me.board};
    });
    const outsider=(await ok('/auth/guest',null,'POST',{})).token;
    await error(prefix+'/state',outsider,'GET',undefined,403,'FORBIDDEN');
    const forbiddenQr=await fetch(base+prefix+'/qr?format=png',{headers:{Authorization:'Bearer '+clients[0].token}});
    assert.equal(forbiddenQr.status,403);
    await command('start');
    assert.equal((await command('close',clients[0].token,403)).error.code,'FORBIDDEN');
    assert.equal((await command('reveal',host,409)).error.code,'BAD_STATE');

    for(let roundIndex=0;roundIndex<5;roundIndex++){
      if(roundIndex>0)await command('next');
      const before=await state(host);
      assertPublic(before,'host');assert.equal(before.phase,'ROUND_OPEN');
      assert.equal(before.round.index,roundIndex+1);
      assert.equal(before.round.reveal,undefined);
      const submitPath=prefix+'/rounds/'+before.round.rid+'/submit';
      // Last client intentionally misses only the first deadline in this tabletop scenario.
      const lateIndex=roundIndex===0?simulatedCount-1:-1;
      const active=clients.filter((_,i)=>i!==lateIndex);
      const expected=active.length;
      const bodies=await chunks(active,async({token,board},i)=>{
        const s=await state(token);assert.equal(s.round.reveal,undefined);
        assertPublic(s,'guest');assert.deepEqual(s.me.board,board);
        const tile=s.me.board.find(t=>!s.me.marked.includes(t.id));
        const choose=i%4!==3&&tile;
        return {type:choose?'select':'pass',tileId:choose?tile.id:null,idempotencyKey:'synthetic-'+roundIndex+'-'+i};
      });
      if(roundIndex===0){
        // Before-send transport interruption: do not send a submission; reconnect via same
        // guest token/code and observe unchanged board and no receipt before retry.
        const rejoined=await ok('/sessions/join',active[0].token,'POST',{code:created.code});
        assert.deepEqual(rejoined.me.board,active[0].board);
        assert.equal(rejoined.me.receipt,null);reconnects++;
      }
      const firstReceipts=await chunks(active,async({token},i)=>{
        const accepted=await ok(submitPath,token,'POST',bodies[i]);
        assert.equal(accepted.status,'accepted');assert.equal(accepted.tileId,bodies[i].tileId);
        assert.equal(accepted.type,bodies[i].type);receipts++;
        return accepted;
      });
      if(roundIndex===0){
        // After-send interruption: deliberately ignore first receipt delivery at the client,
        // rejoin and observe the server-stored receipt, then retry the same idempotency key.
        const rejoined=await ok('/sessions/join',active[1].token,'POST',{code:created.code});
        assert.deepEqual(rejoined.me.board,active[1].board);
        assert.equal(rejoined.me.receipt.tileId,bodies[1].tileId);
        const replay=await ok(submitPath,active[1].token,'POST',bodies[1]);
        assert.deepEqual(replay,firstReceipts[1]);reconnects++;
        await error(submitPath,active[1].token,'POST',{...bodies[1],idempotencyKey:'synthetic-conflicting-replay'},409,'ALREADY_SUBMITTED');
      }
      const collected=await state(host);
      assert.equal(collected.round.submittedCount,expected);
      assert.equal(collected.round.reveal,undefined);
      const own=await state(active[0].token);
      assert.equal(own.round.reveal,undefined);assert.equal(own.me.receipt.tileId,bodies[0].tileId);
      if(roundIndex%2===0){
        virtualNow=before.round.deadlineAt;
      }else await command('close');
      const closed=await state(host);
      assert.equal(closed.phase,'ROUND_CLOSED');
      assert.equal(closed.round.reveal,undefined);
      if(lateIndex>=0)await error(submitPath,clients[lateIndex].token,'POST',{type:'pass',tileId:null,idempotencyKey:'synthetic-late-first-round'},409,'ROUND_CLOSED');
      const replayAfterClose=await ok(submitPath,active[0].token,'POST',bodies[0]);
      assert.deepEqual(replayAfterClose,firstReceipts[0]);
      const revealed=await command('reveal');
      assert.equal(revealed.phase,'ROUND_REVEALED');
      assert.equal(revealed.round.reveal.aggregate.submitted,expected);
      assert.ok(revealed.round.reveal.accepted.length>0);
      assert.ok(Object.values(revealed.round.reveal.aggregate.counts??{}).every(n=>n>=3));
      const learner=await state(active[0].token);
      assertPublic(learner,'guest');
      assert.equal(learner.round.reveal.aggregate.submitted,expected);
      assert.equal(learner.me.receipt.tileId,bodies[0].tileId);
      rounds++;
    }
    const finished=await command('finish');
    assert.equal(finished.practiceCollection,'open');
    assert.equal(finished.practiceSummary,undefined);
    // 8 => withheld due to minimum sample size; 30 and 100 => intentionally balanced
    // fictional buckets, no choices/counts emitted outside the in-memory assertion.
    await chunks(clients,async({token,board},i)=>{
      const tileId=board.map(t=>t.id).sort()[i%3];
      await ok(prefix+'/practice',token,'PUT',{tileId});
      practiceCount++;
    });
    assert.equal((await state(host)).practiceSummary,undefined);
    assert.equal((await command('closePractice',clients[0].token,403)).error.code,'FORBIDDEN');
    const frozen=await command('closePractice');
    assert.equal(frozen.practiceCollection,'closed');
    const expectedKind=simulatedCount===8?'withheld':'distribution';
    assert.equal(frozen.practiceSummary.kind,expectedKind);
    if(expectedKind==='withheld')assert.deepEqual(Object.keys(frozen.practiceSummary),['kind']);
    else{
      assert.equal(frozen.practiceSummary.rows.reduce((sum,r)=>sum+r.count,0),simulatedCount);
      assert.ok(frozen.practiceSummary.rows.every(r=>r.count>=3));
    }
    const closedAgain=await command('closePractice');
    assert.equal(closedAgain.revision,frozen.revision);
    assert.deepEqual(closedAgain.practiceSummary,frozen.practiceSummary);
    const learnerFinished=await state(clients[0].token);assertPublic(learnerFinished,'guest');
    await error(prefix+'/practice',clients[0].token,'PUT',{tileId:clients[0].board[0].id},409,'PRACTICE_CLOSED');

    // Independent fault drill: a new local lobby with QR failure, numeric-code fallback
    // and instructor cancellation. This is not additional participant evidence.
    const cancel=await ok('/sessions',host,'POST',{packId:pack.id,roundCount:5,durationSec:10,manualClose:true},201);
    const cp='/sessions/'+cancel.sid;
    failQr=true;
    const brokenQr=await fetch(base+cp+'/qr?format=png',{headers:{Authorization:'Bearer '+host}});
    assert.equal(brokenQr.status,503);
    assert.equal((await brokenQr.json()).error.code,'QR_UNAVAILABLE');
    const fallback=await ok('/sessions/join',clients[0].token,'POST',{code:cancel.code});
    assert.equal(fallback.phase,'LOBBY');
    const started=await ok(cp+'/command',host,'POST',{action:'start',expectedRevision:cancel.revision});
    const cancelled=await ok(cp+'/command',host,'POST',{action:'cancel',expectedRevision:started.revision,roundId:started.round.rid});
    assert.equal(cancelled.phase,'CANCELLED');
    assert.equal(cancelled.round.reveal,undefined);
    await error(cp+'/rounds/'+started.round.rid+'/submit',clients[0].token,'POST',{type:'pass',tileId:null,idempotencyKey:'synthetic-cancel-pass'},409,'ROUND_CLOSED');
    await error(cp+'/command',host,'POST',{action:'reveal',expectedRevision:cancelled.revision,roundId:started.round.rid},409,'BAD_STATE');
    assert.equal(receipts,simulatedCount*5-1);
    assert.equal(practiceCount,simulatedCount);
    return {kind:'SYNTHETIC_LOOPBACK_REHEARSAL_ONLY',physicalPilot:'NOT_RUN',physicalPilotDecision:'NO_GO',
      simulatedCount,rounds,uniqueReceipts:receipts,intentionallyLateRejected:1,simulatedReconnects:reconnects,
      practiceResponses:practiceCount,practiceDisclosure:expectedKind,softwareQrDecode:qrDecoded,
      numericFallbackAfterInjectedQrFailure:true,cancelledFaultDrill:true};
  }finally{
    await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const arg=process.argv[2]??'all';
  if(process.argv.length>3||!['all',...REHEARSAL_SIZES.map(String)].includes(arg)){
    console.error('Usage: node pilot-rehearsal.mjs [all|8|30|100]');process.exitCode=2;
  }else{
    try {
      const runs=[];
      for(const n of arg==='all'?REHEARSAL_SIZES:[Number(arg)])runs.push(await runRehearsal(n));
      console.log(JSON.stringify({classification:'SYNTHETIC_ONLY_NOT_FIELD_EVIDENCE',runs},null,2));
    } catch(e){
      // No input, credentials, QR payload, participant board or individual responses echoed.
      console.error('Synthetic rehearsal failed; no physical pilot decision changed.');
      if(e?.code==='ERR_ASSERTION')console.error(e.message.split('\n')[0]);
      process.exitCode=1;
    }
  }
}
