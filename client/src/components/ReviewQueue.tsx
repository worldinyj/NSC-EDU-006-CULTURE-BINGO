import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import type { ClientTransport } from '../api/transport';

export interface ReviewQueueProps {
  transport: ClientTransport;
  getToken: () => Promise<string | null>;
  demoOnly: boolean;
}

const MAX_BYTES = 524288;
const WORKFLOW = {
  'awaiting-evidence': '근거 기록 대기',
  'evidence-awaiting-review': '검토 기록 대기',
  'review-evidence-signature-valid': '검토 서명 형식 검증',
  'release-evidence-signatures-valid': '게시 관련 서명 형식 검증',
  'superseded-release-record': '이전 판본 기록',
  'retirement-record-valid': '철회 기록 검증',
} as const;
const SECTIONS = {
  title:'제목', audience:'교육 대상', sourceType:'출처 유형', frameworkVersion:'모델 판본',
  tiles:'빙고 칸', rounds:'라운드', coverageNote:'범위 설명', sourceRefs:'자료 참조', opisRefs:'공개 출처 참조',
} as const;
const BLOCKERS = {
  EVIDENCE_PENDING:'근거 기록 필요',
  REVIEW_SIGNATURE_PENDING:'검토 서명 기록 필요',
  PUBLISH_SIGNATURE_PENDING:'게시 관련 서명 기록 필요',
  SOURCE_IDENTITY_UNVERIFIED:'출처 진위 미확인',
  SIGNER_IDENTITY_UNVERIFIED:'서명자 신원·권한 미확인',
  ACTUAL_RELEASE_NOT_AUTHORIZED:'실제 운영 게시 승인 없음',
  SUPERSEDED_VERSION:'이전 판본',
  RETIRED_VERSION:'철회 기록',
} as const;
type WorkflowState = keyof typeof WORKFLOW;
type Section = keyof typeof SECTIONS;
type Blocker = keyof typeof BLOCKERS;
type Delta = {added:number;removed:number;changed:number};
type RecordSummary = {
  packId:string;version:number;hash:string;priorHash:string|null;kind:'initial'|'revision';
  changedSections:Section[];tileChanges:Delta;roundChanges:Delta;workflowState:WorkflowState;
  latest:boolean;blockers:Blocker[];
};
type Counts = {packs:number;versions:number;latest:number;awaitingEvidence:number;awaitingReview:number;reviewRecords:number;currentReleaseRecords:number};
type Summary = {records:RecordSummary[];counts:Counts};
const object = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (x: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(x, key);
const digest = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const count = (x: unknown,max=500): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= max;
const exact = (x: unknown, keys: string[]) => object(x) && Object.keys(x).length === keys.length && keys.every(k => own(x,k));
const genericFailure = '대기열을 확인하지 못했습니다. 입력 형식과 개발용 서버 상태를 확인한 후 다시 시도해 주세요.';
const safeFileFailure = '공개·가상 자료용 JSON 형식 또는 크기 제한을 확인해 주세요. 파일은 서버에 보내지 않았습니다.';
const transient = '후보의 판본 정보를 확인 중입니다. 이 작업은 콘텐츠를 게시하거나 승인하지 않습니다.';
const mandatoryBlockers:Blocker[]=['SOURCE_IDENTITY_UNVERIFIED','SIGNER_IDENTITY_UNVERIFIED','ACTUAL_RELEASE_NOT_AUTHORIZED'];

function delta(value:unknown,max:number):Delta|null {
  if(!exact(value,['added','removed','changed'])||!object(value)||!count(value.added,max)||!count(value.removed,max)||!count(value.changed,max))return null;
  return {added:value.added,removed:value.removed,changed:value.changed};
}
function enumList<T extends string>(value:unknown,labels:Record<T,string>,allowEmpty=true):T[]|null {
  if(!Array.isArray(value)||value.length>Object.keys(labels).length||(!allowEmpty&&value.length===0)||
    !value.every(v=>typeof v==='string'&&own(labels,v))||new Set(value).size!==value.length)return null;
  return [...value] as T[];
}
function projectSummary(value:unknown):Summary|null {
  // Fail closed and render only machine IDs, digests, bounded counts and fixed labels.
  // No source text, answers, credentials, actor identifiers, review notes, or raw errors.
  if(!exact(value,['mode','approvedForProduction','releaseExecuted','sourceProofVerification','signerIdentityVerification','records','counts'])||
      !object(value)||value.mode!=='development-review-queue'||value.approvedForProduction!==false||value.releaseExecuted!==false||
      value.sourceProofVerification!=='not-performed'||value.signerIdentityVerification!=='not-performed'||
      !Array.isArray(value.records)||value.records.length>500||!exact(value.counts,['packs','versions','latest','awaitingEvidence','awaitingReview','reviewRecords','currentReleaseRecords'])||!object(value.counts))return null;
  const records:RecordSummary[]=[];
  const byPack=new Map<string,RecordSummary[]>();
  const ids=new Set<string>();
  for(const r of value.records){
    if(!exact(r,['packId','version','hash','priorHash','kind','changedSections','tileChanges','roundChanges','workflowState','latest','blockers'])||!object(r)||
      typeof r.packId!=='string'||!/^[A-Z0-9-]{3,64}$/.test(r.packId)||typeof r.version!=='number'||!Number.isSafeInteger(r.version)||r.version<1||r.version>500||
      !digest(r.hash)||(r.priorHash!==null&&!digest(r.priorHash))||
      (r.kind!=='initial'&&r.kind!=='revision')||typeof r.workflowState!=='string'||!own(WORKFLOW,r.workflowState)||typeof r.latest!=='boolean')return null;
    const sections=enumList(r.changedSections,SECTIONS);
    const blockers=enumList(r.blockers,BLOCKERS,false);
    const tileChanges=delta(r.tileChanges,9),roundChanges=delta(r.roundChanges,12);
    if(!sections||!blockers||!tileChanges||!roundChanges||!mandatoryBlockers.every(b=>blockers.includes(b)))return null;
    if((r.version===1)!==(r.kind==='initial')||(r.priorHash===null)!==(r.kind==='initial'))return null;
    const state=r.workflowState as WorkflowState;
    if(state==='awaiting-evidence'&&!blockers.includes('EVIDENCE_PENDING'))return null;
    if((state==='awaiting-evidence'||state==='evidence-awaiting-review')&&!blockers.includes('REVIEW_SIGNATURE_PENDING'))return null;
    if((state==='awaiting-evidence'||state==='evidence-awaiting-review'||state==='review-evidence-signature-valid')&&!blockers.includes('PUBLISH_SIGNATURE_PENDING'))return null;
    if((!r.latest||state==='superseded-release-record')&&!blockers.includes('SUPERSEDED_VERSION'))return null;
    if(state==='retirement-record-valid'&&!blockers.includes('RETIRED_VERSION'))return null;
    const id=r.packId+'@'+r.version;
    if(ids.has(id))return null;ids.add(id);
    const entry:RecordSummary={packId:r.packId,version:r.version,hash:r.hash,priorHash:r.priorHash,kind:r.kind,changedSections:sections,
      tileChanges,roundChanges,workflowState:state,latest:r.latest,blockers};
    records.push(entry);
    const history=byPack.get(entry.packId)??[];history.push(entry);byPack.set(entry.packId,history);
  }
  // Match the immutable contiguous archive: one latest row per pack, each previous digest exact.
  for(const history of byPack.values()){
    history.sort((a,b)=>a.version-b.version);
    if(!history.every((r,i)=>r.version===i+1&&r.latest===(i===history.length-1)&&r.priorHash===(i===0?null:history[i-1].hash)))return null;
  }
  const c=value.counts;
  const expected:Counts={packs:byPack.size,versions:records.length,latest:records.filter(r=>r.latest).length,
    awaitingEvidence:records.filter(r=>r.workflowState==='awaiting-evidence').length,
    awaitingReview:records.filter(r=>r.workflowState==='evidence-awaiting-review').length,
    reviewRecords:records.filter(r=>r.workflowState==='review-evidence-signature-valid').length,
    currentReleaseRecords:records.filter(r=>r.workflowState==='release-evidence-signatures-valid').length};
  if(!Object.entries(expected).every(([key,v])=>c[key]===v))return null;
  return {records,counts:expected};
}

function candidateIsSafe(value: unknown): boolean {
  if (!exact(value,['bundle','evidence','events','trust']) || !object(value) ||
      !exact(value.bundle,['framework','behaviors','packs']) || !Array.isArray(value.evidence) ||
      !Array.isArray(value.events) || !Array.isArray(value.trust) ||
      value.evidence.length > 500 || value.events.length > 5000 || value.trust.length > 100) return false;
  // Trust material is supplied Ed25519 PUBLIC keys only. The server verifies all
  // deeper schemas and signatures. Browser checks are preliminary, not DLP or trust verification.
  for (const entry of value.trust) {
    if (!exact(entry,['keyId','role','publicKeyPem']) || !object(entry) ||
        typeof entry.publicKeyPem !== 'string' || entry.publicKeyPem.length > 4096 ||
        !/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(entry.publicKeyPem)) return false;
  }
  const stack: { value: unknown; depth: number }[] = [{ value, depth:0 }];
  let nodes = 0;
  while (stack.length) {
    const entry = stack.pop()!;
    if (++nodes > 50000 || entry.depth > 16) return false;
    if (typeof entry.value === 'number' && !Number.isFinite(entry.value)) return false;
    if (typeof entry.value === 'string') {
      if (entry.value.length > 8192 || /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._-]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(entry.value)) return false;
      if (/[?&](?:token|secret|password|signature|api[-_]?key|credential)=/i.test(entry.value)) return false;
      continue;
    }
    if (Array.isArray(entry.value)) {
      if (entry.value.length > 5000) return false;
      for (const v of entry.value) stack.push({value:v,depth:entry.depth+1});
    } else if (object(entry.value)) {
      for (const [key,v] of Object.entries(entry.value)) {
        if (key.length > 128) return false;
        const normalized = key.toLowerCase().replace(/[^a-z0-9]/g,'');
        if (['proto','prototype','constructor','privatekey','privatekeypem','password','passwd','secret','token','apikey','authorization',
          'credentials','credential','sessiontoken','accesstoken','refreshtoken','studentname','studentnames','studentid','studentids',
          'learner','learnername','learnerid','employeeid','participantid','participantname','revieweremail','studentemail','email','phone','screenshot','screenshots','rawchoices','rawresponse'].includes(normalized)) return false;
        stack.push({value:v,depth:entry.depth+1});
      }
    }
  }
  return true;
}

export function ReviewQueue({ transport, getToken, demoOnly }: ReviewQueueProps) {
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const selected = useRef<File | null>(null);
  const pending = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const [fileReady,setFileReady] = useState(false);
  const [acknowledged,setAcknowledged] = useState(false);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState('기본 개발 목록을 불러오거나 후보 아카이브 JSON을 선택할 수 있습니다.');
  const [summary,setSummary] = useState<Summary | null>(null);
  const [error,setError] = useState(false);

  const cancelPending = () => {
    sequence.current++;
    pending.current?.abort();
    pending.current = null;
  };
  useEffect(() => {
    cancelPending();
    selected.current = null;
    if (fileInput.current) fileInput.current.value = '';
    setFileReady(false);setAcknowledged(false);setBusy(false);setSummary(null);setError(false);
    setStatus('기본 개발 목록을 불러오거나 후보 아카이브 JSON을 선택할 수 있습니다.');
    return () => cancelPending();
  },[demoOnly,transport,getToken]);

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    if (demoOnly) return;
    cancelPending();setBusy(false);setSummary(null);setError(false);setAcknowledged(false);
    const file = event.currentTarget.files?.[0] ?? null;
    selected.current = null;
    if (!file) { setFileReady(false);setStatus('파일이 선택되지 않았습니다.');return; }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      event.currentTarget.value='';setFileReady(false);setError(true);setStatus('JSON 파일은 1바이트 이상 512 KiB 이하여야 합니다.');return;
    }
    selected.current=file;
    setFileReady(true);
    setStatus('파일이 선택되었습니다. 아직 파일을 읽거나 전송하지 않았습니다.');
  }

  function cancel() {
    cancelPending();setBusy(false);setSummary(null);setError(false);
    setStatus('요청을 취소했습니다. 서버 응답은 표시하지 않습니다.');
  }

  function clear() {
    cancelPending();selected.current=null;
    if (fileInput.current) fileInput.current.value='';
    setFileReady(false);setAcknowledged(false);setBusy(false);setSummary(null);setError(false);
    setStatus('선택 파일과 검증 결과를 화면에서 지웠습니다.');
  }

  async function request(kind: 'catalog' | 'validate') {
    if (demoOnly || pending.current) return;
    const file = selected.current;
    if (kind === 'validate' && (!file || !acknowledged)) return;
    const controller = new AbortController();
    const id = ++sequence.current;
    pending.current=controller;
    const current = () => sequence.current === id && !controller.signal.aborted;
    setBusy(true);setSummary(null);setError(false);
    setStatus(kind === 'catalog' ? '개발용 판본 목록을 불러오는 중입니다.' : transient);
    try {
      let data: unknown;
      if (kind === 'validate') {
        try {
          if (!file || file.size === 0 || file.size > MAX_BYTES) throw new Error();
          const raw = await file.text();
          if (!current()) return;
          if (new TextEncoder().encode(raw).byteLength > MAX_BYTES) throw new Error();
          data = JSON.parse(raw);
          if (!candidateIsSafe(data) || new TextEncoder().encode(JSON.stringify(data)).byteLength > MAX_BYTES) throw new Error();
        } catch {
          if (current()) { setError(true);setStatus(safeFileFailure); }
          return;
        }
      }
      if (!current()) return;
      const token = await getToken();
      if (!current()) return;
      if (!token) { setError(true);setStatus('강사 인증을 다시 확인해 주세요.');return; }
      const response = await transport.api<unknown>('/content-admin/review-queue', {
        method: kind === 'catalog' ? 'GET' : 'POST', token, signal:controller.signal,
        ...(kind === 'validate' ? { data } : {}),
      });
      if (!current()) return;
      const safe = projectSummary(response);
      if (!safe) { setError(true);setStatus(genericFailure);return; }
      setSummary(safe);
      setStatus(kind === 'catalog' ? '기본 개발 목록의 판본을 확인했습니다. 운영 승인 상태가 아닙니다.' : '제공한 아카이브의 판본과 검토 기록을 확인했습니다. 실제 승인이나 게시가 아닙니다.');
    } catch {
      if (current()) { setError(true);setStatus(genericFailure); }
    } finally {
      if (current()) { pending.current=null;setBusy(false); }
    }
  }

  return (
    <section className="review-queue" aria-labelledby={uid+'-heading'}>
      <div className="review-queue-heading">
        <p className="kicker">REVIEW QUEUE · DEV</p>
        <h2 id={uid+'-heading'}>판본별 콘텐츠 검토 대기열</h2>
      </div>
      <p className="muted">읽기 전용 개발 기능입니다. 실제 검토자 신원, 출처 원문, 배포 권한은 확인하지 않습니다. 운영 승인·게시·서명·저장을 수행하지 않습니다.</p>
      {demoOnly ? (
        <div className="review-queue-demo">
          <p><strong>가상 예시 · 가상 팩 v2 / 최신 판본 / 근거 기록 대기</strong></p>
          <p>모의 미리보기에서는 파일 선택·전송·검토 목록 요청을 사용할 수 없습니다. 실제 검토 결과가 아닙니다. 가상의 변경 유형: 라운드와 제목. 운영 승인 아님.</p>
        </div>
      ) : (
        <>
          <div className="review-queue-actions">
            <button type="button" data-review-queue-action="load" disabled={busy} onClick={() => void request('catalog')}>기본 개발 목록 불러오기</button>
          </div>
          <div className="review-queue-input">
            <label htmlFor={uid+'-file'}>선택 사항: 후보 아카이브 JSON (최대 512 KiB)</label>
            <p id={uid+'-help'} className="muted">bundle, evidence, events, trust 네 항목을 포함한 공개·가상 자료만 사용하세요. 실제 교육생 정보·내부 자료·개인정보·비밀번호·인증 토큰·개인키는 입력하지 마세요. 서명용 공개키만 허용합니다. 파일은 후보 판본 확인 버튼을 누른 뒤 읽고 개발 서버에 전송합니다.</p>
            <input ref={fileInput} id={uid+'-file'} aria-describedby={uid+'-help'} type="file" accept=".json,application/json" disabled={busy} onChange={selectFile}/>
            <label className="review-queue-consent">
              <input type="checkbox" checked={acknowledged} disabled={!fileReady || busy} onChange={e=>setAcknowledged(e.currentTarget.checked)}/>
              공개·가상 자료만 포함했고 제한 사항을 확인했습니다.
            </label>
            <div className="review-queue-actions">
              <button type="button" className="primary" data-review-queue-action="validate" disabled={!fileReady || !acknowledged || busy} onClick={()=>void request('validate')}>후보 판본 대기열 확인</button>
              {busy && <button type="button" data-review-queue-action="cancel" onClick={cancel}>요청 취소</button>}
              <button type="button" data-review-queue-action="clear" onClick={clear}>파일·결과 지우기</button>
            </div>
          </div>
          <p className={'review-queue-status'+(error?' review-queue-error':'')} role="status" aria-live="polite" aria-atomic="true">{status}</p>
          {summary && (
            <div className="review-queue-results" aria-label="판본별 읽기 전용 검토 상태">
              <h3>판본 대기열 요약</h3>
              <p>팩 {summary.counts.packs}개 · 전체 판본 {summary.counts.versions}개 · 최신 판본 {summary.counts.latest}개</p>
              <p>근거 대기 {summary.counts.awaitingEvidence}개 · 검토 대기 {summary.counts.awaitingReview}개 · 검토 서명 기록 {summary.counts.reviewRecords}개 · 게시 관련 서명 기록 {summary.counts.currentReleaseRecords}개</p>
              <p className="muted">최신 판본은 아카이브의 가장 높은 버전이며 운영 게시를 뜻하지 않습니다. 변경 건수는 구조 비교 결과로서 교육 내용의 정확성을 확인한 것이 아닙니다. 제공된 신뢰키의 실제 권한과 출처도 확인하지 않았습니다. 운영 승인 아님 · 게시되지 않음.</p>
              <ul className="review-queue-records">
                {summary.records.map(record => (
                  <li className="review-queue-record" key={record.packId+'@'+record.version}>
                    <h4>{record.packId} · v{record.version}</h4>
                    <p><strong>{record.latest?'최신 판본':'이전 판본'}</strong> · {record.kind==='initial'?'최초 판본':'개정 판본'}</p>
                    <p>{WORKFLOW[record.workflowState]}</p>
                    <p className="review-queue-hash">콘텐츠 해시 <code>{record.hash}</code></p>
                    <p className="review-queue-hash">이전 해시 {record.priorHash?<code>{record.priorHash}</code>:'없음 (최초 판본)'}</p>
                    <p className="review-queue-delta">변경 항목: {record.changedSections.length?record.changedSections.map(s=>SECTIONS[s]).join(' · '):'표시할 변경 없음'}</p>
                    <p className="review-queue-delta">빙고 칸 추가 {record.tileChanges.added} · 삭제 {record.tileChanges.removed} · 변경 {record.tileChanges.changed}</p>
                    <p className="review-queue-delta">라운드 추가 {record.roundChanges.added} · 삭제 {record.roundChanges.removed} · 변경 {record.roundChanges.changed}</p>
                    <div className="review-queue-blockers"><h5>남은 확인 사항</h5><ul>{record.blockers.map(b=><li key={b}>{BLOCKERS[b]}</li>)}</ul></div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
