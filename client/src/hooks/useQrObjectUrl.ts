import { useEffect, useState } from 'react';
import type { ClientTransport } from '../api/transport';

export interface QrObjectUrlState {
  qrUrl: string | null;
  qrError: boolean;
  qrLoading: boolean;
}

export function useQrObjectUrl(params: {
  enabled: boolean;
  sid: string | null;
  getToken: () => Promise<string | null>;
  transport: ClientTransport;
}): QrObjectUrlState {
  const { enabled, sid, getToken, transport } = params;
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<boolean>(false);
  const [qrLoading, setQrLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!enabled || !sid) {
      setQrUrl(null);
      setQrError(false);
      setQrLoading(false);
      return;
    }

    const controller = new AbortController();
    let activeObjectUrl: string | null = null;
    let cancelled = false;

    setQrLoading(true);
    setQrError(false);
    setQrUrl(null);

    (async () => {
      try {
        const token = await getToken();
        if (cancelled || !token) {
          if (!cancelled) {
            setQrError(true);
            setQrLoading(false);
          }
          return;
        }
        const blob = await transport.fetchQrBlob(sid, token, 'svg', controller.signal);
        if (cancelled) return;
        activeObjectUrl = URL.createObjectURL(blob);
        setQrUrl(activeObjectUrl);
        setQrError(false);
        setQrLoading(false);
      } catch {
        if (cancelled || controller.signal.aborted) return;
        setQrError(true);
        setQrLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
        activeObjectUrl = null;
      }
    };
  }, [enabled, sid, getToken, transport]);

  return { qrUrl, qrError, qrLoading };
}
