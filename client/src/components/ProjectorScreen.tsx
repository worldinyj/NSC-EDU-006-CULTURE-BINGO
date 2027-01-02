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
              </div>
            )}
            {state.phase === 'ROUND_REVEALED' && <LearningGuide state={state} role="projector" />}
          </div>
        )}
    </section>
  );
}
