import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createAuthController,
  mapUiRoleToAuthRole,
  type LoadEmulatorAuthModule,
} from '../api/auth';
import { ApiError, createTransport, type ClientTransport } from '../api/transport';
import type {
  AuthMode,
  CreateSessionInput,
  HostCommandAction,
  LocalAuthResponse,
  PackSummary,
  PendingSubmission,
  PracticeResponse,
  PreviewCommandResponse,
  PreviewCreateSessionResponse,
  PreviewStartResponse,
  PublicGameState,
  Role,
  SessionSummary,
  SimulateBotsResponse,
  SubmitResponse,
} from '../types/api';

export interface UseCultureBingoOptions {
  initialRole?: Role;
  initialJoinCode?: string;
  pollIntervalMs?: number;
  transport?: ClientTransport;
  storage?: Storage;
  loadEmulatorAuthModule?: LoadEmulatorAuthModule;
}

export interface CultureBingoController {
  role: Role;
  authMode: AuthMode;
  authSignedIn: boolean;
  previewAvailable: boolean;
  contentWorkbenchAvailable: boolean;
  contentRevisionAvailable: boolean;
  contentReviewQueueAvailable: boolean;
  previewMode: boolean;
  state: PublicGameState | null;
  packList: PackSummary[];
  sessionList: SessionSummary[];
  previewPacks: PackSummary[];
  chosenTileId: string | null;
  pendingSubmission: PendingSubmission | null;
  priorReceiptUnknown: boolean;
  getPreviewToken: () => Promise<string | null>;
  confirmCancel: boolean;
  busy: boolean;
  errorMessage: string;
  serverOffsetMs: number;
  initialJoinCode: string;
  transport: ClientTransport;
  getHostBearerToken: () => Promise<string | null>;
  switchRole: (nextRole: Role) => void;
  startPreview: () => Promise<void>;
  resetPreview: () => void;
  exitPreview: () => Promise<void>;
  createPreviewSession: (input: CreateSessionInput) => Promise<void>;
  simulatePreviewBots: () => Promise<void>;
  hostLoginLocal: (key: string) => Promise<void>;
  hostLoginEmulator: (email: string, password: string) => Promise<void>;
  hostLogout: () => Promise<void>;
  createSession: (input: CreateSessionInput) => Promise<void>;
  resumeSession: (sid: string) => Promise<void>;
  leaveSession: () => Promise<void>;
  joinSession: (code: string) => Promise<void>;
  selectTile: (tileId: string) => void;
  submitSelection: () => Promise<void>;
  submitPass: () => Promise<void>;
  sendHostCommand: (action: HostCommandAction) => Promise<void>;
  choosePractice: (tileId: string) => Promise<void>;
  refreshNow: () => Promise<void>;
}

function generateIdempotencyKey(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function detectInitialRole(): Role {
  const path = globalThis.location?.pathname ?? '/';
  if (path === '/host') return 'host';
  if (path === '/projector') return 'projector';
  return 'player';
}

function detectInitialJoinCode(): string {
  try {
    const href = globalThis.location?.href ?? 'http://localhost/';
    const raw = new URL(href).searchParams.get('code') ?? '';
    return raw.replace(/\D/g, '').slice(0, 6);
  } catch {
    return '';
  }
}

export function useCultureBingo(options: UseCultureBingoOptions = {}): CultureBingoController {
  const transport = useMemo(
    () => options.transport ?? createTransport(),
    [options.transport],
  );
  const authRef = useRef(
    createAuthController({
      storage: options.storage,
      loadEmulatorAuthModule: options.loadEmulatorAuthModule,
    }),
  );

  const pollIntervalMs = options.pollIntervalMs ?? 1500;
  const initialJoinCode = useMemo(
    () => options.initialJoinCode ?? detectInitialJoinCode(),
    [options.initialJoinCode],
  );

  const [role, setRole] = useState<Role>(() => options.initialRole ?? detectInitialRole());
  const [authMode, setAuthMode] = useState<AuthMode>('pending');
  const [authTick, setAuthTick] = useState<number>(0);
  const [previewAvailable, setPreviewAvailable] = useState<boolean>(false);
  const [contentWorkbenchAvailable,setContentWorkbenchAvailable] = useState<boolean>(false);
  const [contentRevisionAvailable,setContentRevisionAvailable] = useState<boolean>(false);
  const [contentReviewQueueAvailable,setContentReviewQueueAvailable] = useState<boolean>(false);
  const [previewMode, setPreviewMode] = useState<boolean>(false);
  const [previewPacks, setPreviewPacks] = useState<PackSummary[]>([]);
  const [state, setState] = useState<PublicGameState | null>(null);
  const [packList, setPackList] = useState<PackSummary[]>([]);
  const [sessionList, setSessionList] = useState<SessionSummary[]>([]);
  const [chosenTileId, setChosenTileId] = useState<string | null>(null);
  const [pendingSubmission, setPendingSubmission] = useState<PendingSubmission | null>(null);
  const [priorReceiptUnknown, setPriorReceiptUnknown] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [serverOffsetMs, setServerOffsetMs] = useState<number>(0);

  // Refs for race-free server-authoritative polling and cancellation
  const roleRef = useRef<Role>(role);
  const previewModeRef = useRef<boolean>(false);
  const previewTokenRef = useRef<string | null>(null);
  const previewSidRef = useRef<string | null>(null);
  const stateRef = useRef<PublicGameState | null>(null);
  const chosenRef = useRef<string | null>(null);
  const pendingRef = useRef<PendingSubmission | null>(null);
  const pendingScopeRef = useRef<{sid:string;rid:string;epoch:number} | null>(null);
  const confirmCancelRef = useRef<boolean>(false);
  const busyRef = useRef<boolean>(false);
  const pollingRef = useRef<boolean>(false);
  const viewEpochRef = useRef<number>(0);
  const pollAbortRef = useRef<AbortController | null>(null);
  const packsAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef<boolean>(true);

  roleRef.current = role;
  stateRef.current = state;
  chosenRef.current = chosenTileId;
  pendingRef.current = pendingSubmission;
  confirmCancelRef.current = confirmCancel;

  const cancelInFlightReads = useCallback(() => {
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    packsAbortRef.current?.abort();
    packsAbortRef.current = null;
  }, []);

  const applyIncomingState = useCallback((next: PublicGameState) => {
    const prevRoundId = stateRef.current?.round?.rid;
    const prevSid = stateRef.current?.sid;
    const nextRoundId = next.round?.rid;
    stateRef.current = next;
    setState(next);
    setServerOffsetMs(next.serverNow - Date.now());

    if (prevSid !== next.sid || prevRoundId !== nextRoundId) {
      const pendingScope = pendingScopeRef.current;
      setPriorReceiptUnknown(Boolean(roleRef.current === 'player' && prevSid === next.sid &&
        prevRoundId && nextRoundId && pendingRef.current && pendingScope?.sid === prevSid &&
        pendingScope.rid === prevRoundId && pendingScope.epoch === viewEpochRef.current));
      chosenRef.current = null;
      pendingRef.current = null;
      pendingScopeRef.current = null;
      confirmCancelRef.current = false;
      setChosenTileId(null);
      setPendingSubmission(null);
      setConfirmCancel(false);
    }

    if (next.phase !== 'ROUND_OPEN' && pendingRef.current) {
      pendingRef.current = null; pendingScopeRef.current = null; setPendingSubmission(null);
      if (!next.me?.receipt) { chosenRef.current = null; setChosenTileId(null); }
    }
    if (next.me?.receipt) {
      chosenRef.current = next.me.receipt.tileId;
      pendingRef.current = null;
      pendingScopeRef.current = null;
      setChosenTileId(next.me.receipt.tileId);
      setPendingSubmission(null);
    }
  }, []);

  const getPreviewToken = useCallback(async () => previewTokenRef.current, []);

  const bumpAuthTick = useCallback(() => {
    setAuthTick(v => v + 1);
  }, []);

  const getHostBearerToken = useCallback(async () => {
    return authRef.current.getBearerToken('host');
  }, []);

  const loadHostCatalog = useCallback(async () => {
    const epoch = viewEpochRef.current;
    packsAbortRef.current?.abort();
    const controller = new AbortController();
    packsAbortRef.current = controller;

    try {
      const token = await authRef.current.getBearerToken('host');
      if (!token || epoch !== viewEpochRef.current || !mountedRef.current) return;
      const [packs, sessions] = await Promise.all([
        transport.api<PackSummary[]>('/packs', { token, signal: controller.signal }),
        transport.api<SessionSummary[]>('/sessions', { token, signal: controller.signal }),
      ]);
      if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
        return;
      }
      setPackList(packs);
      setSessionList(sessions);
      setErrorMessage('');
    } catch (err) {
      if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
        return;
      }
      const apiErr = err instanceof ApiError ? err : null;
      if (
        authRef.current.mode === 'firebase_emulator' &&
        apiErr?.code &&
        ['FORBIDDEN', 'UNAUTHENTICATED'].includes(apiErr.code)
      ) {
        await authRef.current.clearAuth('host');
        if (!mountedRef.current) return;
        bumpAuthTick();
        stateRef.current = null;
        setState(null);
      setPriorReceiptUnknown(false);
      }
      setErrorMessage(err instanceof Error ? err.message : '목록을 불러올 수 없습니다.');
    }
  }, [transport, bumpAuthTick]);

  const refreshNow = useCallback(async () => {
    if (pollingRef.current || busyRef.current || !mountedRef.current) return;

    const epoch = viewEpochRef.current;
    const currentRole = roleRef.current;

    if (previewModeRef.current) {
      const pSid = previewSidRef.current;
      const pToken = previewTokenRef.current;
      if (!pSid || !pToken) return;

      pollAbortRef.current?.abort();
      const controller = new AbortController();
      pollAbortRef.current = controller;
      pollingRef.current = true;
      try {
        const viewParam = currentRole === 'player' ? 'player' : 'host';
        const next = await transport.previewApi<PublicGameState>(
          `/sessions/${pSid}/state?view=${viewParam}`,
          { token: pToken, signal: controller.signal },
        );
        if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
          return;
        }
        applyIncomingState(next);
        setErrorMessage('');
      } catch (err) {
        if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
          return;
        }
        const apiErr = err instanceof ApiError ? err : null;
        if (apiErr?.code && ['UNAUTHENTICATED', 'SESSION_NOT_FOUND', 'FORBIDDEN'].includes(apiErr.code)) {
          previewModeRef.current = false;
          previewTokenRef.current = null;
          previewSidRef.current = null;
          setPreviewMode(false);
          pendingRef.current=null; pendingScopeRef.current=null; setPendingSubmission(null);
          stateRef.current = null;
          setState(null);
      setPriorReceiptUnknown(false);
        }
        setErrorMessage(apiErr?.code ? apiErr.message : '미리보기 연결을 확인 중입니다.');
      } finally {
        pollingRef.current = false;
      }
      return;
    }

    const authRole = mapUiRoleToAuthRole(currentRole);
    const storedSid = authRef.current.getStoredSid(authRole);
    if (!storedSid || !authRef.current.isSignedIn(authRole)) return;

    pollAbortRef.current?.abort();
    const controller = new AbortController();
    pollAbortRef.current = controller;
    pollingRef.current = true;

    try {
      const token = await authRef.current.getBearerToken(authRole);
      if (!token || epoch !== viewEpochRef.current || !mountedRef.current) return;
      const next = await transport.api<PublicGameState>(`/sessions/${storedSid}/state`, {
        token,
        signal: controller.signal,
      });
      if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
        return;
      }
      applyIncomingState(next);
      setErrorMessage('');
    } catch (err) {
      if (epoch !== viewEpochRef.current || !mountedRef.current || controller.signal.aborted) {
        return;
      }
      const apiErr = err instanceof ApiError ? err : null;
      if (
        apiErr?.code &&
        ['UNAUTHENTICATED', 'SESSION_NOT_FOUND', 'NOT_MEMBER', 'FORBIDDEN'].includes(apiErr.code)
      ) {
        if (apiErr.code === 'UNAUTHENTICATED') {
          await authRef.current.clearAuth(authRole);
          bumpAuthTick();
        }
        authRef.current.clearStoredSid(authRole);
        pendingRef.current=null; pendingScopeRef.current=null; setPendingSubmission(null);
        if (!mountedRef.current) return;
        stateRef.current = null;
        setState(null);
      setPriorReceiptUnknown(false);
      }
      setErrorMessage(
        apiErr?.code
          ? apiErr.message
          : '연결을 확인 중입니다. 접수 여부는 서버 상태로 확인합니다.',
      );
    } finally {
      pollingRef.current = false;
    }
  }, [transport, applyIncomingState, bumpAuthTick]);

  const switchRole = useCallback(
    (nextRole: Role) => {
      viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
      cancelInFlightReads();
      roleRef.current = nextRole;
      setRole(nextRole);
      chosenRef.current = null;
      pendingRef.current = null;
      pendingScopeRef.current = null;
      confirmCancelRef.current = false;
      setChosenTileId(null);
      setPendingSubmission(null);
      setConfirmCancel(false);
      setErrorMessage('');
      stateRef.current = null;
      setState(null);
      setPriorReceiptUnknown(false);

      if (previewModeRef.current) {
        if (previewSidRef.current && previewTokenRef.current) {
          void refreshNow();
        }
        return;
      }

      const authRole = mapUiRoleToAuthRole(nextRole);
      if (authRef.current.getStoredSid(authRole) && authRef.current.isSignedIn(authRole)) {
        void refreshNow();
      } else if (nextRole === 'host' && authRef.current.isSignedIn('host')) {
        void loadHostCatalog();
      }
    },
    [cancelInFlightReads, refreshNow, loadHostCatalog],
  );

  // Initial runtime probe & auth initialization
  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();

    (async () => {
      try {
        const rt = await transport.getRuntime(controller.signal);
        if (controller.signal.aborted || !mountedRef.current) return;
        const origin = globalThis.location?.origin ?? 'http://127.0.0.1:3000';
        const resolvedMode = await authRef.current.initialize(rt, origin);
        if (controller.signal.aborted || !mountedRef.current) return;
        setAuthMode(resolvedMode);
        setPreviewAvailable(Boolean(rt.previewDemoAvailable));
        setContentWorkbenchAvailable(resolvedMode==='local' && rt.contentWorkbenchAvailable===true);
        setContentRevisionAvailable(resolvedMode==='local' && rt.contentWorkbenchAvailable===true && rt.contentRevisionAvailable===true);
        setContentReviewQueueAvailable(resolvedMode==='local' && rt.contentWorkbenchAvailable===true && rt.contentReviewQueueAvailable===true);
        bumpAuthTick();
        // Hydrate active role once runtime auth is ready
        const authRole = mapUiRoleToAuthRole(roleRef.current);
        if (authRef.current.getStoredSid(authRole) && authRef.current.isSignedIn(authRole)) {
          void refreshNow();
        } else if (roleRef.current === 'host' && authRef.current.isSignedIn('host')) {
          void loadHostCatalog();
        }
      } catch {
        if (controller.signal.aborted || !mountedRef.current) return;
        setAuthMode('error');
        setErrorMessage('개발 서버 인증 설정을 확인한 후 화면을 새로고침해 주세요.');
      }
    })();

    return () => {
      mountedRef.current = false;
      controller.abort();
      cancelInFlightReads();
      void authRef.current.dispose();
    };
  }, [transport, cancelInFlightReads, bumpAuthTick, refreshNow, loadHostCatalog]);

  // Periodic polling loop
  useEffect(() => {
    if (pollIntervalMs <= 0) return;
    const timerId = globalThis.setInterval(() => {
      void refreshNow();
    }, pollIntervalMs);
    return () => {
      globalThis.clearInterval(timerId);
    };
  }, [pollIntervalMs, refreshNow]);

  const runMutation = useCallback(
    async (
      task: () => Promise<{ skipRefresh?: boolean } | void>,
      onError?: (err: unknown) => Promise<void> | void,
      guardViewEpoch = false,
    ) => {
      if (busyRef.current) return;
      const mutationEpoch = viewEpochRef.current;
      busyRef.current = true;
      setBusy(true);
      // Abort any in-flight poll so stale pre-mutation state cannot overwrite mutation outcome
      pollAbortRef.current?.abort();
      pollAbortRef.current = null;
      let skipRefresh = false;
      try {
        const result = await task();
        if (result && result.skipRefresh) {
          skipRefresh = true;
        }
        if (mountedRef.current && (!guardViewEpoch || mutationEpoch === viewEpochRef.current)) {
          setErrorMessage('');
        }
      } catch (err) {
        if (onError && (!guardViewEpoch || mutationEpoch === viewEpochRef.current)) {
          await onError(err);
        }
        if (mountedRef.current && (!guardViewEpoch || mutationEpoch === viewEpochRef.current)) {
          setErrorMessage(err instanceof Error ? err.message : '요청을 처리하지 못했습니다.');
        }
      } finally {
        busyRef.current = false;
        if (mountedRef.current) {
          setBusy(false);
          if (!skipRefresh) {
            void refreshNow();
          }
        }
      }
    },
    [refreshNow],
  );

  const startPreview = useCallback(async () => {
    await runMutation(async () => {
      viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
      const res = await transport.previewApi<PreviewStartResponse>('/start', {
        method: 'POST',
        data: {},
      });
      if (!mountedRef.current) return { skipRefresh: true };
      previewModeRef.current = true;
      previewTokenRef.current = res.token;
      previewSidRef.current = res.hostState.sid;
      roleRef.current = 'host';
      setPreviewMode(true);
      setPreviewPacks(res.packs ?? []);
      setRole('host');
      applyIncomingState(res.hostState);
      return { skipRefresh: true };
    });
  }, [runMutation, transport, applyIncomingState]);

  const resetPreview = useCallback(() => {
    if (busyRef.current) return;
    viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
    cancelInFlightReads();
    previewSidRef.current = null;
    stateRef.current = null;
    chosenRef.current = null;
    pendingRef.current = null;
      pendingScopeRef.current = null;
    confirmCancelRef.current = false;
    roleRef.current = 'host';
    setState(null);
      setPriorReceiptUnknown(false);
    setChosenTileId(null);
    setPendingSubmission(null);
    setConfirmCancel(false);
    setRole('host');
    setErrorMessage('');
  }, [cancelInFlightReads]);

  const exitPreview = useCallback(async () => {
    await runMutation(async () => {
      viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
      const token = previewTokenRef.current;
      try {
        if (token) {
          await transport.previewApi('/logout', { method: 'POST', data: {}, token });
        }
      } catch {
        // Ignore cleanup errors when exiting preview
      }
      if (!mountedRef.current) return { skipRefresh: true };
      previewModeRef.current = false;
      previewTokenRef.current = null;
      previewSidRef.current = null;
      stateRef.current = null;
      chosenRef.current = null;
      pendingRef.current = null;
      pendingScopeRef.current = null;
      confirmCancelRef.current = false;
      setPreviewMode(false);
      setState(null);
      setPriorReceiptUnknown(false);
      setChosenTileId(null);
      setPendingSubmission(null);
      setConfirmCancel(false);
      return { skipRefresh: true };
    });
  }, [runMutation, transport]);

  const createPreviewSession = useCallback(
    async (input: CreateSessionInput) => {
      await runMutation(async () => {
        const token = previewTokenRef.current;
        if (!token) throw new ApiError('미리보기 세션이 만료되었습니다.', 'UNAUTHENTICATED', 401);
        const res = await transport.previewApi<PreviewCreateSessionResponse>('/sessions', {
          method: 'POST',
          data: input,
          token,
        });
        if (!mountedRef.current) return { skipRefresh: true };
        previewSidRef.current = res.hostState.sid;
        applyIncomingState(res.hostState);
        return { skipRefresh: true };
      });
    },
    [runMutation, transport, applyIncomingState],
  );

  const simulatePreviewBots = useCallback(async () => {
    await runMutation(async () => {
      const pSid = previewSidRef.current;
      const pToken = previewTokenRef.current;
      const rid = stateRef.current?.round?.rid;
      if (!previewModeRef.current || !pSid || !pToken || !rid) return;
      await transport.previewApi<SimulateBotsResponse>(
        `/sessions/${pSid}/rounds/${rid}/simulate-bots`,
        { method: 'POST', data: {}, token: pToken },
      );
    });
  }, [runMutation, transport]);

  // A fast tap (e.g. a QR-opened join form with the code already filled) can arrive before the
  // runtime check has said which sign-in mode the server uses. Wait for it briefly instead of failing.
  const waitForAuthMode = useCallback(async (maxMs = 10000) => {
    const until = Date.now() + maxMs;
    while (authRef.current.mode === 'pending' && Date.now() < until) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }, []);

  const hostLoginLocal = useCallback(
    async (key: string) => {
      await runMutation(
        async () => {
          await waitForAuthMode();
          if (authRef.current.mode !== 'local') {
            throw new Error('인증 설정을 확인한 후 다시 시도해 주세요.');
          }
          const res = await transport.api<LocalAuthResponse>('/auth/host', {
            method: 'POST',
            data: { key },
          });
          authRef.current.setLocalToken('host', res.token);
          bumpAuthTick();
          await loadHostCatalog();
          return { skipRefresh: true };
        },
        async err => {
          if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') {
            await authRef.current.clearAuth('host');
            bumpAuthTick();
          }
        },
      );
    },
    [runMutation, transport, bumpAuthTick, loadHostCatalog, waitForAuthMode],
  );

  const hostLoginEmulator = useCallback(
    async (email: string, password: string) => {
      await runMutation(async () => {
        if (authRef.current.mode !== 'firebase_emulator') {
          throw new Error('Firebase 에뮬레이터 모드가 아닙니다.');
        }
        try {
          const idToken = await authRef.current.hostSignInEmulator(email, password);
          await transport.api<PackSummary[]>('/packs', { token: idToken });
        } catch {
          await authRef.current.clearAuth('host');
          bumpAuthTick();
          throw new Error('승인된 로컬 테스트 강사 계정을 확인해 주세요.');
        }
        bumpAuthTick();
        await loadHostCatalog();
        return { skipRefresh: true };
      });
    },
    [runMutation, transport, bumpAuthTick, loadHostCatalog],
  );

  const hostLogout = useCallback(async () => {
    await runMutation(async () => {
      viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
      if (authRef.current.mode === 'local') {
        const token = await authRef.current.getBearerToken('host');
        if (token) {
          try {
            await transport.api('/auth/logout', { method: 'POST', data: {}, token });
          } catch {
            // Ignore already-expired logout errors
          }
        }
      }
      await authRef.current.clearAuth('host');
      authRef.current.clearStoredSid('host');
      bumpAuthTick();
      stateRef.current = null;
      setState(null);
      setPriorReceiptUnknown(false);
      setPackList([]);
      setSessionList([]);
      return { skipRefresh: true };
    });
  }, [runMutation, transport, bumpAuthTick]);

  const createSession = useCallback(
    async (input: CreateSessionInput) => {
      await runMutation(async () => {
        const token = await authRef.current.getBearerToken('host');
        const created = await transport.api<PublicGameState>('/sessions', {
          method: 'POST',
          data: input,
          token,
        });
        authRef.current.setStoredSid('host', created.sid);
        applyIncomingState(created);
        return { skipRefresh: true };
      });
    },
    [runMutation, transport, applyIncomingState],
  );

  const resumeSession = useCallback(
    async (targetSid: string) => {
      viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
      cancelInFlightReads();
      authRef.current.setStoredSid('host', targetSid);
      stateRef.current = null;
      setState(null);
      setPriorReceiptUnknown(false);
      setErrorMessage('');
      await refreshNow();
    },
    [cancelInFlightReads, refreshNow],
  );

  const leaveSession = useCallback(async () => {
    viewEpochRef.current += 1;
      setPriorReceiptUnknown(false);
    cancelInFlightReads();
    const authRole = mapUiRoleToAuthRole(roleRef.current);
    authRef.current.clearStoredSid(authRole);
    stateRef.current = null;
    chosenRef.current = null;
    pendingRef.current = null;
      pendingScopeRef.current = null;
    confirmCancelRef.current = false;
    setState(null);
      setPriorReceiptUnknown(false);
    setChosenTileId(null);
    setPendingSubmission(null);
    setConfirmCancel(false);
    setErrorMessage('');
    if (roleRef.current === 'host') {
      await loadHostCatalog();
    }
  }, [cancelInFlightReads, loadHostCatalog]);

  const joinSession = useCallback(
    async (code: string) => {
      await runMutation(
        async () => {
          await waitForAuthMode();
          if (authRef.current.mode !== 'local' && authRef.current.mode !== 'firebase_emulator') {
            throw new Error('인증 설정을 확인한 후 다시 시도해 주세요.');
          }
          if (!authRef.current.isSignedIn('guest')) {
            if (authRef.current.mode === 'firebase_emulator') {
              await authRef.current.guestSignInEmulator();
            } else {
              const guestAuth = await transport.api<LocalAuthResponse>('/auth/guest', {
                method: 'POST',
                data: {},
              });
              authRef.current.setLocalToken('guest', guestAuth.token);
            }
            bumpAuthTick();
          }
          const token = await authRef.current.getBearerToken('guest');
          const joined = await transport.api<PublicGameState>('/sessions/join', {
            method: 'POST',
            data: { code: code.trim() },
            token,
          });
          authRef.current.setStoredSid('guest', joined.sid);
          applyIncomingState(joined);
          return { skipRefresh: true };
        },
        async err => {
          if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') {
            await authRef.current.clearAuth('guest');
            bumpAuthTick();
          }
        },
      );
    },
    [runMutation, transport, bumpAuthTick, applyIncomingState, waitForAuthMode],
  );

  const selectTile = useCallback((tileId: string) => {
    const current = stateRef.current;
    if (!current || current.phase !== 'ROUND_OPEN') return;
    if (current.me?.receipt || pendingRef.current || busyRef.current) return;
    if (current.me?.marked.includes(tileId)) return;
    chosenRef.current = tileId;
    setChosenTileId(tileId);
  }, []);

  const submitAnswer = useCallback(
    async (mode: 'select' | 'pass') => {
      const current = stateRef.current;
      const rid = current?.round?.rid;
      if (busyRef.current || !current || !rid || current.phase !== 'ROUND_OPEN' || current.me?.receipt) return;
      const scope = {sid:current.sid,rid,epoch:viewEpochRef.current};
      const prior = pendingScopeRef.current;
      if (pendingRef.current && (!prior || prior.sid!==scope.sid || prior.rid!==rid || prior.epoch!==scope.epoch)) {
        pendingRef.current=null; pendingScopeRef.current=null; chosenRef.current=null; setPendingSubmission(null); setChosenTileId(null); return;
      }
      if (mode === 'select' && !chosenRef.current && !pendingRef.current) return;

      const payload: PendingSubmission =
        pendingRef.current ?? {
          type: mode,
          tileId: mode === 'pass' ? null : chosenRef.current,
          idempotencyKey: generateIdempotencyKey(),
        };
      pendingRef.current = payload;
      pendingScopeRef.current = scope;
      setPendingSubmission(payload);

      await runMutation(
        async () => {
          if (previewModeRef.current) {
            const pSid = previewSidRef.current;
            const pToken = previewTokenRef.current;
            if (pSid!==scope.sid || !pToken || viewEpochRef.current!==scope.epoch) return;
            await transport.previewApi<SubmitResponse>(
              `/sessions/${pSid}/rounds/${rid}/submit`,
              { method: 'POST', data: payload, token: pToken },
            );
          } else {
            const guestSid = authRef.current.getStoredSid('guest');
            const token = await authRef.current.getBearerToken('guest');
            if (guestSid!==scope.sid || !token || viewEpochRef.current!==scope.epoch) return;
            await transport.api<SubmitResponse>(
              `/sessions/${guestSid}/rounds/${rid}/submit`,
              { method: 'POST', data: payload, token },
            );
          }
          // Even delivered ACK requires an authoritative state refresh before clearing the attempt.
        },
        err => {
          const apiErr = err instanceof ApiError ? err : null;
          // Preserve pendingSubmission (with same idempotencyKey) on network or 500 error so retry is safe!
          if (pendingScopeRef.current===scope && apiErr?.code && apiErr.code !== 'INTERNAL') {
            pendingRef.current = null;
            pendingScopeRef.current = null;
            if (mountedRef.current) {
              setPendingSubmission(null);
            }
          }
        },
        true, // Only submissions must discard completion from a different view epoch.
      );
    },
    [runMutation, transport],
  );

  const submitSelection = useCallback(() => submitAnswer('select'), [submitAnswer]);
  const submitPass = useCallback(() => submitAnswer('pass'), [submitAnswer]);

  const sendHostCommand = useCallback(
    async (action: HostCommandAction) => {
      const current = stateRef.current;
      if (!current) return;

      if (action === 'cancel' && !confirmCancelRef.current) {
        confirmCancelRef.current = true;
        setConfirmCancel(true);
        return;
      }

      confirmCancelRef.current = false;
      setConfirmCancel(false);

      await runMutation(async () => {
        const body = {
          action,
          expectedRevision: current.revision,
          roundId: current.round?.rid,
          seconds: 5,
        };
        if (previewModeRef.current) {
          const pSid = previewSidRef.current;
          const pToken = previewTokenRef.current;
          if (!pSid || !pToken) return;
          const res = await transport.previewApi<PreviewCommandResponse>(
            `/sessions/${pSid}/command`,
            { method: 'POST', data: body, token: pToken },
          );
          if (mountedRef.current) {
            applyIncomingState(roleRef.current === 'player' ? res.playerState : res.hostState);
          }
          return { skipRefresh: true };
        }

        const hostSid = authRef.current.getStoredSid('host');
        const token = await authRef.current.getBearerToken('host');
        if (!hostSid || !token) return;
        const next = await transport.api<PublicGameState>(`/sessions/${hostSid}/command`, {
          method: 'POST',
          data: body,
          token,
        });
        if (mountedRef.current) {
          applyIncomingState(next);
        }
        return { skipRefresh: true };
      });
    },
    [runMutation, transport, applyIncomingState],
  );

  const choosePractice = useCallback(
    async (tileId: string) => {
      await runMutation(async () => {
        if (previewModeRef.current) {
          const pSid = previewSidRef.current;
          const pToken = previewTokenRef.current;
          if (!pSid || !pToken) return;
          await transport.previewApi<PracticeResponse>(`/sessions/${pSid}/practice`, {
            method: 'PUT',
            data: { tileId },
            token: pToken,
          });
        } else {
          const guestSid = authRef.current.getStoredSid('guest');
          const token = await authRef.current.getBearerToken('guest');
          if (!guestSid || !token) return;
          await transport.api<PracticeResponse>(`/sessions/${guestSid}/practice`, {
            method: 'PUT',
            data: { tileId },
            token,
          });
        }
      });
    },
    [runMutation, transport],
  );

  const authSignedIn = useMemo(() => {
    void authTick;
    return authRef.current.isSignedIn(mapUiRoleToAuthRole(role));
  }, [role, authMode, authTick]);

  return {
    role,
    authMode,
    authSignedIn,
    previewAvailable,
    contentWorkbenchAvailable,
    contentRevisionAvailable,
    contentReviewQueueAvailable,
    previewMode,
    state,
    packList,
    sessionList,
    previewPacks,
    chosenTileId,
    pendingSubmission,
    priorReceiptUnknown,
    getPreviewToken,
    confirmCancel,
    busy,
    errorMessage,
    serverOffsetMs,
    initialJoinCode,
    transport,
    getHostBearerToken,
    switchRole,
    startPreview,
    resetPreview,
    exitPreview,
    createPreviewSession,
    simulatePreviewBots,
    hostLoginLocal,
    hostLoginEmulator,
    hostLogout,
    createSession,
    resumeSession,
    leaveSession,
    joinSession,
    selectTile,
    submitSelection,
    submitPass,
    sendHostCommand,
    choosePractice,
    refreshNow,
  };
}
