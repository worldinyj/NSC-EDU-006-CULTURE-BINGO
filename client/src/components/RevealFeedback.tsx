import { isRevealVisible, type PublicGameState } from '../types/api';
import { PublicSourceNote } from './PublicSourceNote';

interface RevealFeedbackProps {
  state: PublicGameState;
}

export function RevealFeedback({ state }: RevealFeedbackProps) {
  if (!isRevealVisible(state)) return null;
  const reveal = state.round.reveal;
  const linesCount = state.me?.lines.length ?? 0;

  return (
    <div className="reveal-region" aria-live="polite">
      {linesCount > 0 && (
        <div className="banner bingo-banner">
          <strong>BINGO! {linesCount}줄 완성</strong>
        </div>
      )}
      <div className="explain">
        <h3>{state.me?.recognized ? '관련 행동을 찾았어요!' : '함께 확인해 볼 행동'}</h3>
        <p className="explain-body">{reveal.explanation}</p>
        <PublicSourceNote reveal={reveal} />
        <p className="muted sp">
          {reveal.accepted
            .map(tile => {
              const refs = tile.attributeRefs.length ? tile.attributeRefs : tile.principleRefs;
              return `${tile.label} (${refs.join(', ')})`;
            })
            .join(' · ')}
        </p>
        <p className="muted sp">사용자 제공 행동지침 기반 가상 교육용 요약</p>
      </div>
    </div>
  );
}
