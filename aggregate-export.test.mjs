import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildAggregateExport} from './client/src/api/aggregateExport.ts';
import {buildPracticeSummary,MemoryGame} from './game.mjs';
const bundle=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const pack=bundle.packs[0];
const rows=()=>[5,4,3].map((count,i)=>({tileId:pack.tiles[i].id,label:pack.tiles[i].label,count}));
const state=()=>({role:'host',phase:'FINISHED',practiceCollection:'closed',participants:12,
  practiceSummary:{kind:'distribution',rows:rows()}});
const deny=(s,reason='privacy-protected')=>assert.deepEqual(buildAggregateExport(s),{kind:'withheld',reason});

test('qualifying 12-person 5/4/3 distribution exports only safe whitelisted fields',()=>{
  const s=state();
  Object.assign(s,{sid:'session-secret',code:'999999',serverNow:7123123,pack:{title:'Private title'},round:{scenario:'hidden'},me:{name:'learner'},score:42,teamResults:['team'],other:{rawChoices:['x']}});
  s.practiceSummary.personalId='private';
  s.practiceSummary.rows[0].name='learner';
  s.practiceSummary.rows[0].sourceRef='untrusted source';
  const out=buildAggregateExport(s);
  assert.deepEqual(out,{kind:'distribution',document:{schema:'nsc006-practice-aggregate-v1',classification:'development-class-aggregate',rows:rows().map(({label,count})=>({label,count}))}});
  assert.doesNotMatch(JSON.stringify(out),/tileId|session-secret|999999|7123123|Private title|hidden|learner|score|team|sourceRef|private/);
  // All actual bundle tile labels must remain eligible.
  for(const p of bundle.packs){
    const demo=state();demo.practiceSummary.rows=[5,4,3].map((count,i)=>({tileId:p.tiles[i].id,label:p.tiles[i].label,count}));
    assert.equal(buildAggregateExport(demo).kind,'distribution',p.packId);
    for(const tile of p.tiles){
      const next=state();
      next.practiceSummary.rows[0]={tileId:'B01',label:tile.label,count:5};
      const alternatives=bundle.packs.flatMap(p=>p.tiles).map(t=>t.label).filter(label=>label!==tile.label);
      next.practiceSummary.rows[1].label=alternatives[0];next.practiceSummary.rows[2].label=alternatives[1];
      assert.equal(buildAggregateExport(next).kind,'distribution',tile.label);
    }
  }
});
test('real MemoryGame host publicState passes; guest cannot export; source frozen summary retained',()=>{
  const game=new MemoryGame([pack],{clock:()=>1000});
  const s=game.create('host-actor',{packId:pack.packId,roundCount:5});
  for(let i=0;i<12;i++)game.join(s.code,'guest-'+i);
  s.phase='FINISHED';
  const choices=[...Array(5).fill('B01'),...Array(4).fill('B02'),...Array(3).fill('B03')];
  s.practiceSummary=buildPracticeSummary(pack,choices,s.players.size);
  const host=game.publicState(s,'host-actor');
  assert.equal(buildAggregateExport(host).kind,'distribution');
  deny(game.publicState(s,'guest-0'),'not-eligible');
  assert.deepEqual(s.practiceSummary,buildPracticeSummary(pack,choices,12));
});
test('role/phase/closed and preview gate, including malformed preview flags',()=>{
  for(const patch of [{role:'guest'},{role:'admin'},{phase:'ROUND_REVEALED'},{phase:'CANCELLED'},{practiceCollection:'open'},{previewOnly:true},{previewOnly:'false'},{previewOnly:undefined},{realParticipantsAllowed:false},{realParticipantsAllowed:'true'}]){
    deny({...state(),...patch},'not-eligible');
  }
  deny(null,'not-eligible');deny([], 'not-eligible');
  assert.equal(buildAggregateExport({...state(),previewOnly:false,realParticipantsAllowed:true}).kind,'distribution');
});
test('small groups, insufficient total, nonresponse threshold and out-of-range counts never leak numbers',()=>{
  for(const mutate of [
    s=>s.participants=9,s=>s.participants=101,s=>s.participants=11.5,s=>s.participants='12',
    s=>s.practiceSummary={kind:'withheld',rows:rows()},
    s=>delete s.practiceSummary,
    s=>s.practiceSummary.rows=[{tileId:'B01',label:'하나',count:12}],
    s=>s.practiceSummary.rows[0].count=2,
    s=>s.practiceSummary.rows[0].count=5.5,
    s=>s.practiceSummary.rows[0].count='5',
    s=>s.practiceSummary.rows[0].count=100,
    s=>s.practiceSummary.rows[0].count=NaN,
    s=>s.participants=11,
    s=>s.participants=13,s=>s.participants=14,
    s=>s.practiceSummary.rows=Array.from({length:3},(_,i)=>({...rows()[i],count:3})),
  ]){const s=state();mutate(s);deny(s);}
  assert.equal(buildAggregateExport({...state(),participants:15}).kind,'distribution');
  const high=state();high.participants=100;high.practiceSummary.rows[0].count=93;
  assert.equal(buildAggregateExport(high).kind,'distribution');
});
test('duplicates, malformed IDs, personal/credential/formula-like labels and hidden fields never leak',()=>{
  for(const mutate of [
    s=>s.practiceSummary.rows[1].tileId='B01',
    s=>s.practiceSummary.rows[1].tileId='learner-123',
    s=>s.practiceSummary.rows[1].label=s.practiceSummary.rows[0].label,
    s=>s.practiceSummary.rows[1].label=' =SUM(1,1)',
    s=>s.practiceSummary.rows[1].label='=1+1',
    s=>s.practiceSummary.rows[1].label='+123',
    s=>s.practiceSummary.rows[1].label='-X',
    s=>s.practiceSummary.rows[1].label='@test',
    s=>s.practiceSummary.rows[1].label='demo@example.invalid',
    s=>s.practiceSummary.rows[1].label='010-1234-5678',
    s=>s.practiceSummary.rows[1].label='1234567890',
    s=>s.practiceSummary.rows[1].label='Bearer token',
    s=>s.practiceSummary.rows[1].label='password ABC',
    s=>s.practiceSummary.rows[1].label='비밀번호',
    s=>s.practiceSummary.rows[1].label='홍길동',
    s=>s.practiceSummary.rows[1].label='새로운 행동 문구',
    s=>s.practiceSummary.rows[1].label='행동\t다음',
    s=>s.practiceSummary.rows[1].label='행동\u202E다음',
    s=>s.practiceSummary.rows[1].label='가'.repeat(51),
    s=>s.practiceSummary.rows[1].label='한글  ',
    s=>s.practiceSummary.rows[1].label='＜수식＞',
  ]){const s=state();mutate(s);deny(s);}
});
test('output and input are independent; hostile getters and sparse rows do not leak',()=>{
  const s=state();const result=buildAggregateExport(s);assert.equal(result.kind,'distribution');
  const before=JSON.stringify(result);
  s.practiceSummary.rows[0].label='변경됨';s.practiceSummary.rows[0].count=2;assert.equal(JSON.stringify(result),before);
  const fresh=state();const out=buildAggregateExport(fresh);out.document.rows[0].label='changed';assert.equal(fresh.practiceSummary.rows[0].label,pack.tiles[0].label);
  let invoked=false;const hostile=state();
  Object.defineProperty(hostile.practiceSummary.rows[0],'count',{get(){invoked=true;return 5;}});
  deny(hostile);assert.equal(invoked,false);
  const sparse=state();delete sparse.practiceSummary.rows[1];deny(sparse);
});
