import { useEffect, useState } from 'react';
import type { PublicGameState } from '../types/api';

interface Props {
  state: PublicGameState;
  busy?: boolean;
  onClose?: () => void;
}

// Server returns only a frozen and disclosure-gated snapshot. This component
// never counts individual choices, sorts by performance, or displays live tallies.
export function PracticeDebrief({ state, busy = false, onClose }: Props) {
  const closed = state.practiceCollection === 'closed';
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { setConfirm(false); }, [state.sid, closed]);
  const summary = (state.role === 'host' || state.role === 'projector') && closed ? state.practiceSummary : undefined;
  const rows = summary?.kind === 'distribution' ? summary.rows : null;
  const total = rows?.reduce((n, row) => n + row.count, 0) ?? 0;
  return (
    <section className="practice-debrief" aria-label="실천 행동 마무리" data-practice-collection={closed ? 'closed' : 'open'}>
      <div className="debrief-header">
        <span className="kicker">REFLECT &amp; ACT</span>
        <span className="debrief-chip">{closed ? '선택 마감' : '실천 선택 받는 중'}</span>
      </div>
      <h2>{closed ? '함께 돌아보는 실천 행동' : '다음 업무에서 실천할 행동은?'}</h2>
      {!closed && (
        <>
          <p className="muted">각자 한 가지를 선택하거나 선택하지 않아도 됩니다. 마감 전에는 바꿀 수 있으며, 중간 집계는 공개하지 않습니다.</p>
          {onClose && (
            <div className="debrief-controls">
              <button type="button" className="primary" data-command="closePractice" disabled={busy}
                onClick={() => { if (confirm) onClose(); else setConfirm(true); }}>
                {confirm ? '선택 마감 확정' : '실천 선택 마감 및 요약'}
              </button>
              {confirm && <button type="button" disabled={busy} onClick={() => setConfirm(false)}>계속 받기</button>}
              {confirm && <p className="muted" role="status">마감하면 추가 선택 및 수정이 불가하며 결과는 한 번만 확정됩니다.</p>}
            </div>
          )}
        </>
      )}
      {closed && rows && total > 0 && (
        <div className="debrief-results" aria-label="학급 전체 익명 실천 행동 집계">
          <p className="muted">학급 전체의 마감된 선택입니다. 항목은 원래 행동 순서로 표시합니다.</p>
          <ul className="debrief-bars">
            {rows.map(row => (
              <li key={row.tileId}>
                <div className="debrief-row"><span>{row.label}</span><strong>{row.count}명</strong></div>
                <div className="debrief-track" aria-hidden="true"><span style={{ width: `${100 * row.count / total}%` }} /></div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {closed && !rows && <p className="debrief-notice">개인 선택 보호를 위해 분포를 공개하지 않습니다. 아래 질문으로 함께 이야기해 보세요.</p>}
      <div className="debrief-prompt">
        <span className="kicker">함께 생각하기</span>
        <p>다음 업무에서 실천할 행동을 하나 정해 보세요. ‘언제, 어떤 상황에서, 무엇을 할지’ 마음속으로 한 문장으로 적어봅니다. 공유는 원하는 분만 해 주세요.</p>
      </div>
      <p className="muted debrief-note">개인의 선택이나 실천 성과를 평가하는 자료가 아닙니다.</p>
    </section>
  );
}
