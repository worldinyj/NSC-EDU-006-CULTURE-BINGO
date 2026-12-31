/** Explicit local unsigned fictional candidate => authorized-human draft
 * worksheet (includes answer key). No default data, storage, signing,
 * evidence generation, approval, publishing, web or public route.
 */
import {constants,closeSync,fstatSync,openSync,readSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildReviewQueue} from './content-review-queue.mjs';
import {createContentWorkbench,CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {canonicalHash,reviewHash} from './content-review.mjs';
import {GameError} from './game.mjs';

const LIMIT=CONTENT_WORKBENCH_MAX_BYTES;
const invalid=()=>new GameError('EXPERT_WORKSHEET_INVALID','가상 미승인 후보 아카이브와 검토 범위를 확인해 주세요.',400);
const large=()=>new GameError('TOO_LARGE','전문가 검토서 입력 또는 출력이 너무 큽니다.',413);
const check=ok=>{if(!ok)throw invalid();};
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
const exact=(o,keys)=>plain(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const ids=['BINGO-DEMO-001','BINGO-EMPLOYEE-001','BINGO-JUNIOR-001','BINGO-MIDDLE-001','BINGO-SENIOR-001'];
const role={all:'공통',employee:'종사자',junior:'초급관리자',middle:'중간관리자',senior:'고급관리자'};
const sensitive=/(?:-----BEGIN [A-Z0-9 ]*(?:PRIVATE|SECRET|PUBLIC) KEY-----|\b(?:Bearer|Basic)\s+[A-Za-z0-9._=-]{12,}|\b(?:api[_ -]?key|access[_ -]?token|password|secret[_ -]?key)\s*[:=]\s*\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:010|011|016|017|018|019|02|0[3-6][1-5])[- .]?\d{3,4}[- .]?\d{4}\b|\b\+82[- .]?\d{1,2}[- .]?\d{3,4}[- .]?\d{4}\b|\b\d{6}[- ]?[1-4]\d{6}\b)/i;
const operational=/(?:https?:\/\/|\b(?:ssh|sudo|curl|powershell)\s+\S+|\b\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy)\b|(?:밸브|제어봉|차단기|펌프|안전주입|인터록|보호계통)[^.!?\n]{0,36}(?:수동으로\s*(?:열|닫|기동|정지|해제|차단)|우회|강제\s*해제|설정값\s*변경))/i;

function snapshot(value){
  let nodes=0,bytes=0;
  const seen=new WeakSet();
  function copy(x,depth){
    if(++nodes>50000||depth>16)throw large();
    if(x===null||typeof x==='boolean'){bytes+=5;return x;}
    if(typeof x==='number'){check(Number.isFinite(x));bytes+=32;return x;}
    if(typeof x==='string'){
      if(x.length>8192)throw large();
      check(!sensitive.test(x));bytes+=Buffer.byteLength(x,'utf8')+2;
      if(bytes>LIMIT)throw large();return x;
    }
    const arr=Array.isArray(x);
    check((arr||plain(x))&&!seen.has(x));seen.add(x);
    const keys=Reflect.ownKeys(x);
    if(keys.length>5001||(arr&&x.length>5000))throw large();
    check(!arr||keys.length===x.length+1);
    const out=arr?[]:{};
    for(const k of keys){
      if(arr&&k==='length')continue;
      check(typeof k==='string'&&k.length<=128&&!['__proto__','prototype','constructor'].includes(k));
      check(!arr||/^\d+$/.test(k)&&String(Number(k))===k&&Number(k)<x.length);
      const d=Object.getOwnPropertyDescriptor(x,k);check(d?.enumerable&&Object.hasOwn(d,'value'));
      bytes+=Buffer.byteLength(k,'utf8')+3;if(bytes>LIMIT)throw large();
      out[k]=copy(d.value,depth+1);
    }
    return out;
  }
  const result=copy(value,0);
  if(Buffer.byteLength(JSON.stringify(result),'utf8')>LIMIT)throw large();
  return result;
}
const cell=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\\|\x60*_\[\]!]/g,'\\$&').replace(/[\r\n\t]/g,' ');
const row=values=>'| '+values.map(cell).join(' | ')+' |';
const join=xs=>xs.length?xs.join(', '):'—';
const table=(headers,rows)=>[row(headers),row(headers.map(()=> '---')),...rows.map(row),''].join('\n');
const criteria=[
  ['근거·정확성','공식 판본과 제공 자료의 취지·페이지가 정확한가?'],
  ['행동·속성 매핑','원칙/속성/행동 코드와 사례 구체성이 맞는가?'],
  ['정답 공정성','허용 선택과 다른 합리적 선택의 근거가 명확한가?'],
  ['이해 가능성','대상 직급에 적절하고 짧고 명료한가?'],
  ['비기술 안전문화','실제 설비 조작 지시 없이 행동·토론·학습을 촉진하는가?'],
  ['출처·권한','공식 판본·근거 위치·교육/배포 허용 범위를 확인했는가?'],
];

export function buildExpertReviewWorksheet(input){
  try{
    const a=snapshot(input);
    check(exact(a,['bundle','evidence','events','trust']));
    for(const k of ['evidence','events','trust'])check(Array.isArray(a[k])&&a[k].length===0);
    // No inherited allowlist, keys, evidence, actual source or trust.
    const workbench=createContentWorkbench({bundle:a.bundle}).validateCandidate(a);
    const queue=buildReviewQueue(a);
    check(workbench.counts.awaitingEvidence===queue.counts.versions&&queue.counts.awaitingEvidence===queue.counts.versions&&
      queue.counts.latest===5&&queue.counts.packs===5&&queue.counts.currentReleaseRecords===0);
    const b=a.bundle;
    for(const p of b.packs){
      check(ids.includes(p.packId)&&p.sourceType==='user_guidelines_fictional_example'&&p.status==='draft'&&p.review===null&&
        p.tiles.length===9&&p.rounds.length===8&&p.rounds.every(r=>r.scenarioType==='fictional'&&!Object.hasOwn(r,'opisSources')));
      const texts=[p.title,p.coverageNote??'',...p.tiles.flatMap(t=>[t.label,t.sourceRef]),...p.rounds.flatMap(r=>[r.scenario,r.explanation])];
      check(texts.every(t=>typeof t==='string'&&!operational.test(t)));
    }
    // The official edition and rights haven't been verified by this tool.
    check(b.framework.source.officialEdition===null&&b.behaviors.source.officialEdition===null);
    const exposedReferenceLabels=[...b.framework.principles.flatMap(p=>[p.title,...p.attributes.map(a=>a.title)]),...b.behaviors.behaviors.map(x=>x.label)];
    check(exposedReferenceLabels.every(t=>typeof t==='string'&&!operational.test(t)));
    const latest=queue.records.filter(r=>r.latest);
    check(latest.map(r=>r.packId).join(',')===ids.join(','));
    const packs=latest.map(r=>{
      const p=b.packs.find(p=>p.packId===r.packId&&p.version===r.version);
      check(p&&r.hash===reviewHash(b,p)&&r.workflowState==='awaiting-evidence'&&
        workbench.records.some(w=>w.packId===r.packId&&w.version===r.version&&w.hash===r.hash));
      return {p,r};
    });
    const nTiles=packs.reduce((n,x)=>n+x.p.tiles.length,0),nRounds=packs.reduce((n,x)=>n+x.p.rounds.length,0);
    check(nTiles===45&&nRounds===40);
    const pMap=new Map(b.framework.principles.map(p=>[p.id,p]));
    const aMap=new Map(b.framework.principles.flatMap(p=>p.attributes.map(a=>[a.id,a])));
    const bMap=new Map(b.behaviors.behaviors.map(v=>[v.id,v]));
    const refsLabel=refs=>join(refs.map(id=>{
      if(pMap.has(id))return id+' '+pMap.get(id).title;
      if(aMap.has(id))return id+' '+aMap.get(id).title;
      if(bMap.has(id))return id+' ('+role[bMap.get(id).role]+') '+bMap.get(id).label;
      throw invalid();
    }));
    // Only labels/titles are output, not framework definitions, source bodies,
    // hidden fields, personal identifiers, public/private keys or signatures.
    const out=['# NSC-EDU-006 CULTURE BINGO | 최신 후보 전문가 검토 워크시트','',
      '> **권한이 부여된 전문가용 개발 초안. 가상 정답 키 포함. 학습자에게 공개하지 않음. 실제 승인·게시·배포 없음.**',
      '',
      '- 최신 5팩 / 45개 타일 / 40개 가상 라운드. 아카이브 전체 판본: '+queue.counts.versions+'.',
      '- 정규 번들 해시(SHA-256): '+canonicalHash(b),
      '- 출처 유형: 제공 지침 기반 가상 초안. 실제 OPIS 근거 없음. 공식 판본·교육/배포 권한·전문가 신원 미확인.',
      '- 아래 빈칸은 실제 검토자만 작성할 수 있다. 양식 자체는 검토/승인 증빙이 아니다. 개인 정보, 이름, 연락처, 서명, 학습자 ID를 적지 않는다.',
      '- 판정: 적합 / 수정 필요 / 보류 / 해당 없음(사유 명시). 개인 평가·인사·실제 설비 조작 교육용 아님.',
      '',
      table(['팩 ID','최신 판본','대상','현재 검토 해시','직전 검토 해시','판정'],packs.map(({p,r})=>[p.packId,p.version,p.audience.map(a=>role[a]).join(', '),r.hash,r.priorHash??'최초 판본',''])),
      '## 공통 검토 기준 (6개)','',
      table(['기준','판단 질문'],criteria),
    ];
    for(const {p,r} of packs){
      const tiles=new Map(p.tiles.map(t=>[t.id,t]));
      out.push('## '+cell(p.packId)+' v'+p.version+' | '+cell(p.title),'',
        '- 현재 검토 해시: '+r.hash,
        '- 변경 범주(직전 판본 대비): '+(r.changedSections.length?join(r.changedSections):'없음 또는 최초 판본'),
        '- 콘텐츠 범위(초안): '+cell(p.coverageNote??'없음'),'',
        '### 타일 (9개)','',
        table(['타일 ID','행동 문구','원칙','속성','행동 규범','제공 자료 참조','전문가 판정','근거/수정 요청'],p.tiles.map(t=>[
          t.id,t.label,refsLabel(t.principleRefs),refsLabel(t.attributeRefs),refsLabel(t.behaviorRefs),t.sourceRef,'','',
        ])),
        '### 가상 라운드 (8개, 정답 키 포함)','',
        table(['라운드 ID','가상 상황','허용 타일(초안)','교육 해설(초안)','제공 자료 참조','전문가 판정','근거/수정 요청'],p.rounds.map(r=>[
          r.id,r.scenario,join(r.acceptedTileIds.map(id=>id+' '+tiles.get(id).label)),r.explanation,refsLabel(r.sourceRefs),'','',
        ])),
        '### 팩별 검토 기록 (미작성)','',
        table(['검토 기준','전문가 판정','근거 위치 / 수정 요청'],criteria.map(([name])=>[name,'',''])),
        '| 팩 최종 검토 의견 | 별도 근거 참조 |','| --- | --- |','|  |  |','');
    }
    out.push('## 후속 조치','',
      '- 실제 전문가가 공식 판본·근거 및 이용 권한을 별도 확인한 뒤 정확한 팩 ID·판본·해시와 대조한다.',
      '- 수정이 필요한 판본은 원본을 덮어쓰지 않고 새 판본을 생성해 다시 검토한다. 이전 판정 승계 금지.',
      '- 이 출력은 전자서명·검토 증빙·게시 권한을 만들거나 실제 배포를 수행하지 않는다. 별도 독립 승인 절차 필요.',
      '- 민감 문자열/조작 지시 등의 명백한 패턴 검사는 전문가 내용 검토를 대체하지 않는다.',
      '');
    const markdown=out.join('\n');
    if(Buffer.byteLength(markdown,'utf8')>LIMIT)throw large();
    return markdown;
  }catch(e){
    if(e instanceof GameError&&e.code==='TOO_LARGE')throw large();
    throw invalid();
  }
}
function readLocalJson(path){
  const fd=openSync(path,constants.O_RDONLY|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd);check(stat.isFile());if(stat.size>LIMIT)throw large();
    const buf=Buffer.alloc(stat.size+1);let offset=0;
    while(offset<buf.length){const n=readSync(fd,buf,offset,buf.length-offset,null);if(!n)break;offset+=n;}
    check(offset===stat.size);return JSON.parse(buf.subarray(0,offset).toString('utf8'));
  }finally{closeSync(fd);}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    const args=process.argv.slice(2);check(args.length===1&&!args[0].startsWith('-'));
    const md=buildExpertReviewWorksheet(readLocalJson(args[0]));
    process.stdout.write(md);
  }catch{
    console.error('EXPERT_REVIEW_WORKSHEET_FAILED: EXPLICIT_UNSIGNED_FICTIONAL_ARCHIVE_REQUIRED');
    process.exitCode=1;
  }
}
