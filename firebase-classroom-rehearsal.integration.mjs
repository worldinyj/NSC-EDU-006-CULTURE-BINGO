/**
 * Two independent Node processes, each with its own admission queue and rate limits,
 * sharing a single local Auth + Firestore Emulator. Never connects to production.
 * firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 \
 *   'node --test --test-timeout=420000 firebase-classroom-rehearsal.integration.mjs'
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { initEmulatorAdmin } from './firebase-emulator-guard.mjs';
import { createServer, loadPacks } from './server.mjs';
import { createFirebaseAuthVerifier } from './firebase-auth-adapter.mjs';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { ROUND_DISCLOSURE_MIN_SELECTIONS, ROUND_DISCLOSURE_MIN_ROWS, ROUND_DISCLOSURE_MIN_ROW } from './game.mjs';

if (process.argv.includes('--worker')) {
  const admin = initEmulatorAdmin();
  const repo = new FirestoreGameRepository({db:admin.db,packs:loadPacks()});
  const { server } = createServer({
    baseUrl:'http://127.0.0.1:3000',previewDemoMode:false,
    emulatorAdapter:{
      projectId:admin.config.projectId, authEmulatorHost:admin.config.authEmulatorHost,
      repo, verifyBearerToken:createFirebaseAuthVerifier({auth:admin.auth,isInstructorAllowed:uid=>repo.isInstructorAllowed(uid)}),
    }
  });
  server.listen(0,'127.0.0.1',()=>process.send({port:server.address().port,pid:process.pid}));
  process.once('disconnect',()=>server.close(async()=>{await admin.close();process.exit(0);}));
  process.once('SIGTERM',()=>server.close(async()=>{await admin.close();process.exit(0);}));
} else {
  test('100 emulator guests + two host displays, five rounds, continuous state and practice', async t=>{
    const admin=initEmulatorAdmin({env:{...process.env,FIREBASE_EMULATOR_MODE:'1',FIREBASE_PROJECT_ID:'demo-nsc-edu-006'}});
    const children=[];
    t.after(async()=>{
      for(const child of children) if(child.exitCode===null&&child.signalCode===null) {
        child.kill('SIGTERM');
        const timer=setTimeout(()=>child.kill('SIGKILL'),3000);
        await once(child,'exit').catch(()=>{});
        clearTimeout(timer);
      }
      await admin.close();
    });
    async function boot(){
      const child=fork(fileURLToPath(import.meta.url),['--worker'],{
        execArgv:[],env:{...process.env,FIREBASE_EMULATOR_MODE:'1',FIREBASE_PROJECT_ID:admin.config.projectId},
        stdio:['ignore','ignore','inherit','ipc']
      });
      children.push(child);
      let ready;
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('Worker failed to boot')),15000);
        child.once('error',e=>{clearTimeout(timer);reject(e)});
        child.once('exit',code=>{clearTimeout(timer);reject(new Error('Worker exited '+code));});
        child.once('message',msg=>{clearTimeout(timer);ready=msg;resolve()});
      });
      return {child,pid:ready.pid,base:'http://127.0.0.1:'+ready.port+'/api/v1'};
    }
    const [a,b]=await Promise.all([boot(),boot()]);
    assert.notEqual(a.pid,b.pid);
    console.info('Independent Node PIDs:',a.pid,b.pid);
    const signup=async(data={})=>{
      const r=await fetch('http://'+admin.config.authEmulatorHost+'/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-fake-key',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({returnSecureToken:true,...data})});
      assert.equal(r.status,200);return r.json();
    };
    const host=await signup({email:randomUUID()+'@demo.invalid',password:'synthetic-test-password'});
    const roster=await Promise.all(Array.from({length:100},()=>signup()));
    const extra=await signup();
    const repo=new FirestoreGameRepository({db:admin.db,packs:loadPacks()});
    await repo.setInstructorAllowlist(host.localId);
    const req=async(worker,path,method='GET',body,token=host.idToken)=>{
      const response=await fetch(worker.base+path,{method,headers:{Authorization:'Bearer '+token,...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{})});
      return {status:response.status,data:await response.json()};
    };
    const counts=rs=>rs.reduce((x,r)=>(x[r.status]=(x[r.status]||0)+1,x),{});
    const created=await req(a,'/sessions','POST',{packId:'BINGO-DEMO-001',roundCount:5,durationSec:60,manualClose:true});
    assert.equal(created.status,201);
    const {sid,code}=created.data;
    const start=performance.now();
    const first=await Promise.all(roster.map((g,i)=>req(i%2?a:b,'/sessions/join','POST',{code},g.idToken)));
    console.info('100 cross-process first joins:',JSON.stringify(counts(first)),'elapsed ms:',Math.round(performance.now()-start));
    const responses=first.slice();
    let retryCount=0;
    for(let attempt=0;attempt<3;attempt++){
      const missing=responses.map((r,i)=>r.status===503&&r.data.error?.code==='JOIN_BUSY'?i:-1).filter(i=>i!==-1);
      if(!missing.length)break;
      retryCount+=missing.length;
      await new Promise(r=>setTimeout(r,150*(attempt+1)));
      await Promise.all(missing.map(async i=>{responses[i]=await req(i%2?b:a,'/sessions/join','POST',{code},roster[i].idToken);}));
    }
    console.info('100 cross-process final joins:',JSON.stringify(counts(responses)),'retries:',retryCount,'elapsed ms:',Math.round(performance.now()-start));
    assert.ok(responses.every(r=>r.status===200),'Every valid participant must join successfully with bounded retry.');
    assert.equal(new Set(responses.map(r=>r.data.me.name)).size,100);
    const hostState=await req(b,'/sessions/'+sid+'/state');
    assert.equal(hostState.data.participants,100);
    const repeat=await req(a,'/sessions/join','POST',{code},roster[0].idToken);
    assert.equal(repeat.status,200);
    assert.equal(repeat.data.me.name,responses[0].data.me.name);
    assert.deepEqual(repeat.data.me.board,responses[0].data.me.board);
    const capacity=await req(b,'/sessions/join','POST',{code},extra.idToken);
    assert.equal(capacity.status,409);assert.equal(capacity.data.error.code,'SESSION_FULL');
    const statePath='/sessions/'+sid+'/state', commandPath='/sessions/'+sid+'/command';
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
    const intervalMs=1500,wavesPerRound=24,rounds=5,durations=[],errors=[],roundMetrics=[];
    const actors=[...roster.map((g,i)=>({g,guest:true,i})),{g:host,guest:false,i:100},{g:host,guest:false,i:101}];
    const boards=responses.map(r=>r.data.me.board);
    let workers=[a,b], state=hostState.data, totalSuccess=0, allWrites=0;
    const begin=performance.now();
    for(let round=0;round<rounds;round++){
      const opened=await req(workers[round%2],commandPath,'POST',{action:round===0?'start':'next',expectedRevision:state.revision,...(round>0?{roundId:state.round.rid}:{})});
      assert.equal(opened.status,200,JSON.stringify(opened.data));
      const rid=opened.data.round.rid,submit='/sessions/'+sid+'/rounds/'+rid+'/submit';
      assert.equal(opened.data.round.index,round+1);
      assert.equal(opened.data.round.submittedCount,0);
      const startRound=performance.now(), roundTimes=[],submitTimes=[];
      let submitted=0, writes=0;
      // Rotating: 90 tile selections, 8 passes, 2 absent. Change learner mix each round.
      const expected=roster.map((g,i)=>{const x=(i+round*7)%100;return x>=98?null:x>=90?{type:'pass'}:{type:'select',tileId:boards[i][(i+round)%9].id};});
      const expectedCounts={};for(const e of expected)if(e?.type==='select')expectedCounts[e.tileId]=(expectedCounts[e.tileId]??0)+1;
      for(let wave=0;wave<wavesPerRound;wave++){
        await sleep(startRound+wave*intervalMs-performance.now());
        if(wave===17||wave===20){
          const st=await req(workers[0],statePath);
          const changed=await req(workers[1],commandPath,'POST',{action:wave===17?'close':'reveal',expectedRevision:st.data.revision,roundId:rid});
          assert.equal(changed.status,200,JSON.stringify(changed.data));state=changed.data;
        }
        const phase=wave<17?'ROUND_OPEN':wave<20?'ROUND_CLOSED':'ROUND_REVEALED';
        const pending=actors.map(async({g,guest,i})=>{
          const t=performance.now();
          const res=await req(workers[(i+round)%2],statePath,'GET',undefined,g.idToken);
          const ms=performance.now()-t;durations.push(ms);roundTimes.push(ms);
          if(res.status!==200){errors.push({round,wave,status:res.status,code:res.data?.error?.code});return;}
          totalSuccess++;
          assert.equal(res.data.phase,phase);assert.equal(res.data.round.rid,rid);assert.equal(res.data.participants,100);
          if(wave<20)assert.equal(res.data.round.reveal,undefined);
          else {
            const ag=res.data.round.reveal.aggregate;
            assert.equal(ag.submitted,98);
            // v0.5.9 small-group rule: the whole distribution is shown only if >=10 selections, >=2 tiles, every tile >=3 and pass is 0 or >=3.
            const rows=Object.values(expectedCounts),selected=rows.reduce((a,b)=>a+b,0);
            const shown=selected>=ROUND_DISCLOSURE_MIN_SELECTIONS&&rows.length>=ROUND_DISCLOSURE_MIN_ROWS&&rows.every(v=>v>=ROUND_DISCLOSURE_MIN_ROW);
            if(shown){assert.equal(ag.pass,8);assert.equal(ag.absent,2);assert.deepEqual(ag.counts,expectedCounts);}
            else{assert.equal(ag.privacySuppressed,true);assert.equal(ag.counts,undefined);}
          }
          if(guest){
            assert.deepEqual(res.data.me.board,boards[i]);
            if(wave<4)assert.equal(res.data.me.receipt,null,'previous round receipt must not carry over');
            if(wave>=5){
              const e=expected[i], receipt=res.data.me.receipt;
              if(!e)assert.equal(receipt,null);
              else{assert.equal(receipt?.type,e.type);assert.equal(receipt?.tileId,e.tileId??null);}
            }
          }else assert.equal(res.data.me,undefined);
        });
        if(wave===4){
          const t=performance.now();
          const writePromises=expected.map((e,i)=>e?req(workers[(i+round+1)%2],submit,'POST',{...e,idempotencyKey:'rehearsal-'+round+'-'+i},roster[i].idToken):null).filter(Boolean);
          pending.push(Promise.all(writePromises).then(rs=>{submitTimes.push(performance.now()-t);writes=rs.filter(r=>r.status===200).length;allWrites+=writes;assert.equal(writes,98);}));
        }
        await Promise.all(pending);
        if(wave===11&&round===2){
          // A server process is restarted between waves; no active learner data is lost.
          const dead=workers[0],stopped=once(dead.child,'exit');dead.child.kill('SIGTERM');await stopped;
          workers[0]=await boot();assert.notEqual(dead.pid,workers[0].pid);
          const restored=await req(workers[0],statePath);assert.equal(restored.status,200);assert.equal(restored.data.round.rid,rid);assert.equal(restored.data.round.submittedCount,98);
        }
      }
      const sorted=roundTimes.slice().sort((x,y)=>x-y),p95=sorted[Math.ceil(sorted.length*.95)-1];
      const metric={round:round+1,elapsedMs:Math.round(performance.now()-startRound),polls:roundTimes.length,p95Ms:Math.round(p95),maxMs:Math.round(sorted.at(-1)),writes,writeMs:Math.round(submitTimes[0])};
      console.info('REHEARSAL_ROUND',JSON.stringify(metric));roundMetrics.push(metric);
      // Report per-round deviations but finish all rounds before asserting SLA.
    }
    const finished=await req(workers[1],commandPath,'POST',{action:'finish',roundId:state.round.rid,expectedRevision:state.revision});
    assert.equal(finished.status,200);assert.equal(finished.data.phase,'FINISHED');
    assert.equal(finished.data.practiceCollection,'open');assert.equal(finished.data.practiceSummary,undefined);
    // Predetermined fictional practice choices so a safe non-unanimous summary
    // can be verified against exact expected counts, not random boards.
    const practicePath='/sessions/'+sid+'/practice';
    const practiceChoices=roster.map((_,i)=>i<40?'B01':i<75?'B02':'B03');
    const practices=await Promise.all(roster.map((g,i)=>req(workers[i%2],practicePath,'PUT',{tileId:practiceChoices[i]},g.idToken)));
    assert.ok(practices.every(r=>r.status===200));
    const final=await Promise.all(roster.map((g,i)=>req(workers[(i+1)%2],statePath,'GET',undefined,g.idToken)));
    for(let i=0;i<100;i++){assert.equal(final[i].status,200);assert.equal(final[i].data.phase,'FINISHED');assert.equal(final[i].data.me.practice,practiceChoices[i]);assert.equal(final[i].data.practiceSummary,undefined);}
    const change=await req(workers[0],practicePath,'PUT',{tileId:'B02'},roster[0].idToken);
    assert.equal(change.status,200);practiceChoices[0]='B02';
    const openSummary=await req(workers[1],statePath);
    assert.equal(openSummary.data.practiceCollection,'open');assert.equal(openSummary.data.practiceSummary,undefined);
    const closeBody={action:'closePractice',roundId:state.round.rid,expectedRevision:finished.data.revision};
    const notHost=await req(workers[1],commandPath,'POST',closeBody,roster[0].idToken);assert.equal(notHost.status,403);
    const [closed,atBoundary]=await Promise.all([
      req(workers[0],commandPath,'POST',closeBody),
      req(workers[1],practicePath,'PUT',{tileId:'B03'},roster[1].idToken)
    ]);
    assert.equal(closed.status,200,JSON.stringify(closed.data));
    assert.ok(atBoundary.status===200||atBoundary.status===409,JSON.stringify(atBoundary.data));
    if(atBoundary.status===200)practiceChoices[1]='B03';else assert.equal(atBoundary.data.error.code,'PRACTICE_CLOSED');
    assert.equal(closed.data.practiceCollection,'closed');
    const expected=['B01','B02','B03'].map(id=>practiceChoices.filter(x=>x===id).length);
    assert.deepEqual(closed.data.practiceSummary.rows.map(row=>row.count),expected);
    const retry=await req(workers[1],commandPath,'POST',closeBody);
    assert.equal(retry.status,200);assert.equal(retry.data.revision,closed.data.revision);assert.deepEqual(retry.data.practiceSummary,closed.data.practiceSummary);
    const late=await req(workers[1],practicePath,'PUT',{tileId:'B01'},roster[0].idToken);
    assert.equal(late.status,409);assert.equal(late.data.error.code,'PRACTICE_CLOSED');
    const finalGuest=await req(workers[0],statePath,'GET',undefined,roster[0].idToken);
    assert.equal(finalGuest.data.practiceCollection,'closed');assert.equal(finalGuest.data.practiceSummary,undefined);assert.equal(finalGuest.data.me.practice,'B02');
    const oldWorker=workers[1],stopped=once(oldWorker.child,'exit');oldWorker.child.kill('SIGTERM');await stopped;workers[1]=await boot();
    const reopened=await req(workers[1],statePath);
    assert.deepEqual(reopened.data.practiceSummary,closed.data.practiceSummary);assert.equal(reopened.data.revision,closed.data.revision);
    console.info('PRACTICE_DEBRIEF_RESULT',JSON.stringify({uniqueChoices:100,rows:expected,boundaryStatus:atBoundary.status,lateStatus:late.status,repeatStable:true,guestPrivate:true,restartStable:true}));
    const sorted=durations.slice().sort((x,y)=>x-y),q=n=>sorted[Math.ceil(sorted.length*n)-1];
    const result={rounds,clients:102,intervalMs,wavesPerRound,plannedPolls:102*rounds*wavesPerRound,totalSuccess,errors,elapsedMs:Math.round(performance.now()-begin),p50Ms:Math.round(q(.5)),p95Ms:Math.round(q(.95)),p99Ms:Math.round(q(.99)),maxMs:Math.round(sorted.at(-1)),over2s:durations.filter(x=>x>2000).length,writes:allWrites,practiceSaves:100,roundMetrics};
    console.info('REHEARSAL_RESULT',JSON.stringify(result));
    assert.equal(errors.length,0);assert.equal(totalSuccess,102*rounds*wavesPerRound);assert.equal(allWrites,490);
    assert.ok(q(.95)<=2000,'overall p95 must meet 2 seconds');assert.ok(roundMetrics.every(r=>r.writeMs<=2000),'every simultaneous submission wave must complete within 2 seconds');

  });
}
