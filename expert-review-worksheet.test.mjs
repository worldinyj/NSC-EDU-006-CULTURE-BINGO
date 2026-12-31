import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildExpertReviewWorksheet} from './expert-review-worksheet.mjs';
import {canonicalHash,reviewHash,stageDraft} from './content-review.mjs';
import {CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
const root=fileURLToPath(new URL('./',import.meta.url));
const base=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
const archive=(bundle=structuredClone(base))=>({bundle,evidence:[],events:[],trust:[]});
const deny=(x,status=400)=>assert.throws(()=>buildExpertReviewWorksheet(x),e=>e.status===status&&e.code===(status===413?'TOO_LARGE':'EXPERT_WORKSHEET_INVALID')&&!/leak-me|secret-key|example\.invalid/.test(e.message));
const rows=md=>({tiles:(md.match(/^\| B\d{2} \|/gm)||[]).length,rounds:(md.match(/^\| R\d{2} \|/gm)||[]).length,packs:(md.match(/^## BINGO-/gm)||[]).length});

test('explicit current unsigned archive yields 5 latest packs, 45 tiles, 40 scenarios and blank expert fields',()=>{
  const a=archive(),before=JSON.stringify(a),md=buildExpertReviewWorksheet(a);
  assert.deepEqual(rows(md),{tiles:45,rounds:40,packs:5});
  assert.ok(md.includes(canonicalHash(base)));
  assert.match(md,/권한이 부여된 전문가용 개발 초안. 가상 정답 키 포함/);
  assert.match(md,/실제 승인·게시·배포 없음/);
  assert.match(md,/실제 OPIS 근거 없음/);
  assert.ok(md.includes('아카이브 전체 판본: 5.'));
  for(const p of base.packs){
    assert.ok(md.includes('## '+p.packId+' v1'));
    assert.ok(md.includes(reviewHash(base,p)));
    for(const t of p.tiles)assert.ok(md.includes(t.label));
    for(const r of p.rounds){assert.ok(md.includes(r.scenario));assert.ok(md.includes(r.explanation));}
  }
  assert.equal((md.match(/^\| 근거·정확성 \|  \|  \|$/gm)||[]).length,5);
  assert.equal((md.match(/^\| [BR]\d{2} \|.* \|  \|  \|$/gm)||[]).length,85);
  assert.equal(JSON.stringify(a),before);
  assert.equal(buildExpertReviewWorksheet(structuredClone(a)),md);
});

test('latest revisions only, exact current and prior hashes, older answer text not exposed',()=>{
  let b=structuredClone(base);
  for(const original of base.packs){
    const next=structuredClone(original);
    next.version=2;next.rounds[0].scenario='별도 가상 검토 문구 '+next.packId;
    b=stageDraft(b,next);
  }
  const md=buildExpertReviewWorksheet(archive(b));
  assert.deepEqual(rows(md),{tiles:45,rounds:40,packs:5});
  assert.ok(md.includes('아카이브 전체 판본: 10.'));
  for(const p of base.packs){
    const latest=b.packs.find(x=>x.packId===p.packId&&x.version===2);
    assert.ok(md.includes('## '+p.packId+' v2'));
    assert.ok(!md.includes('## '+p.packId+' v1'));
    assert.ok(md.includes(reviewHash(b,latest)));
    assert.ok(md.includes(reviewHash(b,p)));
    assert.ok(md.includes(latest.rounds[0].scenario));
    assert.ok(!md.includes(p.rounds[0].scenario));
  }
});

test('nonempty evidence/events/trust, raw/OPIS/unknown fields and unsupported scope fail closed',()=>{
  for(const k of ['evidence','events','trust']){const x=archive();x[k]=[{}];deny(x);}
  for(const mutate of [
    x=>x.bundle.packs.pop(), x=>x.bundle.packs[0].version=2,
    x=>x.bundle.packs[0].rounds.pop(), x=>x.bundle.packs[0].status='published',
    x=>x.bundle.packs[0].sourceType='mixed',
    x=>x.bundle.packs[0].rounds[0].opisSources=[{eventId:'SYNTHETIC-ONLY',documentTitle:'가상 출처',documentType:'incident_report',pageRef:'p. 1',url:'https://reports.example.invalid/doc'}],
    x=>x.bundle.packs[0].rawIncident='leak-me', x=>x.bundle.framework.source.officialEdition='Unverified edition',
    x=>x.bundle.packs[0].rounds[0].explanation='누설 fake@example.invalid',
    x=>x.bundle.packs[0].rounds[0].scenario='밸브를 수동으로 열어 주세요.',
    x=>x.bundle.framework.principles[0].title='https://reports.example.invalid/doc',
    x=>x.bundle.packs[0].tiles[0].sourceRef='-----BEGIN PRIVATE KEY-----\nsecret-key',
    x=>x.bundle.packs[0].rounds[0].acceptedTileIds=['B99']
  ]){const a=archive();mutate(a);deny(a);}
  deny(undefined);deny({});
});

test('bounded non-JSON, getters, excessive/sensitive input fail redacted without accessor execution',()=>{
  const big=archive();big.extra='x'.repeat(CONTENT_WORKBENCH_MAX_BYTES);deny(big,413);
  const cycle=archive();cycle.extra=cycle;deny(cycle);
  const unsafe=archive();Object.defineProperty(unsafe,'__proto__',{enumerable:true,value:{}});deny(unsafe);
  let called=false;const hostile=archive();Object.defineProperty(hostile,'bundle',{enumerable:true,get(){called=true;return base;}});
  deny(hostile);assert.equal(called,false);
});

test('CLI requires one explicit archive pathname, no default, failed input redacted and valid stdout exactly generated',()=>{
  const dir=mkdtempSync(join(tmpdir(),'bingo-expert-worksheet-'));
  try{
    const path=join(dir,'candidate.json'),a=archive();
    writeFileSync(path,JSON.stringify(a));
    const run=args=>spawnSync(process.execPath,['expert-review-worksheet.mjs',...args],{cwd:root,encoding:'utf8',timeout:5000});
    for(const args of [[],['--export'],[path,path],[join(dir,'leak-me-missing')]]){
      const r=run(args);assert.equal(r.status,1);assert.equal(r.stdout,'');assert.doesNotMatch(r.stderr,/leak-me|candidate\.json|ENOENT/);
    }
    const result=run([path]);assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,buildExpertReviewWorksheet(a));
    assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),a);
    writeFileSync(path,JSON.stringify({...a,trust:[{publicKeyPem:'secret-key'}]}));
    const invalid=run([path]);assert.equal(invalid.status,1);assert.equal(invalid.stdout,'');assert.doesNotMatch(invalid.stderr,/secret-key/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
