import test from 'node:test';
import assert from 'node:assert/strict';
import {createSyntheticStagingRuntime} from './staging-session-runtime.mjs';
import {makeStagingRuntimeFixture} from './staging-runtime-fixture.mjs';

const setup=()=>{
  const {releasePin,evidencePin,input,selection}=makeStagingRuntimeFixture();
  return {releasePin,evidencePin,input,selection,options:{releasePin,evidencePin,input}};
};
const code=expected=>error=>error?.code===expected;
const command=(host,action)=>{
  const s=host.state();
  return host.command({action,expectedRevision:s.revision,...s.round?{roundId:s.round.rid}:{}});
};

test('default blocked; both external pins and exact synthetic candidate required; no injected catalog/game/clock',()=>{
  const f=setup();
  for(const args of [
    undefined,{},null,{releasePin:f.releasePin},{releasePin:f.releasePin,input:f.input},
    {...f.options,loader:()=>({})},{...f.options,game:{}},{...f.options,clock:()=>0},
  ])assert.throws(()=>createSyntheticStagingRuntime(args),code('STAGING_SESSION_RUNTIME_INVALID'));
  const bad=structuredClone(f.options);bad.evidencePin.evidenceSha256='0'.repeat(64);
  assert.throws(()=>createSyntheticStagingRuntime(bad),code('STAGING_SESSION_CATALOG_INVALID'));
  const mixed=makeStagingRuntimeFixture({sourceType:'mixed'});
  assert.throws(()=>createSyntheticStagingRuntime({releasePin:mixed.releasePin,evidencePin:mixed.evidencePin,input:mixed.input}),code('STAGING_SESSION_CATALOG_INVALID'));
  const get={...f.options};let called=false;Object.defineProperty(get,'releasePin',{enumerable:true,get(){called=true;return f.releasePin;}});
  assert.throws(()=>createSyntheticStagingRuntime(get),code('STAGING_SESSION_RUNTIME_INVALID'));
  assert.equal(called,false);
  const proxy=new Proxy(f.options,{ownKeys(){throw Error('raw-secret-error');}});
  assert.throws(()=>createSyntheticStagingRuntime(proxy),code('STAGING_SESSION_RUNTIME_INVALID'));
});

test('metadata exact pinned catalog only; no implicit latest/draft fallback, wrong hash/evidence/version rejected then correct session succeeds',()=>{
  const f=setup(),r=createSyntheticStagingRuntime(f.options);
  assert.equal(r.summary.runtimeAvailable,false);
  assert.equal(r.summary.deployAllowed,false);assert.equal(r.summary.releaseExecuted,false);
  assert.equal(r.summary.inProcessSyntheticSessionAvailable,true);assert.equal(r.summary.realParticipantsAllowed,false);
  assert.deepEqual(r.listPacks(),[f.selection]);assert.ok(Object.isFrozen(r.listPacks()));
  assert.ok(Object.isFrozen(r.listPacks()[0]));
  assert.deepEqual(Object.keys(r).sort(),['createGuest','createSession','listPacks','summary']);
  assert.throws(()=>r.createGuest(),code('SYNTHETIC_SESSION_REQUIRED'));
  for(const selection of [
    undefined,{}, {packId:f.selection.packId},
    {...f.selection,version:2}, // unsigned newer same ID must not fall back
    {...f.selection,packId:'SYN-RUNTIME-DRAFT'}, // separate unsigned draft
    {...f.selection,hash:'0'.repeat(64)},{...f.selection,evidenceHash:'0'.repeat(64)},
    {...f.selection,pack:{}},{...f.selection,latest:true},new Proxy(f.selection,{ownKeys(){throw Error('raw-secret-error');}}),
  ])assert.throws(()=>r.createSession(selection),code('EXACT_EVIDENCE_BOUND_PACK_REQUIRED'));
  // Candidate mutation cannot alter the captured catalog.
  f.input.candidate.bundle.packs[0].rounds[0].scenario='TAMPERED AFTER PIN VALIDATION';
  const host=r.createSession(f.selection);
  const lobby=host.state();
  assert.deepEqual(lobby.catalogSelection,f.selection);
  assert.equal(lobby.pack.draft,true);assert.equal(lobby.pack.version,f.selection.version);
  assert.equal(lobby.approvedForProduction,false);assert.equal(lobby.releaseExecuted,false);
  assert.equal(lobby.syntheticOnly,true);assert.equal(lobby.realParticipantsAllowed,false);
  assert.throws(()=>r.createSession(f.selection),code('SYNTHETIC_SESSION_ALREADY_CREATED'));
  assert.deepEqual(Object.keys(host).sort(),['command','state']);
});

test('runtime-minted host/guest capabilities isolate actors and instances; views detached from live state',()=>{
  const f=setup(),r=createSyntheticStagingRuntime(f.options),other=createSyntheticStagingRuntime(f.options);
  const host=r.createSession(f.selection),otherHost=other.createSession(f.selection);
  const guest=r.createGuest(),outsider=r.createGuest();
  assert.deepEqual(Object.keys(guest).sort(),['join','practice','state','submit']);
  assert.equal(guest.command,undefined);
  assert.throws(()=>guest.state(),code('SYNTHETIC_NOT_JOINED'));
  assert.throws(()=>guest.join('000000'),code('SESSION_NOT_FOUND'));
  const first=guest.join(host.state().code);
  assert.equal(first.role,'guest');assert.equal(host.state().me,undefined);
  assert.throws(()=>outsider.state(),code('SYNTHETIC_NOT_JOINED'));
  assert.throws(()=>host.command({action:'start',expectedRevision:host.state().revision,actor:'host'}),code('SYNTHETIC_OPERATION_INVALID'));
  first.me.board[0].label='MUTATE';first.settings.roundCount=1;first.catalogSelection.version=2;
  assert.notEqual(guest.state().me.board[0].label,'MUTATE');assert.equal(host.state().settings.roundCount,5);
  assert.equal(host.state().catalogSelection.version,f.selection.version);
  assert.equal(otherHost.state().participants,0);assert.equal(host.state().participants,1);
  assert.throws(()=>host.command({action:'reveal',expectedRevision:host.state().revision}),code('BAD_STATE'));
  assert.doesNotMatch(JSON.stringify(host.state()),/owner|privateKey|publicKeyPem|signature|idempotencyKey/);
});

test('five synthetic rounds: before reveal no answers, immutable distinct receipts, post-close late rejection and small practice withheld',()=>{
  const f=setup(),r=createSyntheticStagingRuntime(f.options),host=r.createSession(f.selection);
  const guests=Array.from({length:8},()=>r.createGuest());
  for(const g of guests)g.join(host.state().code);
  assert.equal(host.state().participants,8);
  command(host,'start');
  let receipts=0,replays=0;
  for(let i=0;i<5;i++){
    const h=host.state();assert.equal(h.round.index,i+1);
    assert.equal(h.phase,'ROUND_OPEN');assert.equal(h.round.reveal,undefined);
    assert.throws(()=>command(host,'reveal'),code('BAD_STATE'));
    for(const [j,g] of guests.entries()){
      const own=g.state();
      assert.equal(own.round.reveal,undefined);assert.equal(own.me.recognized,undefined);assert.equal(own.me.receipt,null);
      // First simulated guest selects a visible board tile; everyone else passes.
      const req={type:j===0?'select':'pass',tileId:j===0?own.me.board.find(t=>!own.me.marked.includes(t.id)).id:null,idempotencyKey:'synthetic-'+i+'-'+j};
      const a=g.submit(h.round.rid,req);receipts++;
      assert.deepEqual(Object.keys(a).sort(),['receivedAt','roundId','status','tileId','type']);
      assert.equal(a.status,'accepted');assert.equal(a.tileId,req.tileId);
      assert.deepEqual(g.submit(h.round.rid,req),a);replays++;
      assert.throws(()=>g.submit(h.round.rid,{...req,idempotencyKey:'synthetic-conflicting-'+i+'-'+j}),code('ALREADY_SUBMITTED'));
    }
    assert.equal(host.state().round.submittedCount,8);
    command(host,'close');assert.equal(host.state().round.reveal,undefined);
    // An existing receipt remains immutable and a conflicting late write cannot change it.
    assert.throws(()=>guests[1].submit(h.round.rid,{type:'pass',tileId:null,idempotencyKey:'synthetic-late-'+i}),code('ALREADY_SUBMITTED'));
    const revealed=command(host,'reveal');
    assert.ok(revealed.round.reveal.accepted.length>=1);
    assert.equal(revealed.round.reveal.aggregate.submitted,8);
    revealed.round.reveal.accepted[0].label='MUTATE';
    revealed.round.reveal.sourceRefs.push('MUTATE');
    assert.notEqual(host.state().round.reveal.accepted[0].label,'MUTATE');
    assert.ok(!host.state().round.reveal.sourceRefs.includes('MUTATE'));
    if(i!==4){assert.throws(()=>command(host,'finish'),code('SYNTHETIC_FIVE_ROUNDS_REQUIRED'));command(host,'next');}
    else command(host,'finish');
  }
  assert.equal(receipts,40);assert.equal(replays,40);assert.equal(host.state().phase,'FINISHED');
  for(const g of guests){g.practice(g.state().me.board[0].id);assert.equal(g.state().practiceCollection,'open');assert.equal(g.state().practiceSummary,undefined);}
  const closed=command(host,'closePractice');
  assert.deepEqual(closed.practiceSummary,{kind:'withheld'});
  assert.equal(command(host,'closePractice').revision,closed.revision);
  assert.equal(guests[0].state().practiceSummary,undefined);
  assert.throws(()=>guests[0].practice('B01'),code('PRACTICE_CLOSED'));
});

test('separate synthetic fault drill: unsubmitted late request rejected, cancelled session cannot reveal',()=>{
  const f=setup(),r=createSyntheticStagingRuntime(f.options),host=r.createSession(f.selection);
  const g=r.createGuest();g.join(host.state().code);
  command(host,'start');const h=host.state();
  command(host,'close');
  assert.throws(()=>g.submit(h.round.rid,{type:'pass',tileId:null,idempotencyKey:'synthetic-delayed-first'}),code('ROUND_CLOSED'));
  assert.equal(host.state().round.submittedCount,0);assert.equal(host.state().round.reveal,undefined);
  command(host,'cancel');assert.equal(host.state().phase,'CANCELLED');
  assert.throws(()=>command(host,'reveal'),code('BAD_STATE'));
  assert.equal(host.state().round.reveal,undefined);
});
