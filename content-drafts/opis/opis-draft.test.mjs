import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {BUNDLE_PATH,OUT_PATH,buildArchiveJson,buildOpisPacks,SCREEN_TEXT_DENY} from './build-opis.mjs';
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
test('OPIS drafts are not active: the shipped content bundle has no OPIS pack',()=>{
  assert.ok(bundle.packs.every(p=>p.sourceType==='user_guidelines_fictional_example'&&!p.packId.startsWith('BINGO-OPIS-')));
});
