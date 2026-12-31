import { BINGO_LINES, isRevealVisible, type PublicGameState } from '../types/api';

interface BingoBoardProps {
  state: PublicGameState;
  chosenTileId: string | null;
  remainingSec: number | null;
  busy: boolean;
  hasPendingSubmission: boolean;
  onSelectTile: (tileId: string) => void;
}

export function BingoBoard({
  state,
  chosenTileId,
  remainingSec,
  busy,
  hasPendingSubmission,
  onSelectTile,
}: BingoBoardProps) {
  const me = state.me;
  if (!me) return null;

  const markedSet = new Set(me.marked);
  const reveal = isRevealVisible(state) ? state.round.reveal : null;
  const relatedSet = new Set(reveal?.accepted.map(t => t.id) ?? []);
  const lineIndices = new Set(me.lines.flatMap(lineIdx => BINGO_LINES[lineIdx] ?? []));

  const canPick =
    state.phase === 'ROUND_OPEN' &&
    !me.receipt &&
    !hasPendingSubmission &&
    !busy &&
    (remainingSec === null || remainingSec > 0);

  return (
    <div className="board-section">
      <div className="board-head">
        <b>나의 실천 빙고</b>
        <span className="counter">
          {me.marked.length}/9칸 · {me.lines.length}줄
        </span>
      </div>
      <div className="board" role="group" aria-label="나의 실천 빙고 3×3 보드">
        {me.board.map((tile, index) => {
          const isMarked = markedSet.has(tile.id);
          const isPicked = chosenTileId === tile.id;
          const isRelated = relatedSet.has(tile.id);
          const isInLine = lineIndices.has(index);
          const isReceipt = Boolean(me.receipt && me.receipt.tileId === tile.id);

          const classes = ['tile'];
          if (isMarked) classes.push('marked');
          if (isRelated) classes.push('related');
          if (isInLine) classes.push('line');
          if (isPicked && !isMarked && !reveal) {
            classes.push(isReceipt ? 'receipt' : 'picked');
          }

          const stateLabel = isMarked
            ? '완료 ✓'
            : isRelated
              ? '관련 행동'
              : isPicked
                ? isReceipt
                  ? '접수됨 ✓'
                  : '선택됨 ✓'
                : '';

          const isDisabled = !canPick || isMarked;

          return (
            <button
              key={tile.id}
              type="button"
              className={classes.join(' ')}
              data-tile={tile.id}
              aria-pressed={isPicked || isMarked}
              aria-label={`0${index + 1}번 ${tile.label}${stateLabel ? `, ${stateLabel}` : ''}`}
              disabled={isDisabled}
              onClick={() => onSelectTile(tile.id)}
            >
              <span className="num" aria-hidden="true">
                0{index + 1}
              </span>
              <span className="tile-label">{tile.label}</span>
              <span className="state">{stateLabel}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
