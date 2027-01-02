/**
 * Two independent Node processes, each with its own admission queue and rate limits,
 * sharing a single local Auth + Firestore Emulator. Never connects to production.
 * firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 \
 *   'node --test --test-timeout=180000 firebase-timed-deadline.integration.mjs'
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
  test('102 simultaneous authenticated reads cross automatic deadline with late writes and frozen tally', async t=>{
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
    const created=await req(a,'/sessions','POST',{packId:'BINGO-DEMO-001',roundCount:5,durationSec:10,manualClose:false});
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
    const opened=await req(b,'/sessions/'+sid+'/command','POST',{action:'start',expectedRevision:hostState.data.revision});
    assert.equal(opened.status,200);
    const rid=opened.data.round.rid,submit='/sessions/'+sid+'/rounds/'+rid+'/submit';
    const deadline=opened.data.round.deadlineAt;
    assert.ok(Number.isFinite(deadline));
    const statePath='/sessions/'+sid+'/state',commandPath='/sessions/'+sid+'/command';
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
    const pollActors=[...roster.map((g,i)=>({g,worker:i%2?a:b,guest:true,i})),{g:host,worker:a,guest:false},{g:host,worker:b,guest:false}];
    let receipts=[];
    const early=await Promise.all(roster.slice(0,80).map((g,i)=>req(i%2?a:b,submit,'POST',i<70?{type:'select',tileId:'B01',idempotencyKey:'timed-early-'+i}:{type:'pass',idempotencyKey:'timed-early-'+i},g.idToken)));
    assert.ok(early.every(r=>r.status===200&&r.data.receivedAt<deadline));
    receipts=early.map(r=>r.data);
    const before=await req(a,statePath);
    assert.equal(before.data.phase,'ROUND_OPEN');
    assert.equal(before.data.round.submittedCount,80);
    const spans=[],pollResults=[];
    async function wave(label){
      const started=performance.now();
      const states=await Promise.all(pollActors.map(async({g,worker,guest,i})=>{
        const t=performance.now(), res=await req(worker,statePath,'GET',undefined,g.idToken);
        spans.push(performance.now()-t);return {res,guest,i};
      }));
      pollResults.push({label,states,elapsedMs:Math.round(performance.now()-started)});
      for(const {res,guest,i} of states){
        assert.equal(res.status,200,JSON.stringify(res.data));
        assert.equal(res.data.round.rid,rid);
        assert.equal(res.data.round.reveal,undefined);
        assert.equal(res.data.round.closeClaim,undefined);
        if(guest&&i<80){
          assert.equal(res.data.me.receipt.receivedAt,receipts[i].receivedAt);
          assert.equal(res.data.me.receipt.type,receipts[i].type);
        }
      }
      return states;
    }
    // All 102 poll just before the deadline and again just after. Each client has
    // at most one poll in flight. New late attempts are first submitted after server time.
    await sleep(deadline-Date.now()-850);
    await wave('before-or-crossing');
    await sleep(deadline-Date.now()+25);
    const lateStarted=Date.now();assert.ok(lateStarted>=deadline);
    const [cross,late,replay]=await Promise.all([
      wave('after-deadline'),
      Promise.all(roster.slice(80).map((g,i)=>req(i%2?b:a,submit,'POST',{type:'select',tileId:'B01',idempotencyKey:'timed-late-'+i},g.idToken))),
      req(b,submit,'POST',{type:'select',tileId:'B01',idempotencyKey:'timed-early-0'},roster[0].idToken)
    ]);
    assert.ok(late.every(r=>r.status===409&&r.data.error?.code==='ROUND_CLOSED'),JSON.stringify(counts(late)));
    assert.equal(replay.status,200);assert.equal(replay.data.receivedAt,receipts[0].receivedAt);
    assert.ok(cross.every(({res})=>res.data.phase==='ROUND_CLOSED'&&res.data.round.submittedCount===80));
    const closed=await req(b,statePath);
    assert.equal(closed.data.phase,'ROUND_CLOSED');
    assert.equal(closed.data.round.reveal,undefined);
    assert.equal((await admin.db.collection('sessions').doc(sid).collection('rounds').doc(rid).get()).data().closeClaim,null);
    const frozen=await wave('frozen');
    assert.ok(frozen.every(({res})=>res.data.round.submittedCount===80&&res.data.phase==='ROUND_CLOSED'));
    assert.ok(frozen.every(({res})=>res.data.revision===closed.data.revision));
    const revealed=await req(a,commandPath,'POST',{action:'reveal',roundId:rid,expectedRevision:closed.data.revision});
    assert.equal(revealed.status,200);
    assert.equal(revealed.data.round.reveal.aggregate.submitted,80);
    // v0.5.9 small-group rule: 70 on one tile is a single row, so pass/absent/counts stay hidden.
    assert.equal(revealed.data.round.reveal.aggregate.privacySuppressed,true);
    assert.equal(revealed.data.round.reveal.aggregate.counts,undefined);
    assert.equal(revealed.data.round.reveal.aggregate.pass,undefined);
    const next=await req(b,commandPath,'POST',{action:'next',roundId:rid,expectedRevision:revealed.data.revision});
    assert.equal(next.status,200);assert.notEqual(next.data.round.rid,rid);
    assert.equal(next.data.round.submittedCount,0);
    assert.equal(next.data.round.reveal,undefined);
    const guestNext=await req(a,statePath,'GET',undefined,roster[0].idToken);
    assert.equal(guestNext.data.me.receipt,null);
    console.info('TIMED_DEADLINE_RESULT',JSON.stringify({deadline,early:counts(early),late:counts(late),replayStable:true,polls:spans.length,
      p95Ms:Math.round(spans.sort((x,y)=>x-y)[Math.ceil(spans.length*.95)-1]),maxMs:Math.round(Math.max(...spans)),
      waves:pollResults.map(x=>({label:x.label,ms:x.elapsedMs})),closedRevision:closed.data.revision,
      tally:{submitted:80,selected:70,pass:10,absent:20},nextCount:0}));

    // Simulate a worker dying just after obtaining an advisory claim on the
    // next round. Other processes must wait for the stored lease to expire,
    // then recover exactly once without opening the answer key.
    const nextRid=next.data.round.rid,nextDeadline=next.data.round.deadlineAt;
    const nextRoundRef=admin.db.collection('sessions').doc(sid).collection('rounds').doc(nextRid);
    await sleep(nextDeadline-Date.now()+20);
    const crashUntil=Date.now()+3000;
    await nextRoundRef.update({closeClaim:{token:'synthetic-crashed-worker',deadlineAt:nextDeadline,until:crashUntil}});
    await sleep(crashUntil-Date.now()-250);
    const recoveryStart=Date.now();
    const recovered=await Promise.all([req(a,statePath),req(b,statePath),req(b,statePath,'GET',undefined,roster[0].idToken)]);
    assert.ok(Date.now()>=crashUntil);
    assert.ok(recovered.every(r=>r.status===200&&r.data.phase==='ROUND_CLOSED'&&r.data.round.submittedCount===0&&r.data.round.reveal===undefined&&r.data.round.closeClaim===undefined));
    assert.equal(new Set(recovered.map(r=>r.data.revision)).size,1);
    assert.equal(recovered[0].data.revision,next.data.revision+1);
    assert.equal((await nextRoundRef.get()).data().closeClaim,null);
    console.info('CLAIM_RECOVERY_RESULT',JSON.stringify({status:'recovered',elapsedMs:Date.now()-recoveryStart,closedRevision:recovered[0].data.revision,submitted:0}));

  });
}
