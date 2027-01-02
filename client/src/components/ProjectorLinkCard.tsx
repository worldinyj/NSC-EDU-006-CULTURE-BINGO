import { useState } from 'react';
import type { ClientTransport } from '../api/transport';
import { projectorLink } from '../projectorCapability';

interface Props {
  sid: string;
  transport: ClientTransport;
  getToken: () => Promise<string | null>;
  preview?: boolean;
}

interface IssueResult { projectorToken: string; pairCode?: string; pairExpiresAt?: number }

// Instructor-only: issues a read-only projector link for this session (local
// development server). The projector screen then runs on its own device with
// its own limited permission, not with the instructor's sign-in.
export function ProjectorLinkCard({ sid, transport, getToken, preview = false }: Props) {
  const [link, setLink] = useState<string | null>(null);
  const [pairCode, setPairCode] = useState<string | null>(null);
  const call = <T,>(path: string, token: string) => (preview ? transport.previewApi<T>(path, { method: 'POST', data: {}, token }) : transport.api<T>(path, { method: 'POST', data: {}, token }));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>('');

  async function issue() {
    setBusy(true); setMessage('');
    try {
      const token = await getToken();
      if (!token) throw new Error('no token');
      const out = await call<IssueResult>(`/sessions/${sid}/projector`, token);
      setLink(projectorLink(window.location.origin, out.projectorToken, preview));
      setPairCode(out.pairCode ?? null);
      setMessage('프로젝터 PC에서 /projector 화면을 열고 연결 코드를 입력하거나 링크를 여세요. 코드는 10분 동안 한 번만 쓸 수 있어요.');
    } catch {
      setMessage('프로젝터 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally { setBusy(false); }
  }

  async function revoke() {
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('no token');
      await call(`/sessions/${sid}/projector/revoke`, token);
      setLink(null);
      setPairCode(null);
      setMessage('프로젝터 링크를 모두 끊었어요.');
    } catch {
      setMessage('프로젝터 링크를 끊지 못했어요. 다시 시도해 주세요.');
    } finally { setBusy(false); }
  }

  return (
    <section className="card projector-link-card" aria-labelledby="projector-link-heading">
      <h3 id="projector-link-heading">프로젝터 전용 화면</h3>
      <p className="muted">읽기 전용 링크예요. 참가자 이름·선택·정답은 공개 전까지 보이지 않아요.</p>
      <div className="row">
        <button type="button" className="primary" data-action="projector-link" disabled={busy} onClick={() => void issue()}>
          {link ? '새 링크 만들기' : '프로젝터 링크 만들기'}
        </button>
        <button type="button" data-action="projector-revoke" disabled={busy} onClick={() => void revoke()}>링크 끊기</button>
      </div>
      {pairCode && (
        <p className="projector-pair-code" aria-label={`프로젝터 연결 코드 ${pairCode.split('').join(' ')}`}>
          <span className="muted">프로젝터 연결 코드</span> <strong className="code" data-projector-pair-code>{pairCode}</strong>
        </p>
      )}
      {link && (
        <p className="projector-link-value">
          <label htmlFor="projector-link-input">프로젝터 링크</label>
          <input id="projector-link-input" readOnly value={link} onFocus={e => e.currentTarget.select()} />
        </p>
      )}
      <p className="muted" role="status" aria-live="polite">{message}</p>
    </section>
  );
}
