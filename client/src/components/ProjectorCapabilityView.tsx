import { useEffect, useRef, useState } from 'react';
import type { ClientTransport } from '../api/transport';
import { createTransport } from '../api/transport';
import { dropProjectorCapability } from '../projectorCapability';
import type { PublicGameState } from '../types/api';
import { useServerClock } from '../hooks/useServerClock';
import { BingoMascot } from './BingoMascot';
import { ProjectorScreen } from './ProjectorScreen';

interface Props {
  token: string;
  preview?: boolean;
  transport?: ClientTransport;
  pollIntervalMs?: number;
}

// Standalone projector display driven only by the read-only projector token.
export function ProjectorCapabilityView({ token, preview = false, transport: injected, pollIntervalMs = 1500 }: Props) {
  const transportRef = useRef<ClientTransport>(injected ?? createTransport());
  const [state, setState] = useState<PublicGameState | null>(null);
  const [offset, setOffset] = useState(0);
  const [ended, setEnded] = useState(false);
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const lobby = state?.phase === 'LOBBY';

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const next = preview
          ? await transportRef.current.previewApi<PublicGameState>('/projector/state', { token })
          : await transportRef.current.api<PublicGameState>('/projector/state', { token });
        if (stop) return;
        setState(next); setOffset(next.serverNow - Date.now());
      } catch (e) {
        if (stop) return;
        const status = (e as { status?: number } | null)?.status;
        if (status === 401 || status === 403 || status === 404) { dropProjectorCapability(); setEnded(true); return; }
      }
      if (!stop && pollIntervalMs > 0) timer = setTimeout(() => void tick(), pollIntervalMs);
    };
    void tick();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [token, preview, pollIntervalMs]);

  useEffect(() => {
    if (!lobby || preview || !transportRef.current.fetchProjectorQrBlob) { setQrUrl(null); return; }
    const ctrl = new AbortController();
    let url: string | null = null;
    transportRef.current.fetchProjectorQrBlob(token, ctrl.signal)
      .then(blob => { url = URL.createObjectURL(blob); setQrUrl(url); setQrError(false); })
      .catch(() => { if (!ctrl.signal.aborted) setQrError(true); });
    return () => { ctrl.abort(); if (url) URL.revokeObjectURL(url); };
  }, [lobby, token, preview]);

  const { remainingSec, isLowTime } = useServerClock(state?.phase, state?.round?.deadlineAt, offset);

  if (ended) {
    return (
      <main className="shell">
        <section className="card" role="status">
          <div className="mascot-heading"><h1>프로젝터 링크가 끝났어요</h1><BingoMascot pose="encouraging" /></div>
          <p className="muted">강사가 링크를 끊었거나 시간이 지났어요. 강사 화면에서 새 프로젝터 링크를 받아 주세요.</p>
        </section>
      </main>
    );
  }
  return (
    <main className="shell" data-projector-capability="true">
      <ProjectorScreen
        state={state}
        previewAvailable={false}
        previewMode={false}
        busy={false}
        remainingSec={remainingSec}
        isLowTime={isLowTime}
        qrUrl={qrUrl}
        qrError={qrError}
        qrLoading={lobby && !preview && !qrUrl && !qrError}
        onStartPreview={async () => {}}
        onSwitchRole={() => {}}
        standalone
      />
    </main>
  );
}
