import { useEffect, useState } from 'react';
import { computeRemainingSeconds, type Phase } from '../types/api';

export interface ServerClockResult {
  remainingSec: number | null;
  isLowTime: boolean;
}

export function useServerClock(
  phase: Phase | undefined,
  deadlineAt: number | null | undefined,
  serverOffsetMs: number,
): ServerClockResult {
  const [tickNow, setTickNow] = useState<number>(() => Date.now());

  useEffect(() => {
    setTickNow(Date.now());
    if (phase !== 'ROUND_OPEN' || deadlineAt == null) {
      return;
    }
    const timerId = globalThis.setInterval(() => {
      setTickNow(Date.now());
    }, 250);
    return () => {
      globalThis.clearInterval(timerId);
    };
  }, [phase, deadlineAt, serverOffsetMs]);

  const remainingSec = computeRemainingSeconds(deadlineAt, serverOffsetMs, tickNow);
  const isLowTime = phase === 'ROUND_OPEN' && remainingSec !== null && remainingSec <= 5;

  return { remainingSec, isLowTime };
}
