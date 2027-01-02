import { BingoMascot } from './BingoMascot';
import { LearningGuide } from './LearningGuide';
import { useState, type FormEvent } from 'react';
import { BingoBoard } from './BingoBoard';
import { PreviewEntryCard } from './PreviewEntryCard';
import { RevealFeedback } from './RevealFeedback';
import { RoundProgress } from './RoundProgress';
import { ScenarioCard } from './ScenarioCard';
import {
  getTimeStatusLabel,
  type PublicGameState,
  type PendingSubmission,
  type Role,
} from '../types/api';

interface PlayerScreenProps {
  state: PublicGameState | null;
  previewAvailable: boolean;
  previewMode: boolean;
  initialJoinCode: string;
  chosenTileId: string | null;
  pendingSubmission: PendingSubmission | null;
  priorReceiptUnknown?: boolean;
  busy: boolean;
  remainingSec: number | null;
  isLowTime: boolean;
  onJoinSession: (code: string) => Promise<void>;
  onStartPreview: () => Promise<void>;
  onResetPreview: () => void;
  onLeaveSession: () => Promise<void>;
  onSwitchRole: (role: Role) => void;
  onSelectTile: (tileId: string) => void;
  onSubmitSelection: () => Promise<void>;
  onSubmitPass: () => Promise<void>;
  onChoosePractice: (tileId: string) => Promise<void>;
}

export function PlayerScreen({
  state,
  previewAvailable,
  previewMode,
  initialJoinCode,
  chosenTileId,
  pendingSubmission,
  priorReceiptUnknown = false,
  busy,
  remainingSec,
  isLowTime,
  onJoinSession,
  onStartPreview,
  onResetPreview,
  onLeaveSession,
  onSwitchRole,
  onSelectTile,
  onSubmitSelection,
  onSubmitPass,
  onChoosePractice,
}: PlayerScreenProps) {
  const [joinCode, setJoinCode] = useState<string>(initialJoinCode);

  const handleJoinSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onJoinSession(joinCode);
  };

  if (!state) {
    if (previewMode) {
      return (
        <div className="phone">
          <section className="card">
            <div className="mascot-heading"><h2>모의 세션을 불러오는 중입니다.</h2><BingoMascot pose="thinking" compact /></div>
            <p className="muted sp">
              강사 화면에서 새 모의 세션을 열거나 세션을 시작해 주세요.
            </p>
            <button
              type="button"
              className="primary sp"
              data-rolego="host"
              onClick={() => onSwitchRole('host')}
            >
              강사 화면으로
            </button>
          </section>
        </div>
      );
    }

    return (
      <div className="phone">
        <section className="card">
          <p className="kicker">CLASS BINGO · 교육생 참여</p>
          <div className="mascot-heading"><h1 className="sp">
            함께 채우는
            <br />
            안전문화 9칸.
          </h1><BingoMascot pose="welcome" /></div>
          <p className="muted sp">
            별도 이름 입력 없이 자동 부여된 가명으로 참여하고, 상황과 가장 관련 있는 실천 행동을
            찾아보세요.
          </p>
          <form id="join" className="sp" onSubmit={handleJoinSubmit}>
            <label htmlFor="join-code-input" className="sp">
              참가코드 (6자리 숫자)
              <input
                id="join-code-input"
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={joinCode}
                onChange={e => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6자리 숫자"
                autoComplete="off"
              />
            </label>
            <button
              className="primary full-width"
              type="submit"
              disabled={busy || joinCode.length !== 6}
            >
              {busy ? '입장 확인 중...' : '참여하기'}
            </button>
          </form>
        </section>
        {previewAvailable && !previewMode && (
          <PreviewEntryCard busy={busy} onStartPreview={() => void onStartPreview()} />
        )}
      </div>
    );
  }

  const me = state.me;
  if (!me) {
    return (
      <div className="phone">
        <section className="card">
          <div className="mascot-heading"><h2>참여자 보드를 확인하는 중입니다.</h2><BingoMascot pose="encouraging" compact /></div>
          <p className="muted sp">교육생 권한으로 입장한 세션만 보드가 표시됩니다.</p>
          <button
            type="button"
            className="primary sp"
            onClick={() => (previewMode ? onResetPreview() : void onLeaveSession())}
          >
            {previewMode ? '새 모의 세션' : '다시 입장'}
          </button>
        </section>
      </div>
    );
  }

  if (state.phase === 'CANCELLED') {
    return (
      <div className="phone">
        <section className="card">
          <p className="kicker">SESSION ENDED</p>
          <div className="mascot-heading"><h2 className="sp">세션이 종료되었어요.</h2><BingoMascot pose="encouraging" /></div>
          <p className="muted sp">강사가 세션을 종료했습니다.</p>
          <button
            type="button"
            data-action={previewMode ? 'preview-reset' : 'leave'}
            className="primary sp"
            onClick={() => (previewMode ? onResetPreview() : void onLeaveSession())}
          >
            {previewMode ? '새 모의 세션' : '다시 입장'}
          </button>
        </section>
      </div>
    );
  }

  if (state.phase === 'LOBBY') {
    return (
      <div className="phone">
        <section className="card">
          <div className="player-meta-row">
            <span className="participant-name">{me.name}</span>
            <span aria-hidden="true">·</span>
            <span className="muted">{state.pack.title} · {state.pack.publicReport ? '공개 사건보고서 기반 팩' : '가상 팩'}</span>
          </div>
          <div className="mascot-heading"><h1 className="sp">시작을 기다리고 있어요.</h1><BingoMascot pose="thinking" /></div>
          <div className="banner">강사가 게임을 시작하면 첫 번째 상황이 열립니다.</div>
          <LearningGuide state={state} role="player" />
          {previewMode && (
            <button
              type="button"
              className="dark full-width sp"
              data-rolego="host"
              onClick={() => onSwitchRole('host')}
            >
              강사 화면에서 게임 시작하기
            </button>
          )}
          <div className="sp">
            <BingoBoard
              state={state}
              chosenTileId={chosenTileId}
              remainingSec={remainingSec}
              busy={busy}
              hasPendingSubmission={Boolean(pendingSubmission)}
              onSelectTile={onSelectTile}
            />
          </div>
        </section>
      </div>
    );
  }

  if (state.phase === 'FINISHED') {
    return (
      <div className="phone">
        <section className="card">
          <div className="player-meta-row">
            <span className="kicker">COMPLETE</span>
            <span aria-hidden="true">·</span>
            <span className="participant-name">{me.name}</span>
          </div>
          <div className="mascot-heading"><h1 className="sp">
            오늘의 실천을
            <br />
            하나 더 기억해요.
          </h1><BingoMascot pose="reflection" /></div>
          <div className="sp">
            <BingoBoard
              state={state}
              chosenTileId={chosenTileId}
              remainingSec={remainingSec}
              busy={busy}
              hasPendingSubmission={Boolean(pendingSubmission)}
              onSelectTile={onSelectTile}
            />
          </div>
          <h3 className="sp">다음 업무에서 기억할 행동 한 가지</h3>
          <div
            className="practice-list"
            role="group"
            aria-label="다음 업무 실천 행동 선택"
          >
            {me.board.map(tile => {
              const isChosen = me.practice === tile.id;
              return (
                <button
                  key={tile.id}
                  type="button"
                  data-practice={tile.id}
                  aria-pressed={isChosen}
                  className={isChosen ? 'practice-btn chosen' : 'practice-btn'}
                  disabled={busy || state.practiceCollection === 'closed'}
                  onClick={() => void onChoosePractice(tile.id)}
                >
                  <span>{tile.label}</span>
                  {isChosen && <span className="practice-check">선택됨 ✓</span>}
                </button>
              );
            })}
          </div>
          <p className="muted sp" role="status">
            {state.practiceCollection === 'closed' ? (me.practice ? '실천 선택이 마감됐어요. 나의 선택은 그대로 기억해요.' : '실천 선택이 마감됐어요. 마음속으로 기억해도 좋아요.') : (me.practice ? '선택이 저장됐어요. 마감 전까지 바꿀 수 있어요.' : '원하면 행동을 하나 선택해 주세요.')}
            <br />내 선택은 나에게만 보이고 개인 평가에 사용하지 않습니다.
          </p>
          <button
            type="button"
            className="primary full-width sp"
            data-action={previewMode ? 'preview-reset' : 'leave'}
            disabled={busy}
            onClick={() => (previewMode ? onResetPreview() : void onLeaveSession())}
          >
            {previewMode ? '새 모의 세션' : '마무리'}
          </button>
        </section>
      </div>
    );
  }

  const isRoundOpen = state.phase === 'ROUND_OPEN';
  const timeExpired = remainingSec !== null && remainingSec <= 0;
  const canSubmitOrPass =
    isRoundOpen && !me.receipt && !busy && !timeExpired;

  const selectedTile = chosenTileId
    ? me.board.find(tile => tile.id === chosenTileId) ?? null
    : null;
  const receiptTile = me.receipt?.tileId
    ? me.board.find(tile => tile.id === me.receipt?.tileId) ?? null
    : null;

  const dockTimeText = getTimeStatusLabel(state.phase, remainingSec);
  const dockSelectionText = me.receipt
    ? me.receipt.type === 'pass'
      ? '✓ 패스 접수 완료'
      : `✓ 접수됨 · ${receiptTile?.label ?? ''}`
    : pendingSubmission
      ? '재확인 필요 · 서버 상태 확인'
      : timeExpired
        ? '시간 종료 · 마감 확인 중'
        : selectedTile
          ? `✓ 선택됨 · ${selectedTile.label}`
          : '행동 1개를 선택하세요';

  const submitButtonLabel = pendingSubmission
    ? '접수 재확인'
    : me.receipt
      ? '접수 완료 ✓'
      : '선택 제출';

  const statusText =
    isRoundOpen
      ? me.receipt
        ? '응답 접수 완료 · 공개를 기다려요.'
        : pendingSubmission
          ? '접수 상태를 확인 중입니다. 필요하면 접수 재확인을 눌러 주세요.'
          : timeExpired
            ? '응답 시간이 종료되었습니다. 마감 상태를 확인 중입니다.'
            : isLowTime
              ? '마감 임박: 응답할 시간이 얼마 남지 않았어요.'
              : chosenTileId
                ? '선택한 행동을 제출하거나 다른 칸을 고를 수 있어요.'
                : '관련 실천 행동 한 가지를 선택하세요.'
      : state.phase === 'ROUND_CLOSED'
        ? (me.receipt ? '응답 접수 완료 · 마감됐어요. 해설 공개를 기다려요.' : '현재 라운드는 마감됐어요. 서버에 저장된 응답이 없습니다. 접수 완료가 아닙니다.')
        : '강사의 다음 상황을 기다립니다.';

  const actionButtons = (
    <div className="actions">
      <button
        type="button"
        data-action="pass"
        disabled={!canSubmitOrPass || Boolean(pendingSubmission)}
        onClick={() => void onSubmitPass()}
      >
        이번에는 패스
      </button>
      <button
        type="button"
        className="primary"
        data-action="submit"
        disabled={!canSubmitOrPass || (!chosenTileId && !pendingSubmission)}
        onClick={() => void onSubmitSelection()}
      >
        {submitButtonLabel}
      </button>
    </div>
  );

  return (
    <div
      className={isRoundOpen ? 'phone player-round-open' : 'phone'}
      data-phase={state.phase}
    >
      <section className={isRoundOpen ? 'card player-round-card' : 'card'}>
        <div className="player-meta-row">
          <span className="participant-name">{me.name}</span>
          <span aria-hidden="true">·</span>
          <span className="muted">
            {state.previewOnly ? '모의 미리보기' : state.pack.title}
          </span>
        </div>

        <div className="player-progress-wrap">
          <RoundProgress
            roundIndex={state.round?.index ?? 0}
            roundCount={state.settings.roundCount}
            phase={state.phase}
            remainingSec={remainingSec}
            isLowTime={isLowTime}
          />
        </div>

        {state.round && <div className="mascot-scenario"><ScenarioCard scenarioText={state.round.scenario} /><BingoMascot pose={state.phase==='ROUND_REVEALED'?'explain':'thinking'} compact /></div>}

        <BingoBoard
          state={state}
          chosenTileId={chosenTileId}
          remainingSec={remainingSec}
          busy={busy}
          hasPendingSubmission={Boolean(pendingSubmission)}
          onSelectTile={onSelectTile}
        />

        {isRoundOpen ? (
          <div
            className="player-action-dock"
            data-round-action-bar="sticky"
            role="region"
            aria-label="라운드 남은 시간 및 제출 조작"
          >
            <div className="dock-summary">
              <span
                className={
                  me.receipt
                    ? 'dock-selection received'
                    : pendingSubmission
                      ? 'dock-selection pending'
                      : selectedTile
                        ? 'dock-selection picked'
                        : 'dock-selection'
                }
                data-dock-selection
              >
                {dockSelectionText}
              </span>
              <span
                className={isLowTime ? 'dock-timer low' : 'dock-timer'}
                data-dock-timer
                aria-live="off"
                data-low-time={isLowTime ? 'true' : 'false'}
              >
                R{state.round?.index ?? 0}/{state.settings.roundCount} ·{' '}
                {isLowTime ? `마감 임박 ${dockTimeText}` : dockTimeText}
              </span>
            </div>
            {actionButtons}
          </div>
        ) : (
          <div data-round-action-bar="static">{actionButtons}</div>
        )}

        <div className="status" role="status" aria-live="polite">
          {statusText}{priorReceiptUnknown && ' 이전 라운드의 접수 여부는 이 화면에서 확인할 수 없습니다.'}
        </div>

        <RevealFeedback state={state} />
        {state.phase === 'ROUND_REVEALED' && <LearningGuide state={state} role="player" />}
      </section>
    </div>
  );
}
