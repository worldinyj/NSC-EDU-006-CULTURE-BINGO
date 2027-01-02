export type Role = 'player' | 'host' | 'projector';

export type Phase =
  | 'LOBBY'
  | 'ROUND_OPEN'
  | 'ROUND_CLOSED'
  | 'ROUND_REVEALED'
  | 'FINISHED'
  | 'CANCELLED';

export type AuthMode = 'pending' | 'local' | 'firebase_emulator' | 'error';

export type HostCommandAction =
  | 'start'
  | 'extend'
  | 'close'
  | 'reveal'
  | 'next'
  | 'finish'
  | 'closePractice'
  | 'cancel';

export interface RuntimeConfig {
  previewDemoAvailable: boolean;
  contentWorkbenchAvailable?: boolean;
  contentRevisionAvailable?: boolean;
  contentReviewQueueAvailable?: boolean;
  authMode?: 'firebase_emulator';
  projectId?: string;
  authEmulatorUrl?: string;
}

export interface PackSummary {
  id: string;
  title: string;
  version: number;
  roundCount: number;
  audience: string[];
  draft: boolean;
  /** Built from a public incident report (KINS OPIS), not a fictional example. */
  publicReport?: boolean;
}

export interface SessionSummary {
  sid: string;
  code: string;
  title: string;
  phase: Phase;
  participants: number;
  createdAt: number;
}

export interface TilePublic {
  id: string;
  label: string;
}

export interface SubmissionReceipt {
  type: 'select' | 'pass';
  tileId: string | null;
  receivedAt: number;
}

export interface AcceptedTileReveal {
  id: string;
  label: string;
  principleRefs: string[];
  attributeRefs: string[];
  sourceRef?: string;
}

export interface RoundAggregate {
  submitted: number;
  pass?: number;
  absent?: number;
  counts?: Record<string, number>;
  suppressed?: boolean;
  privacySuppressed?: boolean;
}

export interface RoundReveal {
  accepted: AcceptedTileReveal[];
  explanation: string;
  sourceRefs: string[];
  /** Only for rounds built from a public incident report (KINS OPIS). */
  publicSources?: { eventId: string; documentTitle: string }[];
  aggregate: RoundAggregate;
  bingoParticipants: number | null;
}

export interface RoundPublic {
  rid: string;
  index: number;
  deadlineAt: number | null;
  scenario: string;
  submittedCount: number;
  reveal?: RoundReveal;
}

export interface PlayerMeState {
  name: string;
  board: TilePublic[];
  marked: string[];
  lines: number[];
  practice: string | null;
  receipt: SubmissionReceipt | null;
  recognized?: boolean;
}

export type PracticeSummary = { kind: 'withheld' } | {
  kind: 'distribution';
  rows: { tileId: string; label: string; count: number }[];
};

export interface PublicGameState {
  sid: string;
  role: 'host' | 'guest' | 'projector';
  code: string;
  phase: Phase;
  revision: number;
  serverNow: number;
  pack: {
    id: string;
    title: string;
    version: number;
    draft: boolean;
    publicReport?: boolean;
  };
  settings: {
    roundCount: number;
    durationSec: number;
    manualClose: boolean;
  };
  participants: number;
  round: RoundPublic | null;
  me?: PlayerMeState;
  practiceCollection?: 'open' | 'closed';
  practiceSummary?: PracticeSummary;
  joinUrl?: string;
  previewOnly?: boolean;
  realParticipantsAllowed?: boolean;
}

export interface PreviewStartResponse {
  token: string;
  previewOnly: true;
  realParticipantsAllowed: false;
  packs: PackSummary[];
  hostState: PublicGameState;
  playerState: PublicGameState;
}

export interface PreviewCreateSessionResponse {
  previewOnly: true;
  realParticipantsAllowed: false;
  hostState: PublicGameState;
  playerState: PublicGameState;
}

export interface PreviewCommandResponse {
  hostState: PublicGameState;
  playerState: PublicGameState;
}

export interface SimulateBotsResponse {
  simulated: number;
  submittedCount: number;
}

export interface SubmitResponse {
  status: 'accepted';
  roundId: string;
  tileId: string | null;
  type: 'select' | 'pass';
  receivedAt: number;
}

export interface PracticeResponse {
  tileId: string;
}

export interface LocalAuthResponse {
  token: string;
  role: 'host' | 'guest';
}

export interface PendingSubmission {
  type: 'select' | 'pass';
  tileId: string | null;
  idempotencyKey: string;
}

export interface CreateSessionInput {
  packId: string;
  packVersion?: number;
  roundCount: number;
  durationSec: number;
  manualClose: boolean;
}

export const BINGO_LINES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];

export const APP_UI_VERSION = 'v0.5.22-dev';

export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function computeRemainingSeconds(
  deadlineAt: number | null | undefined,
  serverOffsetMs: number,
  nowMs: number = Date.now(),
): number | null {
  if (deadlineAt == null) return null;
  return Math.max(0, Math.ceil((deadlineAt - (nowMs + serverOffsetMs)) / 1000));
}

export function getTimeStatusLabel(phase: Phase, remainingSec: number | null): string {
  if (phase === 'ROUND_OPEN') {
    return remainingSec === null ? '수동 마감' : formatCountdown(remainingSec);
  }
  if (phase === 'ROUND_CLOSED') return '마감';
  if (phase === 'ROUND_REVEALED') return '공개';
  if (phase === 'FINISHED') return '완료';
  if (phase === 'CANCELLED') return '종료';
  return '대기';
}

export function getPhaseShortLabel(phase: Phase): string {
  switch (phase) {
    case 'LOBBY':
      return '대기';
    case 'ROUND_OPEN':
      return '진행 중';
    case 'ROUND_CLOSED':
      return '응답 마감';
    case 'ROUND_REVEALED':
      return '해설 공개';
    case 'FINISHED':
      return '완료';
    case 'CANCELLED':
      return '종료';
  }
}

export function isRevealVisible(state: PublicGameState | null): state is PublicGameState & {
  round: RoundPublic & { reveal: RoundReveal };
} {
  return Boolean(
    state &&
      (state.phase === 'ROUND_REVEALED' || state.phase === 'FINISHED') &&
      state.round?.reveal,
  );
}
