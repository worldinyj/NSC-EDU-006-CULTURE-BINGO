import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import type { ClientTransport } from '../api/transport';

export interface ContentWorkbenchProps {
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
type WorkflowState = keyof typeof WORKFLOW;
type RecordSummary = { packId: string; version: number; hash: string; workflowState: WorkflowState; evidenceHash: string | null };
type Summary = { records: RecordSummary[]; counts: { packs: number; awaitingEvidence: number; awaitingReview: number; reviewRecords: number; currentReleaseRecords: number }; trustBasis: 'none' | 'caller-supplied-preview' };
const object = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (x: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(x, key);
const digest = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const count = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 500;
const exact = (x: unknown, keys: string[]) => object(x) && Object.keys(x).length === keys.length && keys.every(k => own(x,k));
const genericFailure = '요청을 확인하지 못했습니다. 입력 형식과 개발용 서버 상태를 확인한 후 다시 시도해 주세요.';
const safeFileFailure = '공개·가상 자료용 JSON 형식 또는 크기 제한을 확인해 주세요. 파일은 서버에 보내지 않았습니다.';
const transient = '검증 중입니다. 이 작업은 콘텐츠를 게시하거나 승인하지 않습니다.';

function projectSummary(value: unknown): Summary | null {
  // Project only bounded, machine-readable fields. No raw server errors, notes, titles,
  // actor identifiers, evidence records, URLs, source contents or signatures displayed.
  if (!object(value) || value.mode !== 'development-read-only' ||
      value.releaseExecuted !== false || value.approvedForProduction !== false ||
      value.sourceProofVerification !== 'not-performed' || value.signerIdentityVerification !== 'not-performed' ||
      (value.trustBasis !== 'none' && value.trustBasis !== 'caller-supplied-preview') ||
      !Array.isArray(value.records) || value.records.length > 500 || !object(value.counts)) return null;
  const records: RecordSummary[] = [];
  const ids = new Set<string>();
  for (const item of value.records) {
    if (!object(item) || typeof item.packId !== 'string' || !/^[A-Z0-9-]{3,64}$/.test(item.packId) ||
        typeof item.version !== 'number' || !Number.isSafeInteger(item.version) || item.version < 1 ||
        !digest(item.hash) || typeof item.workflowState !== 'string' || !own(WORKFLOW,item.workflowState) ||
        (item.evidenceHash !== null && !digest(item.evidenceHash))) return null;
    const id = item.packId + '@' + item.version;
    if (ids.has(id)) return null;
    ids.add(id);
    records.push({ packId: item.packId, version: item.version, hash: item.hash,
      workflowState: item.workflowState as WorkflowState, evidenceHash: item.evidenceHash });
  }
  const c = value.counts;
  if (!count(c.packs) || !count(c.awaitingEvidence) || !count(c.awaitingReview) ||
      !count(c.reviewRecords) || !count(c.currentReleaseRecords)) return null;
  if (c.packs !== records.length ||
      c.awaitingEvidence !== records.filter(r => r.workflowState === 'awaiting-evidence').length ||
      c.awaitingReview !== records.filter(r => r.workflowState === 'evidence-awaiting-review').length ||
      c.reviewRecords !== records.filter(r => r.workflowState === 'review-evidence-signature-valid').length ||
      c.currentReleaseRecords !== records.filter(r => r.workflowState === 'release-evidence-signatures-valid').length) return null;
  return { records, counts: { packs:c.packs, awaitingEvidence:c.awaitingEvidence, awaitingReview:c.awaitingReview,
    reviewRecords:c.reviewRecords, currentReleaseRecords:c.currentReleaseRecords }, trustBasis:value.trustBasis };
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

export function ContentWorkbench({ transport, getToken, demoOnly }: ContentWorkbenchProps) {
  const uid = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const selected = useRef<File | null>(null);
  const pending = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const [fileReady,setFileReady] = useState(false);
  const [acknowledged,setAcknowledged] = useState(false);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState('검토 목록을 불러오거나 JSON 파일을 선택할 수 있습니다.');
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
    setStatus('검토 목록을 불러오거나 JSON 파일을 선택할 수 있습니다.');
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
    setStatus(kind === 'catalog' ? '개발용 검토 목록을 불러오는 중입니다.' : transient);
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
      const response = await transport.api<unknown>(kind === 'catalog' ? '/content-admin/catalog' : '/content-admin/validate', {
        method: kind === 'catalog' ? 'GET' : 'POST', token, signal:controller.signal,
        ...(kind === 'validate' ? { data } : {}),
      });
      if (!current()) return;
      const safe = projectSummary(response);
      if (!safe) { setError(true);setStatus(genericFailure);return; }
      setSummary(safe);
      setStatus(kind === 'catalog' ? '개발용 목록을 확인했습니다. 운영 승인 상태가 아닙니다.' : '제공된 자료의 형식·해시·서명 검증 결과입니다. 실제 승인이나 게시가 아닙니다.');
    } catch {
      if (current()) { setError(true);setStatus(genericFailure); }
    } finally {
      if (current()) { pending.current=null;setBusy(false); }
    }
  }

  return (
    <section className="content-workbench" aria-labelledby={uid+'-heading'}>
      <div className="content-workbench-heading">
        <p className="kicker">CONTENT WORKBENCH · DEV</p>
        <h2 id={uid+'-heading'}>콘텐츠 검토 작업대</h2>
      </div>
      <p className="muted">읽기 전용 개발 기능입니다. 실제 검토자 신원, 출처 원문, 배포 권한은 확인하지 않습니다. 운영 승인·게시·서명·저장을 수행하지 않습니다.</p>
      {demoOnly ? (
        <div className="content-workbench-demo">
          <p><strong>가상 예시 · 근거 기록 대기</strong></p>
          <p>모의 미리보기에서는 파일 선택·전송·검토 목록 요청을 사용할 수 없습니다. 실제 검토 결과가 아닙니다.</p>
        </div>
      ) : (
        <>
          <div className="content-workbench-actions">
            <button type="button" data-content-action="load" disabled={busy} onClick={() => void request('catalog')}>개발 목록 불러오기</button>
          </div>
          <div className="content-workbench-input">
            <label htmlFor={uid+'-file'}>검증 자료 JSON (최대 512 KiB)</label>
            <p id={uid+'-help'} className="muted">bundle, evidence, events, trust 네 항목을 포함한 공개·가상 자료만 사용하세요. 실제 교육생 정보·내부 자료·개인정보·비밀번호·인증 토큰·개인키는 입력하지 마세요. 서명용 공개키만 허용합니다. 파일은 검증 버튼을 누른 뒤 읽고 개발 서버에 전송합니다.</p>
            <input ref={fileInput} id={uid+'-file'} aria-describedby={uid+'-help'} type="file" accept=".json,application/json" disabled={busy} onChange={selectFile}/>
            <label className="content-workbench-consent">
              <input type="checkbox" checked={acknowledged} disabled={!fileReady || busy} onChange={e=>setAcknowledged(e.currentTarget.checked)}/>
              공개·가상 자료만 포함했고 제한 사항을 확인했습니다.
            </label>
            <div className="content-workbench-actions">
              <button type="button" className="primary" data-content-action="validate" disabled={!fileReady || !acknowledged || busy} onClick={()=>void request('validate')}>읽기 전용 검증 실행</button>
              {busy && <button type="button" data-content-action="cancel" onClick={cancel}>요청 취소</button>}
              <button type="button" data-content-action="clear" onClick={clear}>파일·결과 지우기</button>
            </div>
          </div>
          <p className={'content-workbench-status'+(error?' content-workbench-error':'')} role="status" aria-live="polite" aria-atomic="true">{status}</p>
          {summary && (
            <div className="content-workbench-results" aria-label="읽기 전용 형식 검증 결과">
              <h3>개발용 검증 요약</h3>
              <p>팩 {summary.counts.packs}개 · 근거 대기 {summary.counts.awaitingEvidence}개 · 검토 대기 {summary.counts.awaitingReview}개 · 검토 서명 기록 {summary.counts.reviewRecords}개 · 게시 관련 서명 기록 {summary.counts.currentReleaseRecords}개</p>
              <p className="muted">{summary.trustBasis === 'caller-supplied-preview' ? '제공자가 입력한 신뢰키만 사용해 검증했습니다. 신뢰키의 실제 권한과 출처는 확인하지 않았습니다.' : '검증에 외부 신뢰키가 사용되지 않았습니다.'} 운영 승인 아님 · 게시되지 않음.</p>
              <ul className="content-workbench-records">
                {summary.records.map(record => (
                  <li className="content-workbench-record" key={record.packId+'@'+record.version}>
                    <h4>{record.packId} · v{record.version}</h4>
                    <p>{WORKFLOW[record.workflowState]}</p>
                    <p className="content-workbench-hash">콘텐츠 해시 <code>{record.hash}</code></p>
                    <p className="content-workbench-hash">근거 해시 {record.evidenceHash ? <code>{record.evidenceHash}</code> : '없음'}</p>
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
