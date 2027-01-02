import { useState } from 'react';
import type { ClientTransport } from '../api/transport';
import { projectorLink } from '../projectorCapability';

interface Props {
  sid: string;
  transport: ClientTransport;
  getToken: () => Promise<string | null>;
}

// Instructor-only: issues a read-only projector link for this session (local
// development server). The projector screen then runs on its own device with
// its own limited permission, not with the instructor's sign-in.
export function ProjectorLinkCard({ sid, transport, getToken }: Props) {
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>('');

  async function issue() {
    setBusy(true); setMessage('');
    try {
      const token = await getToken();
      if (!token) throw new Error('no token');
      const out = await transport.api<{ projectorToken: string }>(`/sessions/${sid}/projector`, { method: 'POST', data: {}, token });
      setLink(projectorLink(window.location.origin, out.projectorToken));
      setMessage('프로젝터 전용 링크를 만들었어요. 프로젝터 PC 브라우저에서 열어 주세요.');
    } catch {
      setMessage('프로젝터 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally { setBusy(false); }
  }

  async function revoke() {
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('no token');
      await transport.api(`/sessions/${sid}/projector/revoke`, { method: 'POST', data: {}, token });
      setLink(null);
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
