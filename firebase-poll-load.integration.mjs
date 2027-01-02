/**
 * Two independent Node processes, each with its own admission queue and rate limits,
 * sharing a single local Auth + Firestore Emulator. Never connects to production.
 * firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 \
 *   'node --test --test-timeout=180000 firebase-poll-load.integration.mjs'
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
  test('100 emulator guests plus two host displays: sustained polling, concurrent submission and phase privacy', async t=>{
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
    const created=await req(a,'/sessions','POST',{packId:'BINGO-DEMO-001',roundCount:5,durationSec:60});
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
    // React clients normally poll state every 1,500 ms. A synchronized wave is a
    // conservative burst scenario. Each client has at most one outstanding poll.
    const intervalMs=1500, waveCount=12, durations=[], errors=[], observations=[];
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve, Math.max(0,ms)));
    let answerResults, submitElapsed, submitStarted, overlappingPolls=0;
    const roundStart=performance.now();
    for(let wave=0;wave<waveCount;wave++){
      await sleep(roundStart+wave*intervalMs-performance.now());
      // Screen state should remain private until the facilitator reveals.
      if(wave===7){
        const st=await req(a,'/sessions/'+sid+'/state');
        const closed=await req(b,'/sessions/'+sid+'/command','POST',{action:'close',expectedRevision:st.data.revision,roundId:rid});
        assert.equal(closed.status,200);
      }
      if(wave===9){
        const st=await req(b,'/sessions/'+sid+'/state');
        const revealed=await req(a,'/sessions/'+sid+'/command','POST',{action:'reveal',expectedRevision:st.data.revision,roundId:rid});
        assert.equal(revealed.status,200);
      }
      const pollActors=[...roster.map((g,i)=>({g,worker:i%2?a:b,guest:true,i})),{g:host,worker:a,guest:false},{g:host,worker:b,guest:false}];
      const statePath='/sessions/'+sid+'/state';
      const waveStart=performance.now();
      const pollPromises=pollActors.map(async ({g,worker,guest,i})=>{
        const before=performance.now();
        const res=await req(worker,statePath,'GET',undefined,g.idToken);
        durations.push(performance.now()-before);
        if(res.status!==200){errors.push({wave,status:res.status,code:res.data?.error?.code});return;}
        const expected=wave<7?'ROUND_OPEN':wave<9?'ROUND_CLOSED':'ROUND_REVEALED';
        assert.equal(res.data.phase,expected);
        assert.equal(res.data.participants,100);
        assert.equal(res.data.round.rid,rid);
        if(wave<9)assert.equal(res.data.round.reveal,undefined,'no answer or distribution before reveal');
        else assert.equal(res.data.round.reveal.aggregate.submitted,100);
        if(guest&&wave>=4)assert.equal(res.data.me.receipt?.tileId,'B01');
        observations.push({wave,guest});
      });
      // Start writes while the same wave of authenticated screen reads is active.
      let writes;
      if(wave===3){
        overlappingPolls=pollPromises.length;
        submitStarted=performance.now();
        writes=Promise.all(roster.map((g,i)=>req(i%2?b:a,submit,'POST',{type:'select',tileId:'B01',idempotencyKey:'multi-round-'+i},g.idToken))).then(r=>{
          answerResults=r;submitElapsed=performance.now()-submitStarted;
          assert.ok(r.every(x=>x.status===200));
        });
      }
      await Promise.all([...pollPromises,...(writes?[writes]:[])]);
      console.info('Polling wave',wave+1,'phase:',wave<7?'open':wave<9?'closed':'revealed','elapsed ms:',Math.round(performance.now()-waveStart));
    }
    const sorted=durations.slice().sort((x,y)=>x-y), quantile=q=>sorted[Math.ceil(q*sorted.length)-1];
    const result={clients:102,plannedPolls:102*waveCount,completedPolls:durations.length,successfulPolls:observations.length,errors,
      intervalMs,elapsedMs:Math.round(performance.now()-roundStart),p50Ms:Math.round(quantile(.5)),p95Ms:Math.round(quantile(.95)),
      p99Ms:Math.round(quantile(.99)),maxMs:Math.round(sorted.at(-1)),over2s:durations.filter(x=>x>2000).length,
      simultaneousPollsAtSubmit:overlappingPolls,writes:counts(answerResults),writeMs:Math.round(submitElapsed)};
    console.info('POLL_LOAD_RESULT',JSON.stringify(result));
    assert.equal(errors.length,0);
    assert.equal(observations.length,102*waveCount);
    assert.ok(quantile(.95)<=2000,'p95 state latency must meet 2-second target');
    assert.ok(submitElapsed<=2000,'simultaneous responses complete within 2 seconds');
    assert.equal(answerResults.length,100);
    // Restart one independent process; the other remains live.
    const stopped=once(a.child,'exit');a.child.kill('SIGTERM');await stopped;
    const c=await boot();assert.notEqual(c.pid,a.pid);
    const st=await req(c,'/sessions/'+sid+'/state');
    assert.equal(st.status,200);assert.equal(st.data.participants,100);
    assert.equal(st.data.phase,'ROUND_REVEALED');
    assert.equal(st.data.round.reveal.aggregate.privacySuppressed,true); // single row: hidden (v0.5.9)
    assert.equal(st.data.round.reveal.aggregate.counts,undefined);
    assert.equal(st.data.round.reveal.aggregate.submitted,100);
    console.info('Cross-process recovery, sustained polling, receipt and reveal: PASS');
  });
}
