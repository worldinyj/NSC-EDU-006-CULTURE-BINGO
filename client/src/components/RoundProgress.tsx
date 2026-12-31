import {
  getTimeStatusLabel,
  type Phase,
} from '../types/api';

interface RoundProgressProps {
  roundIndex: number;
  roundCount: number;
  phase: Phase;
  remainingSec: number | null;
  isLowTime: boolean;
}

export function RoundProgress({
  roundIndex,
  roundCount,
  phase,
  remainingSec,
  isLowTime,
}: RoundProgressProps) {
  const timeText = getTimeStatusLabel(phase, remainingSec);

  return (
    <div className="round-progress-block">
      <div className="row">
        <span className="round-c">
          ROUND {roundIndex} / {roundCount}
        </span>
        <span
          className={isLowTime ? 'timer timerLive low' : 'timer timerLive'}
          aria-live="off"
          data-low-time={isLowTime ? 'true' : 'false'}
        >
          {isLowTime ? `마감 임박 ${timeText}` : timeText}
        </span>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-label={`라운드 진행 ${roundIndex}/${roundCount}`}
        aria-valuemin={0}
        aria-valuemax={roundCount}
        aria-valuenow={roundIndex}
      >
        {Array.from({ length: roundCount }, (_, idx) => {
          const step = idx + 1;
          const stepClass =
            step < roundIndex ? 'done' : step === roundIndex ? 'current' : '';
          return <span key={step} className={stepClass} />;
        })}
      </div>
    </div>
  );
}
