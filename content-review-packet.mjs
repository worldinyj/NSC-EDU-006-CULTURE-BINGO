/** Read-only, deterministic review worksheet for the original fictional draft catalog.
 * No approval, signing, releases, external source lookups, or learner data.
 */
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { canonicalHash, reviewHash, readJsonFile, validateCatalog } from './content-review.mjs';

const ROLE={all:'공통',employee:'종사자',junior:'초급관리자',middle:'중간관리자',senior:'고급관리자'};
const PENDING='미검토';
const fail=()=>{throw new Error('Review packet: unsupported fictional-draft metadata or unknown fields');};
const cell=x=>String(x??'미확인').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/[\\|\x60*_\[\]]/g,'\\$&').replace(/\r?\n/g,' ');
const row=values=>'| '+values.map(cell).join(' | ')+' |';
const join=xs=>xs.length ? xs.join(', '):'—';
const heading=x=>cell(x);
const table=(headers,rows)=>[row(headers),row(headers.map(()=> '---')),...rows.map(row),''].join('\n');
const statusFields=['근거·정확성','행동·속성 매핑','정답 공정성','이해 가능성','비기술 안전문화','출처·권한'];

export function createReviewPacket(bundle) {
  validateCatalog(bundle);
  const {framework,behaviors,packs}=bundle;
  for(const s of [framework.source,behaviors.source]){
    // Reference metadata in the older validator permits extra fields. The
    // review worksheet declines extras rather than leaking them into a packet.
    if(Object.keys(s).sort().join(',')!=='note,officialEdition,receivedAt,title,type'||
       s.officialEdition!==null||typeof s.title!=='string'||typeof s.note!=='string')fail();
  }
  if(packs.some(p=>p.sourceType!=='user_guidelines_fictional_example'||p.rounds.some(r=>'opisSources' in r)))fail();
  const pMap=new Map(framework.principles.map(p=>[p.id,p]));
  const aMap=new Map(framework.principles.flatMap(p=>p.attributes.map(a=>[a.id,a])));
  const bMap=new Map(behaviors.behaviors.map(b=>[b.id,b]));
  const refsLabel=refs=>join(refs.map(x=> {
    const a=aMap.get(x), b=bMap.get(x);
    if(a)return x+' '+a.title;
    if(b)return x+' ['+ROLE[b.role]+'] '+b.label;
    if(pMap.has(x))return x+' '+pMap.get(x).title;
    fail();
  }));
  const out=[
    '# NSC-EDU-006 CULTURE BINGO | 전문가 내용 검토서',
    '',
    '> **개발용 초안 · 전문가 승인 없음 · 운영 적용 불가.** 기계 검증은 구조와 해시 연결만 확인하며 공식 판본, 교육적 타당성, 실제 보고서 또는 배포 권한을 확인하지 않았다.',
    '',
    '## 1. 검토 범위 및 원본 연결',
    '',
    '- 입력: content-bundle.json (수정하지 않음), canonical review 규약: nsc006-review-v1 / SHA-256.',
    '- 전체 번들 해시: '+canonicalHash(bundle),
    '- 원칙·속성: '+framework.principles.length+'개 원칙 / '+aMap.size+'개 속성; 직급별 교육용 요약 '+behaviors.behaviors.length+'개.',
    '- 검토팩 '+packs.length+'개, 타일 '+packs.reduce((s,p)=>s+p.tiles.length,0)+'개, 가상 시나리오 '+packs.reduce((s,p)=>s+p.rounds.length,0)+'개. OPIS 실제 사건 근거: 없음.',
    '- 전문가 검토 결과, 서명 및 출처 확인: 모두 미완료. 개인별 점수·개인 평가·인사자료에 사용하지 않는다.',
    '',
    table(['자료','출처 표시','제공일','공식 판본','원본에 기록된 유의사항'],[
      ['10원칙·40속성',framework.source.title,framework.source.receivedAt,'미확인',framework.source.note],
      ['직급별 행동규범 요약',behaviors.source.title,behaviors.source.receivedAt,'미확인',behaviors.source.note],
    ]),
    table(['팩 ID','버전','대상','검토 해시','타일 / 라운드','판정'],packs.map(p=>[p.packId,p.version,p.audience.map(a=>ROLE[a]).join(', '),reviewHash(bundle,p),p.tiles.length+' / '+p.rounds.length,PENDING])),
    '## 2. 전문가 공통 검토 기준',
    '',
    '각 팩의 타일과 라운드 ID를 기준으로 아래 6개 항목을 검토하고, 근거 위치와 수정 제안을 남긴다. 검토 결과는 별도 보안 검토 기록으로 관리하며 이름·연락처·서명·자격증명은 이 기획 문서에 입력하지 않는다.',
    '',
    table(['항목','판단 질문','기록 상태'],[
      ['근거·정확성','제공된 정의·직급 행동규범의 취지를 왜곡하지 않는가? 공식 판본/쪽수와 대조 가능한가?',PENDING],
      ['행동·속성 매핑','원칙/속성/행동 ID가 내용과 일치하는가? 속성 연결이 비어 있으면 추정하지 않고 필요한 경우 근거를 요청하는가?',PENDING],
      ['정답 공정성','허용 타일 외에도 합리적인 대안이 있는가? 복수 선택 시 근거가 명확하며 개인을 비난하지 않는가?',PENDING],
      ['이해 가능성','직급별 책임에 맞고, 모바일 화면에서 문장이 명료하며 초심자가 과도한 사전 지식 없이 이해할 수 있는가?',PENDING],
      ['비기술 안전문화','현장 절차·설비 조작 지시가 아닌 안전문화 행동과 토론 중심인가? 실제 사건으로 오해할 위험이 없는가?',PENDING],
      ['출처·권한','공식 판본·개정일·출처 위치·교육/재배포 허용 범위를 확인했는가? 현재는 모두 미확인.',PENDING],
    ]),
    '가능한 기록 형식: 적합 / 수정 필요 / 보류 / 해당 없음(사유 필수). 팩 ID·버전·해시·타일/라운드 ID·근거 위치·수정 요청을 별도 기록에 남긴다. 게임 응답 또는 정답 수는 개인의 안전문화 수준, 능력 또는 인사 평가 지표로 해석하지 않는다.',
    '',
    '## 3. 팩별 검토 자료',
    '',
  ];
  for(const p of packs){
    const tiles=new Map(p.tiles.map(t=>[t.id,t]));
    out.push('### '+heading(p.packId)+' v'+p.version+' — '+heading(p.title),'',
      '- 대상: '+p.audience.map(x=>ROLE[x]).join(', '),
      '- 원본 상태: draft / 검토: 무기록(null) / 출처 유형: 사용자 지침을 활용한 가상 예시',
      '- 프레임워크 버전: '+heading(p.frameworkVersion),
      '- 원본 검토 해시: '+reviewHash(bundle,p),
      '- 콘텐츠 범위 메모(원본): '+heading(p.coverageNote??'없음'),
      '- OPIS 보고서 대조 및 공식 판본/배포 권한: 미확인. 실제 사건 보고서 기반 콘텐츠가 아님.',
      '',
      '#### 타일 9개','',
      table(['타일 ID','교육용 행동 문구','원칙','속성','행동규범','제공 자료 참조','검토'],p.tiles.map(t=>[
        t.id,t.label,refsLabel(t.principleRefs),refsLabel(t.attributeRefs),refsLabel(t.behaviorRefs),t.sourceRef,PENDING,
      ])),
      '#### 가상 라운드 및 교육적 해설(초안 그대로)','',
      table(['라운드 ID','가상 상황','허용 타일(초안)','교육 해설(초안)','제공 자료 참조','검토'],p.rounds.map(r=>[
        r.id,r.scenario,join(r.acceptedTileIds.map(id=>id+' '+tiles.get(id).label)),r.explanation,refsLabel(r.sourceRefs),PENDING,
      ])),
      '#### 팩별 검토 기록(미작성)','',
      table(['점검 항목','판정','근거 위치 / 수정 제안'],statusFields.map(f=>[f,PENDING,'기록 대기'])),
      '- 팩별 검토 결론: 미검토 / 승인 여부: 없음.','');
  }
  out.push('## 4. 후속 조치와 배포 게이트','',
    '1. 전문가가 원문 및 승인된 공식 판본을 별도 확보하고 쪽수·근거·배포 권한을 기록한다. 이 문서는 출처 확인을 수행하거나 그 결과를 대신하지 않는다.',
    '2. 수정이 필요하면 원본 버전을 덮어쓰지 말고 신규 버전을 만든 뒤 새 해시와 새 검토서를 생성한다. 해시가 일치하지 않는 검토는 재사용하지 않는다.',
    '3. 기존 content-review.mjs의 독립된 전문가 검토/게시 권한 및 서명 확인 절차를 별도 실행해야 한다. 이 문서는 서명 요청·검토 승인·운영 게시를 수행하지 않는다.',
    '4. 교육용 파일럿, 운영 배포, 수집 정보 및 보존 기간은 별도 승인 대상이다. 개인 평가나 실제 설비 조작 교육 대체용으로 사용하지 않는다.',
    '',
    '재현: node content-review-packet.mjs > 검토서.md (검토서.md는 다른 경로 사용 권장). 이 명령은 로컬 JSON을 읽고 stdout으로 검토 문서만 출력한다.',
    '',
  );
  return out.join('\n');
}

const defaultBundle=fileURLToPath(new URL('./content-bundle.json',import.meta.url));
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{
    if(process.argv.length>3)throw new Error('Usage: node content-review-packet.mjs [bundle.json]');
    process.stdout.write(createReviewPacket(readJsonFile(process.argv[2]||defaultBundle)));
  }catch{
    console.error('Review packet generation rejected; draft validation or input contract failed.');
    process.exitCode=1;
  }
}
