import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
// Fixed summary index from the user's NSC PLAY brief (2027-01-02). It is an
// index only: principle statements and definitions stay as the user-supplied
// framework text in content-bundle.json. Codes, order, counts, English names
// and attribute names must not drift. Any mismatch is reported, not "fixed".
const INDEX=[
 ['PA','개인 책임','Personal Accountability',['규정','업무 책임의식','팀워크']],
 ['QA','의문 제기','Questioning Attitude',['원자력의 특수성','불확실성 확인','가정상황 확인','자만 방지']],
 ['CO','안전 중심 의사소통','Safety Communication',['업무 소통','의사결정 근거','투명한 정보 공유','방침']],
 ['LA','리더의 책임','Leadership Accountability',['자원','현장 순시','인센티브, 보상 및 징벌','전략적 안전방침','변화 관리','역할, 책임 및 권한','지속적 진단','리더의 솔선수범']],
 ['DM','의사결정','Decision Making',['일관적 프로세스','보수적 성향','의사결정 책임']],
 ['WE','신뢰와 존중','Respectful Work Environment',['분명한 존중','의견 존중','높은 신뢰','갈등 해소']],
 ['CL','지속 학습','Continuous Learning',['운전 경험','자체 진단','벤치마킹','교육 훈련']],
 ['PI','문제 확인 및 해결','Problem Identification and Resolution',['문제 파악','문제 평가','문제 해결','경향 분석']],
 ['RC','안전 우려 제기 환경','Environment for Raising Concerns',['안전중시 업무환경 정책','안전건의 프로세스']],
 ['WP','작업 프로세스','Work Processes',['작업 관리','설계 여유도','문서화','절차 준수']],
];
const ROLES=['senior','middle','junior','employee'];
const bundle=JSON.parse(readFileSync(new URL('./content-bundle.json',import.meta.url),'utf8'));
test('framework: 10 principles / 40 attributes match the fixed reference index exactly',()=>{
 const f=bundle.framework;assert.equal(f.source.type,'user_supplied');assert.equal(f.source.officialEdition,null);
 assert.deepEqual(f.principles.map(p=>p.id),INDEX.map(x=>x[0]));
 assert.deepEqual(f.principles.map(p=>p.number),INDEX.map((_,i)=>i+1));
 assert.deepEqual(f.principles.map(p=>p.attributes.length),[3,4,4,8,3,4,4,4,2,4]);
 assert.equal(f.principles.flatMap(p=>p.attributes).length,40);
 f.principles.forEach((p,i)=>{const [code,,english,attrs]=INDEX[i];
  assert.equal(p.english,english,code+' english name');
  assert.deepEqual(p.attributes.map(a=>a.id),attrs.map((_,j)=>code+(j+1)),code+' attribute codes');
  assert.deepEqual(p.attributes.map(a=>a.title),attrs,code+' attribute names');
  assert.ok(p.attributes.every(a=>typeof a.definition==='string'&&a.definition.length>0),code+' definitions kept');
 });
});
test('content: role tags fixed, guidance marked as educational paraphrase, packs stay fictional drafts',()=>{
 const b=bundle.behaviors.behaviors;
 assert.deepEqual([...new Set(b.map(x=>x.role))].sort(),[...ROLES].sort());
 for(const r of ROLES)assert.equal(b.filter(x=>x.role===r).length,10);
 assert.ok(b.every(x=>x.contentType==='educational_paraphrase'&&x.reviewStatus==='draft'),'not presented as official guideline text');
 assert.equal(bundle.behaviors.source.officialEdition,null);
 const pids=new Set(INDEX.map(x=>x[0])),attrs=new Set(INDEX.flatMap(([c,,,a])=>a.map((_,j)=>c+(j+1))));
 assert.equal(bundle.packs.length,5);
 for(const p of bundle.packs){
  assert.equal(p.status,'draft');assert.equal(p.sourceType,'user_guidelines_fictional_example');
  assert.ok(p.audience.every(a=>a==='all'||ROLES.includes(a)),p.packId+' audience tag');
  for(const t of p.tiles){assert.ok(t.principleRefs.every(x=>pids.has(x)));assert.ok(t.attributeRefs.every(x=>attrs.has(x)));}
  for(const r of p.rounds){assert.equal(r.scenarioType,'fictional');assert.ok(r.acceptedTileIds.length>=1);assert.equal(r.reviewStatus,'draft');}
 }
});
