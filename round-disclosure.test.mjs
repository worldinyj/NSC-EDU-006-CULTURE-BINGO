import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MemoryGame,discloseRoundAggregate} from './game.mjs';
import {loadPacks} from './server.mjs';
const hidden=a=>assert.equal(discloseRoundAggregate(a).privacySuppressed,true);
test('round distribution: hidden as a whole below the small-group rule',()=>{
 hidden({submitted:9,selected:9,pass:0,absent:0,counts:{B01:5,B02:4}});          // < 10 selections
 hidden({submitted:12,selected:12,pass:0,absent:0,counts:{B01:12}});             // one row only
 hidden({submitted:12,selected:12,pass:0,absent:0,counts:{B01:10,B02:2}});       // a row under 3
 hidden({submitted:12,selected:10,pass:2,absent:0,counts:{B01:5,B02:5}});        // pass row under 3
 const h=discloseRoundAggregate({submitted:9,selected:9,pass:0,absent:1,counts:{B01:5,B02:4}});
 assert.deepEqual(Object.keys(h).sort(),['privacySuppressed','submitted']);      // no partial rows, no pass/absent
 const shown=discloseRoundAggregate({submitted:16,selected:13,pass:3,absent:4,counts:{B01:10,B02:3}});
 assert.deepEqual(shown,{submitted:16,pass:3,absent:4,counts:{B01:10,B02:3},suppressed:false});
});
test('round close: deadline and instructor close at the same instant finalize exactly once',()=>{
 let now=1000;const g=new MemoryGame(loadPacks(),{clock:()=>now});
 const s=g.create('host',{packId:'BINGO-DEMO-001',durationSec:10});
 for(const x of ['a','b','c'])g.join(s.code,x);
 g.command(s,'host',{action:'start',expectedRevision:s.revision});const r=s.rounds[0];
 g.submit(s,r.rid,'a',{type:'pass',tileId:null,idempotencyKey:'race-pass-a'});
 const before=s.revision;now=r.deadlineAt;
 // Host saw the open round (old revision) and presses close exactly at the deadline.
 const stale=before;g.get(s.sid);                   // auto close wins first
 assert.equal(s.phase,'ROUND_CLOSED');assert.equal(s.revision,before+1);
 const closedAt=r.closedAt,aggregate=r.aggregate;
 assert.throws(()=>g.command(s,'host',{action:'close',expectedRevision:stale}),{code:'STATE_CONFLICT'});
 assert.throws(()=>g.command(s,'host',{action:'close',expectedRevision:s.revision}),{code:'BAD_STATE'});
 g.expireRound(s);g.close(s);
 assert.equal(r.closedAt,closedAt);assert.equal(r.aggregate,aggregate);assert.equal(s.revision,before+1);
 assert.equal(aggregate.submitted,1);
 assert.throws(()=>g.submit(s,r.rid,'b',{type:'pass',tileId:null,idempotencyKey:'race-late-b'}),{code:'ROUND_CLOSED'});
 // Reverse order: manual close first, then the deadline passes.
 const s2=g.create('host',{packId:'BINGO-DEMO-001',durationSec:10});g.join(s2.code,'a');
 g.command(s2,'host',{action:'start',expectedRevision:s2.revision});const r2=s2.rounds[0];
 now=r2.deadlineAt-1;g.command(s2,'host',{action:'close',expectedRevision:s2.revision});
 const rev2=s2.revision,closed2=r2.closedAt;now=r2.deadlineAt+5000;g.get(s2.sid);
 assert.equal(s2.revision,rev2);assert.equal(r2.closedAt,closed2);
});
test('round reveal: learner, host and projector-facing state never show a partial small distribution',()=>{
 let now=1000;const g=new MemoryGame(loadPacks(),{clock:()=>now});
 const s=g.create('host',{packId:'BINGO-DEMO-001',durationSec:10});
 const ids=Array.from({length:6},(_,i)=>'p'+i);for(const x of ids)g.join(s.code,x);
 g.command(s,'host',{action:'start',expectedRevision:s.revision});const r=s.rounds[0];
 ids.forEach((x,i)=>{const tile=s.players.get(x).board.find(t=>t==='B01')??s.players.get(x).board[0];g.submit(s,r.rid,x,{type:'select',tileId:i<4?'B01':tile,idempotencyKey:'disclose-'+x});});
 g.command(s,'host',{action:'close',expectedRevision:s.revision});
 assert.equal(g.publicState(s,'host').round.reveal,undefined);assert.equal(g.publicState(s,'p0').round.reveal,undefined);
 g.command(s,'host',{action:'reveal',expectedRevision:s.revision});
 for(const who of ['host','p0','p5']){const a=g.publicState(s,who).round.reveal.aggregate;assert.equal(a.privacySuppressed,true);assert.equal(a.counts,undefined);assert.equal(a.pass,undefined);}
});
test('round reveal: a distribution that meets the rule is shown in full to every view',()=>{
 let now=1000;const g=new MemoryGame(loadPacks(),{clock:()=>now});
 const s=g.create('host',{packId:'BINGO-DEMO-001',durationSec:10});
 const ids=Array.from({length:14},(_,i)=>'q'+i);for(const x of ids)g.join(s.code,x);
 g.command(s,'host',{action:'start',expectedRevision:s.revision});const r=s.rounds[0];
 ids.forEach((x,i)=>{if(i<13)g.submit(s,r.rid,x,{type:'select',tileId:i<10?'B01':'B02',idempotencyKey:'shown-'+x});});
 g.command(s,'host',{action:'close',expectedRevision:s.revision});g.command(s,'host',{action:'reveal',expectedRevision:s.revision});
 for(const who of ['host','q0','q13'])assert.deepEqual(g.publicState(s,who).round.reveal.aggregate,{submitted:13,pass:0,absent:1,counts:{B01:10,B02:3},suppressed:false});
});
