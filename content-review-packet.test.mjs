import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createReviewPacket} from './content-review-packet.mjs';
import {canonicalHash,reviewHash,stageDraft} from './content-review.mjs';

const root=fileURLToPath(new URL('./',import.meta.url));
const bundle=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const md=readFileSync(new URL('./CONTENT_EXPERT_REVIEW_PACKET_v0.4.4-dev.md',import.meta.url),'utf8');

test('checked-in worksheet is byte-identical, deterministic and input unchanged',()=>{
  const initial=JSON.stringify(bundle);
  assert.equal(createReviewPacket(bundle),md);
  assert.equal(createReviewPacket(structuredClone(bundle)),md);
  assert.equal(JSON.stringify(bundle),initial);
  assert.ok(md.includes(canonicalHash(bundle)));
});

test('every actual draft pack, 45 tiles and 40 fictional rounds is linked and represented',()=>{
  assert.equal(bundle.packs.length,5);
  const sections=md.split('\n### ').slice(1);
  assert.equal(sections.length,5);
  assert.equal((md.match(/^\| B\d{2} \|/gm)||[]).length,45);
  assert.equal((md.match(/^\| R\d{2} \|/gm)||[]).length,40);
  for(let i=0;i<sections.length;i++){
    const p=bundle.packs[i], section=sections[i];
    assert.ok(section.startsWith(p.packId+' v'+p.version));
    assert.ok(section.includes(reviewHash(bundle,p)));
    assert.ok(section.includes(p.title));
    assert.ok(section.includes(p.coverageNote));
    for(const t of p.tiles){
      const line=section.split('\n').find(l=>l.startsWith('| '+t.id+' | '));
      assert.ok(line?.includes(t.label));
      assert.ok(line.includes(t.sourceRef));
      for(const id of [...t.principleRefs,...t.attributeRefs,...t.behaviorRefs])assert.ok(line.includes(id));
    }
    for(const r of p.rounds){
      assert.equal(r.scenarioType,'fictional');
      const line=section.split('\n').find(l=>l.startsWith('| '+r.id+' | '));
      assert.ok(line?.includes(r.scenario));
      assert.ok(line.includes(r.explanation));
      for(const id of [...r.acceptedTileIds,...r.sourceRefs])assert.ok(line.includes(id));
    }
  }
});

test('review packet binds content hash, shared framework and immutable version',()=>{
  const modified=structuredClone(bundle);
  modified.packs[0].rounds[0].explanation+=' 추가 교육 설명.';
  const newMd=createReviewPacket(modified);
  const oldHash=reviewHash(bundle,bundle.packs[0]),newHash=reviewHash(modified,modified.packs[0]);
  assert.notEqual(oldHash,newHash);
  assert.ok(newMd.includes(newHash));
  assert.ok(!newMd.includes(oldHash));
  assert.throws(()=>stageDraft(bundle,modified.packs[0]),/immutable/);
  modified.packs[0].version=2;
  const next=stageDraft(bundle,modified.packs[0]);
  const nextMd=createReviewPacket(next);
  assert.ok(nextMd.includes('BINGO-DEMO-001 v2'));
  assert.ok(nextMd.includes(reviewHash(next,modified.packs[0])));
  const frameworkChanged=structuredClone(bundle);
  frameworkChanged.framework.principles[0].title+=' (초안 설명)';
  const sharedMd=createReviewPacket(frameworkChanged);
  for(const p of bundle.packs)assert.ok(!sharedMd.includes(reviewHash(bundle,p)));
});

test('invalid status, unresolved references, unexpected metadata are refused',()=>{
  const approved=structuredClone(bundle);
  approved.packs[0].status='published';
  assert.throws(()=>createReviewPacket(approved));
  const refs=structuredClone(bundle); refs.packs[0].rounds[0].sourceRefs=['XX0'];
  assert.throws(()=>createReviewPacket(refs));
  const extra=structuredClone(bundle);extra.framework.source.reviewerEmail='redact@example.invalid';
  assert.throws(()=>createReviewPacket(extra),/unsupported/);
  const extraPack=structuredClone(bundle);extraPack.packs[0].learnerId='sensitive';
  assert.throws(()=>createReviewPacket(extraPack));
});

test('pending authority, privacy and independent review are prominent; no source verification',()=>{
  for(const term of ['전문가 승인 없음','운영 적용 불가','OPIS 실제 사건 근거: 없음','공식 판본','정답 공정성','비기술 안전문화','미검토','개인별 점수·개인 평가·인사자료에 사용하지 않는다','독립된 전문가 검토/게시 권한'])assert.ok(md.includes(term),term);
  assert.doesNotMatch(md,/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|-----BEGIN .*PRIVATE KEY-----|https?:\/\//i);
  assert.doesNotMatch(md,/\b(signature|privateKey|reviewerEmail|learnerId|apiKey|credential|password)\b/);
  assert.equal((md.match(/팩별 검토 결론: 미검토 \/ 승인 여부: 없음/g)||[]).length,5);
});

test('CLI emits the same worksheet and safely rejects invalid input',()=>{
  const p=spawnSync(process.execPath,['content-review-packet.mjs'],{cwd:root,encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  assert.equal(p.stdout,md);
  assert.equal(p.stderr,'');
  const bad=spawnSync(process.execPath,['content-review-packet.mjs','missing-review-input.json'],{cwd:root,encoding:'utf8'});
  assert.equal(bad.status,1);
  assert.equal(bad.stdout,'');
  assert.doesNotMatch(bad.stderr,/missing-review-input/);
});
