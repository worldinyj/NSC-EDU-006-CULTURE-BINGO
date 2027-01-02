import { ROUND_DURATION_DEFAULT_SEC, ROUND_DURATION_PRESETS_SEC } from '../roundSettings';
import { BingoMascot, BingoWorldProps } from './BingoMascot';
import { LearningGuide } from './LearningGuide';
import { PracticeDebrief } from './PracticeDebrief';
import { useEffect, useState, type FormEvent } from 'react';
import { PreviewEntryCard } from './PreviewEntryCard';
import { PublicSourceNote } from './PublicSourceNote';
import { QrJoinCard } from './QrJoinCard';
import { RoundProgress } from './RoundProgress';
import { ScenarioCard } from './ScenarioCard';
import {
  getPhaseShortLabel,
  isRevealVisible,
  type AuthMode,
  type CreateSessionInput,
  type HostCommandAction,
  type PackSummary,
  type PublicGameState,
  type Role,
  type SessionSummary,
} from '../types/api';

interface HostScreenProps {
  authMode: AuthMode;
  authSignedIn: boolean;
  previewAvailable: boolean;
  previewMode: boolean;
  state: PublicGameState | null;
  packList: PackSummary[];
  sessionList: SessionSummary[];
  previewPacks: PackSummary[];
  confirmCancel: boolean;
  busy: boolean;
  remainingSec: number | null;
  isLowTime: boolean;
  qrUrl: string | null;
  qrError: boolean;
  qrLoading: boolean;
  onStartPreview: () => Promise<void>;
  onResetPreview: () => void;
  onCreatePreviewSession: (input: CreateSessionInput) => Promise<void>;
  onSimulatePreviewBots: () => Promise<void>;
  onHostLoginLocal: (key: string) => Promise<void>;
  onHostLoginEmulator: (email: string, password: string) => Promise<void>;
  onHostLogout: () => Promise<void>;
  onCreateSession: (input: CreateSessionInput) => Promise<void>;
  onResumeSession: (sid: string) => Promise<void>;
  onLeaveSession: () => Promise<void>;
  onSendCommand: (action: HostCommandAction) => Promise<void>;
  onSwitchRole: (role: Role) => void;
}

export function HostScreen({
  authMode,
  authSignedIn,
  previewAvailable,
  previewMode,
  state,
  packList,
  sessionList,
  previewPacks,
  confirmCancel,
  busy,
  remainingSec,
  isLowTime,
  qrUrl,
  qrError,
  qrLoading,
  onStartPreview,
  onResetPreview,
  onCreatePreviewSession,
  onSimulatePreviewBots,
  onHostLoginLocal,
  onHostLoginEmulator,
  onHostLogout,
  onCreateSession,
  onResumeSession,
  onLeaveSession,
  onSendCommand,
  onSwitchRole,
}: HostScreenProps) {
  const [hostKeyInput, setHostKeyInput] = useState<string>('');
  const [emailInput, setEmailInput] = useState<string>('');
  const [passwordInput, setPasswordInput] = useState<string>('');

  const activePacks = previewMode ? previewPacks : packList;
  const [packId, setPackId] = useState<string>(() => activePacks[0]?.id ?? '');
  const [roundCount, setRoundCount] = useState<number>(8);
  const [durationSec, setDurationSec] = useState<number>(ROUND_DURATION_DEFAULT_SEC);
  const [manualClose, setManualClose] = useState<boolean>(false);

  useEffect(() => {
    if (activePacks.length > 0 && !activePacks.some(p => p.id === packId)) {
      setPackId(activePacks[0].id);
    }
  }, [activePacks, packId]);

  // A pack can have fewer than 8 rounds (e.g. 7): offer only counts the chosen pack can run.
  const selectedPack = activePacks.find(p => p.id === packId) ?? activePacks[0];
  const maxRounds = Math.max(5, Math.min(8, selectedPack?.roundCount ?? 8));
  const roundOptions = [8, 7, 6, 5].filter(n => n <= maxRounds);
  useEffect(() => {
    if (roundCount > maxRounds) setRoundCount(maxRounds);
  }, [roundCount, maxRounds]);

  // 1. Unauthenticated host gate (real/emulator modes only)
  if (!previewMode && !authSignedIn) {
    if (authMode === 'pending' || authMode === 'error') {
      return (
        <div className="phone">
          <section className="card">
            <h1>강사 화면</h1>
            <p className="muted sp">
              인증 설정을 확인 중입니다. 연결이 실패하면 새로고침하세요.
            </p>
          </section>
        </div>
      );
    }

    if (authMode === 'firebase_emulator') {
      const handleEmulatorSubmit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        void onHostLoginEmulator(emailInput, passwordInput);
      };

      return (
        <div className="phone">
          <section className="card">
            <p className="kicker">FIREBASE EMULATOR · LOCAL ONLY</p>
            <div className="mascot-heading"><h1 className="sp">강사 로그인</h1><BingoMascot pose="welcome" /></div>
            <p className="muted sp">
              로컬 Firebase 에뮬레이터용 승인된 테스트 계정으로 로그인하세요. 실제 계정 정보를
              입력하지 마세요.
            </p>
            <form id="login" className="sp" onSubmit={handleEmulatorSubmit}>
              <label htmlFor="host-email">
                테스트 이메일
                <input
                  id="host-email"
                  name="email"
                  type="email"
                  autoComplete="off"
                  required
                  value={emailInput}
                  onChange={e => setEmailInput(e.target.value)}
                />
              </label>
              <label htmlFor="host-password">
                테스트 비밀번호
                <input
                  id="host-password"
                  name="password"
                  type="password"
                  autoComplete="off"
                  required
                  value={passwordInput}
                  onChange={e => setPasswordInput(e.target.value)}
                />
              </label>
              <button className="primary full-width" type="submit" disabled={busy}>
                {busy ? '인증 확인 중...' : '강사 로그인'}
              </button>
            </form>
          </section>
        </div>
      );
    }

    const handleLocalLogin = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      void onHostLoginLocal(hostKeyInput);
    };

    return (
      <div className="phone">
        <section className="card">
          <p className="kicker">INSTRUCTOR · LOCAL DEV</p>
          <div className="mascot-heading"><h1 className="sp">강사 시작</h1><BingoMascot pose="welcome" /></div>
          <p className="muted sp">
            로컬 서버의 터미널에 표시된 시연 전용 강사 키(또는 설정된 HOST_KEY)를 입력하세요.
          </p>
          <form id="login" className="sp" onSubmit={handleLocalLogin}>
            <label htmlFor="host-key">
              강사 키
              <input
                id="host-key"
                name="key"
                type="password"
                autoComplete="off"
                required
                value={hostKeyInput}
                onChange={e => setHostKeyInput(e.target.value)}
              />
            </label>
            <button className="primary full-width" type="submit" disabled={busy}>
              {busy ? '인증 확인 중...' : '강사 로그인'}
            </button>
          </form>
        </section>
        {previewAvailable && (
          <PreviewEntryCard busy={busy} onStartPreview={() => void onStartPreview()} />
        )}
      </div>
    );
  }

  // 2. Session creation form (preview or real)
  if (!state) {
    const handleCreate = (e: FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      const input: CreateSessionInput = {
        packId: packId || activePacks[0]?.id || '',
        packVersion: activePacks.find(p => p.id === (packId || activePacks[0]?.id))?.version,
        roundCount,
        durationSec,
        manualClose,
      };
      if (previewMode) {
        void onCreatePreviewSession(input);
      } else {
        void onCreateSession(input);
      }
    };

    return (
      <section className="card">
        <p className="kicker">
          {previewMode ? 'PREVIEW DEMO · 모의 전용' : 'SESSION SETUP · 가상 초안'}
        </p>
        <div className="mascot-heading"><h1 className="sp">{previewMode ? '모의 교실 열기' : '교실 열기'}</h1><BingoWorldProps /><BingoMascot pose="welcome" /></div>
        <p className="muted sp">
          {previewMode
            ? '가상 참여자 6명(체험자 1 + 모의 5)으로 동작하며 실제 참여자 수집과 저장은 비활성화됩니다.'
            : '모든 팩은 교육용 가상 초안입니다. 운영에 사용하지 마세요.'}
        </p>
        <form
          id={previewMode ? 'preview-create' : 'create'}
          className="sp"
          onSubmit={handleCreate}
        >
          <div className="field">
            <label htmlFor="session-pack-select">콘텐츠 팩</label>
            <select
              id="session-pack-select"
              name="packId"
              required
              value={packId}
              onChange={e => setPackId(e.target.value)}
            >
              {activePacks.map(pack => (
                <option key={pack.id} value={pack.id}>
                  {pack.title} · v{pack.version}{pack.publicReport ? ' · 공개 사건보고서' : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="cfg">
            <label>
              라운드
              <select
                name="roundCount"
                value={roundCount}
                onChange={e => setRoundCount(Number(e.target.value))}
              >
                {roundOptions.map(n => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              시간 (초)
              <select
                name="durationSec"
                value={durationSec}
                onChange={e => setDurationSec(Number(e.target.value))}
              >
                {ROUND_DURATION_PRESETS_SEC.map(sec => (
                  <option key={sec} value={sec}>{sec}</option>
                ))}
              </select>
            </label>
            <label className="checkbox-inline">
              <input
                type="checkbox"
                name="manualClose"
                checked={manualClose}
                onChange={e => setManualClose(e.target.checked)}
              />
              <span>수동 마감</span>
            </label>
          </div>
          <button
            className="primary sp"
            type="submit"
            disabled={busy || activePacks.length === 0}
          >
            {previewMode ? '모의 세션 만들기' : '세션 만들기'}
          </button>
        </form>

        {!previewMode && (
          <>
            <h3 className="sp-lg">저장된 세션</h3>
            {sessionList.length === 0 ? (
              <p className="muted sp">진행 중인 세션이 없습니다.</p>
            ) : (
              <div className="practice-list">
                {sessionList.map(item => (
                  <button
                    key={item.sid}
                    type="button"
                    data-resume={item.sid}
                    disabled={busy}
                    onClick={() => void onResumeSession(item.sid)}
                  >
                    {item.title} · {item.code} · {getPhaseShortLabel(item.phase)} (
                    {item.participants}명)
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              className="sp"
              data-action="logout"
              disabled={busy}
              onClick={() => void onHostLogout()}
            >
              로그아웃
            </button>
          </>
        )}
      </section>
    );
  }

  // 3. Active instructor console
  const reveal = isRevealVisible(state) ? state.round.reveal : null;
  const submittedCount = state.round?.submittedCount ?? 0;
  const responseRatio =
    state.participants > 0
      ? Math.min(100, Math.round((100 * submittedCount) / state.participants))
      : 0;

  return (
    <div className="layout">
      <section className="card">
        <p className="kicker">
          {previewMode
            ? 'INSTRUCTOR · PREVIEW DEMO'
            : authMode === 'firebase_emulator'
              ? 'INSTRUCTOR · FIREBASE EMULATOR'
              : 'INSTRUCTOR · LOCAL DEV'}
        </p>
        <div className="mascot-heading"><h1 className="sp">
          교실의 리듬을
          <br />
          편안하게 이끌어요.
        </h1><BingoMascot pose={state.phase==='FINISHED'?'reflection':state.phase==='CANCELLED'?'encouraging':state.phase==='ROUND_REVEALED'?'explain':state.phase==='LOBBY'?'welcome':'thinking'} /></div>
        <p className="muted sp">{state.pack.title} · {state.pack.publicReport ? '공개 사건보고서 기반 팩' : '가상 팩'}</p>

        {state.round && state.phase !== 'FINISHED' && state.phase !== 'CANCELLED' && (
          <div className="sp">
            <RoundProgress
              roundIndex={state.round.index}
              roundCount={state.settings.roundCount}
              phase={state.phase}
              remainingSec={remainingSec}
              isLowTime={isLowTime}
            />
            <ScenarioCard scenarioText={state.round.scenario} />
          </div>
        )}

        {state.phase !== 'FINISHED' && <div className="stat" aria-label="실시간 진행 현황">
          <div className="metric">
            <b data-metric="participants">{state.participants}</b>
            <span>참가 인원</span>
          </div>
          <div className="metric">
            <b data-metric="submitted">{submittedCount}</b>
            <span>접수 인원</span>
          </div>
          <div className="metric">
            <b data-metric="phase">{getPhaseShortLabel(state.phase)}</b>
            <span>진행 상태</span>
          </div>
        </div>}

        {state.round && state.phase !== 'FINISHED' && state.phase !== 'CANCELLED' && (
          <div className="host-response-meter" aria-label={`응답률 ${responseRatio}%`}>
            <div className="row muted">
              <span>라운드 응답 접수율</span>
              <span className="tabular-nums">
                {submittedCount} / {state.participants}명 ({responseRatio}%)
              </span>
            </div>
            <div className="meter-track">
              <i style={{ width: `${responseRatio}%` }} />
            </div>
          </div>
        )}

        <div className="control-grid sp">
          {state.phase === 'LOBBY' && (
            <button
              type="button"
              className="primary"
              data-command="start"
              disabled={busy || state.participants === 0}
              onClick={() => void onSendCommand('start')}
            >
              게임 시작
            </button>
          )}

          {state.phase === 'ROUND_OPEN' && (
            <>
              {remainingSec !== null && (
                <button
                  type="button"
                  data-command="extend"
                  disabled={busy}
                  onClick={() => void onSendCommand('extend')}
                >
                  5초 연장
                </button>
              )}
              <button
                type="button"
                className="primary"
                data-command="close"
                disabled={busy}
                onClick={() => void onSendCommand('close')}
              >
                응답 마감
              </button>
              {previewMode && (
                <button
                  type="button"
                  data-preview="simulate-bots"
                  disabled={busy}
                  onClick={() => void onSimulatePreviewBots()}
                >
                  모의 참여자 5명 응답 보내기
                </button>
              )}
            </>
          )}

          {state.phase === 'ROUND_CLOSED' && (
            <button
              type="button"
              className="primary"
              data-command="reveal"
              disabled={busy}
              onClick={() => void onSendCommand('reveal')}
            >
              해설 공개
            </button>
          )}

          {state.phase === 'ROUND_REVEALED' && (
            <>
              {state.round && state.round.index < state.settings.roundCount && (
                <button
                  type="button"
                  className="primary"
                  data-command="next"
                  disabled={busy}
                  onClick={() => void onSendCommand('next')}
                >
                  다음 상황
                </button>
              )}
              <button
                type="button"
                className="primary"
                data-command="finish"
                disabled={busy}
                onClick={() => void onSendCommand('finish')}
              >
                마무리
              </button>
            </>
          )}

          {((state.phase === 'FINISHED' && state.practiceCollection === 'closed') || state.phase === 'CANCELLED') && (
            <button
              type="button"
              className="primary"
              data-action={previewMode ? 'preview-reset' : 'leave'}
              disabled={busy}
              onClick={() => (previewMode ? onResetPreview() : void onLeaveSession())}
            >
              새 게임
            </button>
          )}
        </div>

        {state.phase === 'LOBBY' && <LearningGuide state={state} role="host" />}

        {state.phase === 'FINISHED' && <PracticeDebrief state={state} busy={busy} onClose={() => void onSendCommand('closePractice')} />}

        {reveal && state.phase !== 'FINISHED' && (
          <div className="explain" aria-live="polite">
            <h3>공개 결과</h3>
            <p className="explain-body">{reveal.explanation}</p>
            <PublicSourceNote reveal={reveal} />
            <p className="muted sp">
              {reveal.accepted.map(t => t.label).join(' · ')}
            </p>
            <p className="muted sp">
              {reveal.aggregate.privacySuppressed
                ? '선택 분포 비공개 (소규모 보호: 선택 10명·2개 항목·항목별 3명 기준 미달)'
                : Object.entries(reveal.aggregate.counts ?? {})
                    .map(([tileId, count]) => {
                      const label =
                        reveal.accepted.find(t => t.id === tileId)?.label ?? tileId;
                      return `${label}: ${count}명`;
                    })
                    .join(' · ') || '개별 소수 항목 비공개'}
            </p>
            <p className="muted">
              {reveal.bingoParticipants === null
                ? '빙고 수 비공개'
                : `${reveal.bingoParticipants}명 빙고 완성`}
            </p>
          </div>
        )}

        {state.phase === 'ROUND_REVEALED' && <LearningGuide state={state} role="host" />}

        {state.phase !== 'CANCELLED' && state.phase !== 'FINISHED' && (
          <button
            type="button"
            className={confirmCancel ? 'sp danger-confirm' : 'sp'}
            data-command="cancel"
            disabled={busy}
            onClick={() => void onSendCommand('cancel')}
          >
            {confirmCancel ? '정말 종료할까요? (다시 클릭)' : '세션 취소'}
          </button>
        )}
      </section>

      <aside className="card">
        {state.phase === 'FINISHED' ? (
          <>
            <p className="kicker">FACILITATOR GUIDE</p>
            <h2 className="sp">함께 이야기하기</h2>
            <p className="muted sp">개인에게 선택을 강요하거나 이유를 확인하지 마세요. 다음 업무에서 시도할 행동을 각자 생각하고, 원하는 경우에만 공유하도록 안내해 주세요.</p>
          </>
        ) : state.phase === 'LOBBY' ? (
          <>
            <p className="kicker">JOIN THE GAME</p>
            <h2 className="sp">참여 화면</h2>
            <QrJoinCard state={state} qrUrl={qrUrl} qrError={qrError} qrLoading={qrLoading} />
          </>
        ) : (
          <>
            <p className="kicker">JOIN CLOSED</p>
            <h2 className="sp">참가 마감</h2>
            <p className="muted sp" data-join-closed>
              게임이 시작되어 새로 들어올 수 없어요. 지금 참가 인원 {state.participants}명으로 진행해요.
            </p>
          </>
        )}
        {previewMode && (
          <button
            type="button"
            className="primary full-width sp"
            data-rolego="player"
            onClick={() => onSwitchRole('player')}
          >
            교육생 화면에서 선택하기
          </button>
        )}
        <button
          type="button"
          className="dark full-width sp"
          data-rolego="projector"
          onClick={() => onSwitchRole('projector')}
        >
          프로젝터로 전환
        </button>
        <p className="muted sp">
          {previewMode
            ? '모의 데이터 미리보기 전용입니다. 실제 참여자 수집과 영구 저장은 비활성화되어 있습니다.'
            : '별도 창은 같은 강사 브라우저에서 인증을 유지해야 합니다. 해설과 집계는 서버 공개 후에만 표시됩니다.'}
        </p>
      </aside>
    </div>
  );
}
