import test from 'node:test';
import assert from 'node:assert/strict';
import { FirestoreGameRepository } from './firestore-repository.mjs';
import { InMemoryFirestoreDouble } from './test-firestore-double.mjs';
import { loadPacks } from './server.mjs';

test('state counts are exact without returning submission documents; frozen count and receipts remain private and durable', async()=>{
  const db=new InMemoryFirestoreDouble();
  let now=100000;
  const repo=new FirestoreGameRepository({db,packs:loadPacks(),clock:()=>now});
  const host='host', guests=['g1','g2','g3','g4','g5'];
  const lobby=await repo.createSession(host,{packId:'BINGO-DEMO-001',roundCount:5,durationSec:60});
  for(const g of guests)await repo.joinSession(lobby.code,g);
  const joined=await repo.getPublicState(lobby.sid,host);
  const opened=await repo.command(lobby.sid,host,{action:'start',expectedRevision:joined.revision});
  const sid=lobby.sid,rid=opened.round.rid,collectionPath='sessions/'+sid+'/rounds/'+rid+'/submissions';
  const payloads=guests.slice(0,4).map((g,i)=>i===3?{type:'pass',idempotencyKey:'count-test-'+i}:{type:'select',tileId:'B01',idempotencyKey:'count-test-'+i});
  const submitted=await Promise.all(payloads.map((p,i)=>repo.submit(sid,rid,guests[i],p)));
  const sample=async(action)=>{db.readEvents.length=0;const result=await action();const events=db.readEvents.slice();return {result,events};};
  const open=await sample(()=>Promise.all([repo.getPublicState(sid,host),...guests.map(g=>repo.getPublicState(sid,g))]));
  assert.equal(open.result.length,6);
  assert.ok(open.result.every(x=>x.round.submittedCount===4&&x.round.reveal===undefined));
  assert.equal(open.events.filter(e=>e.kind==='count'&&e.path===collectionPath).length,6);
  // Six caller-specific state reads plus one shared deadline precheck.
  assert.equal(open.events.filter(e=>e.kind==='point'&&e.path==='sessions/'+sid).length,7);
  assert.equal(open.events.filter(e=>e.kind==='point'&&e.path==='sessions/'+sid+'/rounds/'+rid).length,7);
  assert.equal(open.events.filter(e=>e.kind==='collection'&&e.path===collectionPath).length,0);
  assert.equal(open.events.filter(e=>e.kind==='point'&&e.path.startsWith(collectionPath+'/')).length,5);
  assert.deepEqual(open.result[1].me.receipt,{type:submitted[0].type,tileId:submitted[0].tileId,receivedAt:submitted[0].receivedAt});
  assert.equal(open.result[5].me.receipt,null);
  assert.equal(open.result[0].me,undefined);
  const closed=await sample(()=>repo.command(sid,host,{action:'close',expectedRevision:open.result[0].revision,roundId:rid}));
  assert.equal(closed.result.round.reveal,undefined);
  assert.equal(closed.events.filter(e=>e.kind==='collection'&&e.path===collectionPath).length,1,'close must keep one full scan for tally');
  const frozen=await sample(()=>Promise.all([repo.getPublicState(sid,host),...guests.map(g=>repo.getPublicState(sid,g))]));
  assert.ok(frozen.result.every(x=>x.round.submittedCount===4&&x.round.reveal===undefined));
  assert.equal(frozen.events.filter(e=>['count','collection'].includes(e.kind)&&e.path===collectionPath).length,0);
  assert.equal(frozen.events.filter(e=>e.kind==='point'&&e.path.endsWith('/results/aggregate')).length,6);
  const replay=await repo.submit(sid,rid,guests[0],payloads[0]);
  assert.deepEqual(replay,submitted[0]);
  await assert.rejects(repo.submit(sid,rid,guests[4],{type:'pass',idempotencyKey:'count-late-5'}),e=>e.code==='ROUND_CLOSED');
  const revealed=await repo.command(sid,host,{action:'reveal',expectedRevision:closed.result.revision,roundId:rid});
  assert.deepEqual(revealed.round.reveal.aggregate,{submitted:4,pass:1,absent:1,counts:{B01:3},suppressed:false});
  const next=await repo.command(sid,host,{action:'next',expectedRevision:revealed.revision,roundId:rid});
  assert.equal(next.round.submittedCount,0);assert.equal(next.round.reveal,undefined);
  assert.equal((await repo.getPublicState(sid,guests[0])).me.receipt,null);
});

test('concurrent deadline checks close once per process and do not refetch submissions after close',async()=>{
  const db=new InMemoryFirestoreDouble();let now=100000;
  const repo=new FirestoreGameRepository({db,packs:loadPacks(),clock:()=>now});
  const host='host';const lobby=await repo.createSession(host,{packId:'BINGO-DEMO-001',roundCount:5,durationSec:10});
  const guests=Array.from({length:20},(_,i)=>'guest-'+i);
  for(const g of guests)await repo.joinSession(lobby.code,g);
  const joined=await repo.getPublicState(lobby.sid,host);
  const opened=await repo.command(lobby.sid,host,{action:'start',expectedRevision:joined.revision});
  const sid=lobby.sid,rid=opened.round.rid;
  await repo.submit(sid,rid,guests[0],{type:'pass',idempotencyKey:'timed-pass-0'});
  now=opened.round.deadlineAt;
  db.readEvents.length=0;
  const result=await Promise.all([repo.getPublicState(sid,host),...guests.map(g=>repo.getPublicState(sid,g))]);
  assert.ok(result.every(x=>x.phase==='ROUND_CLOSED'&&x.round.submittedCount===1&&x.round.reveal===undefined));
  assert.equal(new Set(result.map(x=>x.revision)).size,1);
  assert.equal(db.readEvents.filter(e=>e.kind==='collection'&&e.path.endsWith('/submissions')).length,1);
  assert.equal(repo.expiryFlights.size,0);
  await assert.rejects(repo.submit(sid,rid,guests[1],{type:'pass',idempotencyKey:'timed-late-1'}),e=>e.code==='ROUND_CLOSED');
});

test('failed deadline precheck is evicted and the next read closes with persisted tally',async()=>{
  const db=new InMemoryFirestoreDouble();let now=100000;
  const repo=new FirestoreGameRepository({db,packs:loadPacks(),clock:()=>now});
  const lobby=await repo.createSession('host',{packId:'BINGO-DEMO-001',roundCount:5,durationSec:10});
  await repo.joinSession(lobby.code,'learner');
  const opened=await repo.command(lobby.sid,'host',{action:'start',expectedRevision:lobby.revision});
  await repo.submit(lobby.sid,opened.round.rid,'learner',{type:'pass',idempotencyKey:'recover-pass-0'});
  now=opened.round.deadlineAt;
  const original=db.runTransaction.bind(db);
  let failures=0;
  db.runTransaction=async(fn)=>{failures++;throw new Error('synthetic transient transaction failure');};
  const failed=await Promise.allSettled([repo.getPublicState(lobby.sid,'host'),repo.getPublicState(lobby.sid,'learner')]);
  assert.ok(failed.every(x=>x.status==='rejected'));
  assert.equal(failures,1);assert.equal(repo.expiryFlights.size,0);
  db.runTransaction=original;
  const closed=await repo.getPublicState(lobby.sid,'host');
  assert.equal(closed.phase,'ROUND_CLOSED');assert.equal(closed.round.submittedCount,1);
  assert.equal(closed.round.reveal,undefined);
  assert.equal(repo.expiryFlights.size,0);
});

test('persisted stale closing claim is recoverable across independent repositories, with one immutable tally',async()=>{
  const db=new InMemoryFirestoreDouble();let now=100000;
  const opts={db,packs:loadPacks(),clock:()=>now};
  const a=new FirestoreGameRepository(opts),b=new FirestoreGameRepository(opts);
  const lobby=await a.createSession('host',{packId:'BINGO-DEMO-001',roundCount:5,durationSec:10});
  await a.joinSession(lobby.code,'learner');
  const opened=await a.command(lobby.sid,'host',{action:'start',expectedRevision:lobby.revision});
  const rid=opened.round.rid;
  const input={type:'pass',idempotencyKey:'recover-stale-claim'};
  const receipt=await a.submit(lobby.sid,rid,'learner',input);
  now=opened.round.deadlineAt+3001;
  await db.collection('sessions').doc(lobby.sid).collection('rounds').doc(rid).update({
    closeClaim:{token:'crashed-worker',deadlineAt:opened.round.deadlineAt,until:opened.round.deadlineAt+3000}
  });
  db.readEvents.length=0;
  const result=await Promise.all([a.getPublicState(lobby.sid,'host'),b.getPublicState(lobby.sid,'learner')]);
  assert.ok(result.every(x=>x.phase==='ROUND_CLOSED'&&x.round.submittedCount===1&&x.round.reveal===undefined));
  assert.equal(result[0].revision,result[1].revision);
  assert.equal(db.readEvents.filter(e=>e.kind==='collection'&&e.path.endsWith('/submissions')).length,1);
  assert.equal((await db.collection('sessions').doc(lobby.sid).collection('rounds').doc(rid).get()).data().closeClaim,null);
  assert.deepEqual(await b.submit(lobby.sid,rid,'learner',input),receipt);
});
