import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareSyntheticRetentionProof,verifySyntheticRetentionProof} from './retention-synthetic-proof.mjs';
const fixture='SYNTHETIC_RETENTION_FIXTURE_ONLY',plannedAt=1000;
const session=(suffix,code,status='FINISHED',expiresAt=plannedAt)=>{
  const sid='fixture-session-'+suffix;
  return {id:sid,sid,status,expiresAt,code,syntheticFixture:true,descendants:[]};
};
const join=s=>({id:s.code,sessionId:s.sid,expiresAt:s.expiresAt,syntheticFixture:true});
function inv(){
  const s=session('one','111111'),prefix='sessions/'+s.sid;
  s.descendants=[prefix+'/private/content',prefix+'/participants/fixture-person',prefix+'/rounds/fixture-round',
    prefix+'/rounds/fixture-round/submissions/fixture-person',prefix+'/rounds/fixture-round/results/aggregate',
    prefix+'/practice/fixture-person',prefix+'/events/fixture-event'];
  return {sessions:[s],joinCodes:[join(s)]};
}
const prepare=inventory=>prepareSyntheticRetentionProof({inventory,plannedAt,fixture});
const verify=(planned,current=structuredClone(planned),reviewed=prepare(planned),now=plannedAt)=>verifySyntheticRetentionProof({reviewed,planned,current,now,fixture});

test('reviewed synthetic snapshot projects all known descendants in child-before-parent order, no writes or data leak',()=>{
  const planned=inv(),original=JSON.stringify(planned),reviewed=prepare(planned),p=verify(planned);
  assert.equal(reviewed.mode,'SYNTHETIC_RETENTION_REVIEW_RECEIPT');
  assert.deepEqual(reviewed.counts,{before:9,projectedRemovals:9});
  assert.equal(p.status,'VERIFIED_SYNTHETIC_PROJECTION');
  assert.equal(p.snapshotHash,reviewed.snapshotHash);assert.equal(p.actionOrderHash,reviewed.actionOrderHash);
  assert.deepEqual(p.beforeCounts,{sessions:1,private:1,participants:1,rounds:1,submissions:1,results:1,practice:1,events:1,joinCodes:1,unknown:0});
  assert.deepEqual(p.projectedRemovedCounts,p.beforeCounts);
  assert.ok(Object.values(p.projectedRemainingCounts).every(n=>n===0));
  assert.equal(p.childBeforeParentVerified,true);
  assert.equal(p.writes,0);assert.equal(p.deletes,0);assert.equal(p.approvedRetentionPolicy,false);
  assert.equal(JSON.stringify(planned),original);
  assert.doesNotMatch(JSON.stringify(p),/fixture-session|fixture-person|fixture-round|fixture-event|111111|sessions\//);
});
test('reused join code, orphan, active, unknown and conflict are preserved; only reviewed eligible root projected',()=>{
  const planned=inv(),old=planned.sessions[0],future=session('future',old.code,'LOBBY',2000);
  planned.joinCodes=[join(future),{id:'333333',sessionId:'fixture-missing',expiresAt:1000,syntheticFixture:true}];
  planned.sessions.push(future);
  const expiredActive=session('expired-active','222222','ROUND_OPEN');
  expiredActive.descendants=['sessions/'+expiredActive.sid+'/events/fixture-e'];
  planned.sessions.push(expiredActive);planned.joinCodes.push(join(expiredActive));
  const unknown=session('unknown','444444');
  unknown.descendants=['sessions/'+unknown.sid+'/fixture-extra/fixture-data'];
  planned.sessions.push(unknown);planned.joinCodes.push(join(unknown));
  const conflict=session('conflict','555555');
  planned.sessions.push(conflict);planned.joinCodes.push(join(conflict),{...join(conflict),id:'666666'});
  const proof=verify(planned);
  assert.equal(proof.projectedRemovedCounts.sessions,1);assert.equal(proof.projectedRemovedCounts.joinCodes,0);
  assert.equal(proof.projectedRemainingCounts.sessions,4);assert.equal(proof.projectedRemainingCounts.joinCodes,6);
  assert.equal(proof.projectedRemainingCounts.unknown,1);assert.equal(proof.projectedRemovedCounts.unknown,0);
  assert.equal(proof.reusedJoinCodesPreserved,1);assert.equal(proof.orphanOrUnmatchedJoinCodes,1);
  assert.equal(proof.sessionClassification.active,1);assert.equal(proof.sessionClassification.expiredNonterminal,1);
  assert.equal(proof.sessionClassification.unknownDescendant,1);assert.equal(proof.sessionClassification.joinConflict,1);
});
test('stale ordered metadata, changed descendants, status, join reuse and receipt/hash tampering fail closed',()=>{
  const planned=inv();
  for(const mutate of [
    v=>v.sessions[0].descendants.push('sessions/'+v.sessions[0].sid+'/events/fixture-new'),
    v=>v.sessions[0].descendants.reverse(),v=>v.sessions[0].status='ROUND_OPEN',
    v=>v.joinCodes[0].sessionId='fixture-other',v=>v.sessions.push(session('new','222222','LOBBY',2000)),
  ]){const fresh=structuredClone(planned);mutate(fresh);assert.throws(()=>verify(planned,fresh),{code:'STALE_RETENTION_PLAN'});}
  const reviewed=prepare(planned);
  reviewed.actionOrderHash='a'.repeat(64);
  assert.throws(()=>verify(planned,structuredClone(planned),reviewed),{code:'STALE_RETENTION_PLAN'});
  const future={sessions:[session('future','222222','FINISHED',2000)],joinCodes:[]};
  assert.throws(()=>verify(future,structuredClone(future),prepare(future),2000),{code:'STALE_RETENTION_PLAN'});
});
test('no eligible candidates withheld and nothing projected; exact snapshots untouched',()=>{
  const s=session('active','111111','ROUND_OPEN'),planned={sessions:[s],joinCodes:[join(s)]};
  const p=verify(planned);
  assert.equal(p.status,'WITHHELD_NO_ELIGIBLE_CANDIDATES');
  assert.ok(Object.values(p.projectedRemovedCounts).every(n=>n===0));
  assert.deepEqual(p.projectedRemainingCounts,p.beforeCounts);
  assert.equal(p.approvedRetentionPolicy,false);
});
test('invalid marker, nonfixture paths, unknown raw fields, missing ancestors and malformed metadata rejected safely',()=>{
  assert.throws(()=>prepareSyntheticRetentionProof({inventory:inv(),plannedAt,fixture:'INVALID'}),{code:'SYNTHETIC_FIXTURE_REQUIRED'});
  for(const mutate of [
    x=>x.sessions[0].id='production-session',
    x=>x.sessions[0].descendants[1]='sessions/'+x.sessions[0].sid+'/participants/real-person',
    x=>x.sessions[0].descendants.splice(2,1),
    x=>x.sessions[0].descendants.push(x.sessions[0].descendants[0]),
    x=>x.sessions[0].rawChoice='leak-me',
    x=>x.joinCodes[0].token='leak-me',
    x=>x.sessions[0].expiresAt='1000',
    x=>x.joinCodes.push({...x.joinCodes[0]}),
  ]){const v=inv();mutate(v);assert.throws(()=>prepare(v),e=>!e.message.includes('leak-me')&&['SYNTHETIC_PROOF_INVALID','SYNTHETIC_FIXTURE_REQUIRED'].includes(e.code));}
  const getter=inv();let invoked=false;Object.defineProperty(getter.sessions[0],'status',{enumerable:true,get(){invoked=true;return 'FINISHED';}});
  assert.throws(()=>prepare(getter),{code:'SYNTHETIC_PROOF_INVALID'});assert.equal(invoked,false);
});
