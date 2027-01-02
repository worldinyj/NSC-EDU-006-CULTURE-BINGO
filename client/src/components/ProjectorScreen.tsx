import { PublicSourceNote } from './PublicSourceNote';
import { useState, type FormEvent } from 'react';
import { BingoMascot } from './BingoMascot';
import { LearningGuide } from './LearningGuide';
import { PracticeDebrief } from './PracticeDebrief';
import { PreviewEntryCard } from './PreviewEntryCard';
import { QrJoinCard } from './QrJoinCard';
import {
  getTimeStatusLabel,
  isRevealVisible,
  type PublicGameState,
  type Role,
} from '../types/api';

interface ProjectorScreenProps {
  state: PublicGameState | null;
  previewAvailable: boolean;
  previewMode: boolean;
  busy: boolean;
  remainingSec: number | null;
  isLowTime: boolean;
  qrUrl: string | null;
  qrError: boolean;
  qrLoading: boolean;
  onStartPreview: () => Promise<void>;
  onSwitchRole: (role: Role) => void;
  standalone?: boolean;
  onPairCode?: (code: string) => Promise<boolean>;
}

export function ProjectorScreen({
  state,
  previewAvailable,
  previewMode,
  busy,
  remainingSec,
  isLowTime,
  qrUrl,
  qrError,
  qrLoading,
  onStartPreview,
  onSwitchRole,
  standalone = false,
  onPairCode,
}: ProjectorScreenProps) {
  if (!state && standalone) {
    return (
      <div className="projector-waiting">
        <section className="card" role="status">
          <p className="kicker">PROJECTOR · READ ONLY</p>
          <div className="mascot-heading"><h1 className="sp">프로젝터 연결 중</h1><BingoMascot pose="welcome" /></div>
          <p className="muted sp">강사 화면의 세션 정보를 불러오고 있어요.</p>
        </section>
      </div>
    );
  }
  if (!state) {
    return (
      <div className="projector-waiting">
        <section className="card">
          <p className="kicker">PROJECTOR STANDBY</p>
          <div className="mascot-heading"><h1 className="sp">프로젝터 대기</h1><BingoMascot pose="welcome" /></div>
          <p className="muted sp">강사 화면에서 세션을 먼저 열어 주세요.</p>
          <button
            type="button"
            className="primary sp"
            data-rolego="host"
            onClick={() => onSwitchRole('host')}
          >
            강사 화면으로
          </button>
        </section>
        {onPairCode && <ProjectorPairForm onPairCode={onPairCode} />}
        {previewAvailable && !previewMode && (
          <PreviewEntryCard busy={busy} onStartPreview={() => void onStartPreview()} />
        )}
      </div>
    );
  }

  const reveal = isRevealVisible(state) ? state.round.reveal : null;
  const submittedCount = state.round?.submittedCount ?? 0;
  const pct =
    state.participants > 0
      ? Math.min(100, Math.round((100 * submittedCount) / state.participants))
      : 0;
  const timeText = getTimeStatusLabel(state.phase, remainingSec);

  return (
    <section className="projector" aria-label="교실 대형 프로젝터 화면">
      <div className="row projector-top">
        <span className="kicker">CULTURE BINGO / CLASSROOM</span>
        <span className="projector-mode-label">
          {state.previewOnly ? 'PREVIEW DEMO · 모의 전용' : standalone ? 'PROJECTOR · 읽기 전용 · 비운영' : 'LOCAL DEV · 비운영'}
        </span>
      </div>

      {state.phase === 'LOBBY' && (
        <div className="projector-lobby">
          <div className="mascot-heading projector-mascot-heading"><h1 className="centered">함께 참여해 주세요</h1><BingoMascot pose="welcome" /></div>
          <QrJoinCard
            state={state}
            qrUrl={qrUrl}
            qrError={qrError}
            qrLoading={qrLoading}
          />
          <p className="muted centered sp">
            현재 참가 인원 <strong className="projector-emphasis">{state.participants}명</strong>
          </p>
          <LearningGuide state={state} role="projector" />
        </div>
      )}

      {state.phase === 'FINISHED' && (
        <div className="projector-summary">
          <p className="kicker sp">COMPLETE</p>
          <div className="mascot-heading projector-mascot-heading"><h1>함께 완성한 안전문화 실천</h1><BingoMascot pose="celebrate" /></div>
          <PracticeDebrief state={state} />
        </div>
      )}

      {state.phase === 'CANCELLED' && (
        <div className="projector-summary">
          <div className="mascot-heading projector-mascot-heading"><h1>세션 종료</h1><BingoMascot pose="encouraging" /></div>
          <p className="muted sp">진행 중인 세션이 종료되었습니다.</p>
        </div>
      )}

      {state.phase !== 'LOBBY' &&
        state.phase !== 'FINISHED' &&
        state.phase !== 'CANCELLED' && (
          <div className="projector-round">
            <p className="kicker sp">
              ROUND {state.round?.index ?? 0} / {state.settings.roundCount}
            </p>
            <div className="mascot-heading projector-mascot-heading"><h1>{state.round?.scenario}</h1><BingoMascot pose={state.phase==='ROUND_REVEALED'?'explain':'thinking'} /></div>

            <div className="projector-telemetry">
              <span
                className={isLowTime ? 'timer timerLive low' : 'timer timerLive'}
                data-low-time={isLowTime ? 'true' : 'false'}
              >
                {isLowTime ? `마감 임박 ${timeText}` : timeText}
              </span>
              <span className="projector-response-count tabular-nums">
                {submittedCount} / {state.participants} 응답 ({pct}%)
              </span>
            </div>

            <div
              className="response"
              role="progressbar"
              aria-label={`응답 현황 ${submittedCount}/${state.participants}`}
              aria-valuemin={0}
              aria-valuemax={Math.max(1, state.participants)}
              aria-valuenow={submittedCount}
            >
              <i style={{ width: `${pct}%` }} />
            </div>

            {reveal && (
              <div className="projector-reveal" aria-live="polite">
                <div className="action-list">
                  {reveal.accepted.map(tile => (
                    <span key={tile.id}>{tile.label}</span>
                  ))}
                </div>
                <h2>{reveal.explanation}</h2>
                <PublicSourceNote reveal={reveal} />
              </div>
            )}
            {state.phase === 'ROUND_REVEALED' && <LearningGuide state={state} role="projector" />}
          </div>
        )}
    </section>
  );
}

// Separate projector device: type the 6-digit code shown on the instructor screen.
function ProjectorPairForm({ onPairCode }: { onPairCode: (code: string) => Promise<boolean> }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setMessage('6자리 숫자를 입력해 주세요.'); return; }
    setBusy(true); setMessage('');
    const ok = await onPairCode(code).catch(() => false);
    setBusy(false);
    if (!ok) setMessage('연결 코드가 맞지 않거나 만료되었어요. 강사 화면의 새 코드를 확인해 주세요.');
  }
  return (
    <section className="card projector-pair-card" aria-labelledby="projector-pair-heading">
      <h2 id="projector-pair-heading">프로젝터 연결 코드로 연결</h2>
      <p className="muted">강사 화면의 "프로젝터 전용 화면"에서 받은 6자리 코드를 입력하면 이 기기가 읽기 전용 프로젝터가 돼요.</p>
      <form id="projector-pair" onSubmit={e => void submit(e)}>
        <label htmlFor="projector-pair-code">연결 코드</label>
        <input id="projector-pair-code" name="pairCode" inputMode="numeric" autoComplete="off" pattern="\d{6}" maxLength={6}
          value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
        <button type="submit" className="primary" disabled={busy}>{busy ? '연결 중…' : '프로젝터로 연결'}</button>
      </form>
      <p className="muted" role="status" aria-live="polite">{message}</p>
    </section>
  );
}
