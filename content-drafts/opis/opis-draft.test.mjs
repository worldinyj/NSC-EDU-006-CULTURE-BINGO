import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUNDLE_PATH,OUT_PATH,ACTIVE_BUNDLE_PATH,buildArchiveJson,buildActiveBundleJson,buildOpisPacks,SCREEN_TEXT_DENY,SOURCE_HOSTS} from './build-opis.mjs';
import {loadPacks} from '../../server.mjs';
import {MemoryGame} from '../../game.mjs';
import {EVENTS} from './opis-source.mjs';

const bundle=JSON.parse(readFileSync(BUNDLE_PATH,'utf8'));

test('OPIS draft archive is deterministic and matches the committed file',()=>{
  assert.equal(buildArchiveJson(bundle),buildArchiveJson(bundle));
  assert.equal(readFileSync(OUT_PATH,'utf8'),buildArchiveJson(bundle),'run node content-drafts/opis/build-opis.mjs');
});
test('every OPIS draft pack passes the game draft validator as opis_derived with one public source per round',()=>{
  const packs=buildOpisPacks(bundle);
  assert.equal(packs.length,3);
  for(const p of packs){
    assert.equal(p.sourceType,'opis_derived');assert.equal(p.status,'draft');assert.equal(p.review,null);
    assert.equal(p.tiles.length,9);assert.ok(p.rounds.length>=5&&p.rounds.length<=12);
    for(const r of p.rounds){
      assert.equal(r.opisSources.length,1);
      assert.equal(new URL(r.opisSources[0].url).hostname,'opis.kins.re.kr');
      assert.match(r.opisSources[0].eventId,/^OPIS 관리번호 /);
    }
  }
  const used=new Set(packs.flatMap(p=>p.rounds.map(r=>r.opisSources[0].eventId)));
  assert.deepEqual([...used].sort(),Object.values(EVENTS).map(e=>e.eventId).sort(),'every listed event is used');
});
test('screen text names no plant, date, unit figure or operating instruction',()=>{
  for(const p of buildOpisPacks(bundle)){
    for(const s of [p.title,...p.tiles.map(t=>t.label),...p.rounds.flatMap(r=>[r.scenario,r.explanation])])
      assert.doesNotMatch(s,SCREEN_TEXT_DENY,s);
  }
});
test('shipped default bundle stays fictional-only; the OPIS packs are switched on through the development bundle',()=>{
  assert.ok(bundle.packs.every(p=>p.sourceType==='user_guidelines_fictional_example'&&!p.packId.startsWith('BINGO-OPIS-')));
  assert.equal(readFileSync(ACTIVE_BUNDLE_PATH,'utf8'),buildActiveBundleJson(bundle),'run node content-drafts/opis/build-opis.mjs');
  const packs=loadPacks({bundlePath:ACTIVE_BUNDLE_PATH,sourceHosts:SOURCE_HOSTS});
  assert.equal(packs.filter(p=>p.packId.startsWith('BINGO-OPIS-')).length,3);
  assert.equal(packs.length,bundle.packs.length+3);
  assert.throws(()=>loadPacks({bundlePath:ACTIVE_BUNDLE_PATH,sourceHosts:new Set()}),'OPIS sources need the explicit host allow-list');
  const launcher=readFileSync(new URL('../../preview-dev.mjs',import.meta.url),'utf8');
  assert.match(launcher,/content-bundle\.with-opis\.json/);assert.match(launcher,/OPIS_PACKS !== '0'/);
});
test('a revealed OPIS round shows its public report source; a fictional round shows none',()=>{
  let now=1000;const packs=loadPacks({bundlePath:ACTIVE_BUNDLE_PATH,sourceHosts:SOURCE_HOSTS});
  const g=new MemoryGame(packs,{clock:()=>now});
  const play=packId=>{const s=g.create('host',{packId,durationSec:10});g.join(s.code,'a');g.command(s,'host',{action:'start',expectedRevision:s.revision});
    now=s.rounds[0].deadlineAt;g.get(s.sid);g.command(s,'host',{action:'reveal',expectedRevision:s.revision});return g.publicState(s,'a').round.reveal;};
  const opis=play('BINGO-OPIS-WORKMGMT-001');
  assert.deepEqual(opis.publicSources,[{eventId:'OPIS 관리번호 월성2호기-2023-03',documentTitle:'월성2호기 예비디젤발전기 자동기동(2023.04.05.) 사건조사 보고서(공개용)'}]);
  assert.equal(Object.hasOwn(opis.publicSources[0],'url'),false);
  assert.equal(Object.hasOwn(play(bundle.packs[0].packId),'publicSources'),false);
});
test('OPIS packs are labelled as public-report packs in pack lists and session state; fictional packs are not',()=>{
  let now=1000;const packs=loadPacks({bundlePath:ACTIVE_BUNDLE_PATH,sourceHosts:SOURCE_HOSTS});
  const g=new MemoryGame(packs,{clock:()=>now});
  assert.throws(()=>g.create('host',{packId:'BINGO-OPIS-OPERATION-001',durationSec:10}),{code:'BAD_SETTINGS'},'a 7-round pack rejects the 8-round default; the host screen offers at most 7');
  const s=g.create('host',{packId:'BINGO-OPIS-OPERATION-001',durationSec:10,roundCount:7});
  assert.equal(g.publicState(s,'host').pack.publicReport,true);
  const f=g.create('host2',{packId:bundle.packs[0].packId,durationSec:10});
  assert.equal(Object.hasOwn(g.publicState(f,'host2').pack,'publicReport'),false);
});
