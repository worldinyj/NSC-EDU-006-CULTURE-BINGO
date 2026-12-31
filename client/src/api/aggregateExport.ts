/** Client-side defense in depth. Use only authoritative host publicState
 * delivered by the authenticated development API. This helper cannot verify
 * identity or source authenticity and never fetches/downloads/persists data.
 */
export type AggregateExportResult =
  | { kind: 'withheld'; reason: 'not-eligible' | 'privacy-protected' }
  | {
      kind: 'distribution';
      document: {
        schema: 'nsc006-practice-aggregate-v1';
        classification: 'development-class-aggregate';
        rows: { label: string; count: number }[];
      };
    };

const withheld = (reason: 'not-eligible' | 'privacy-protected'): AggregateExportResult => ({ kind: 'withheld', reason });
const record = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === 'object' && !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);
const own = (x: Record<string, unknown>, k: string): unknown => {
  const d = Object.getOwnPropertyDescriptor(x, k);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
};
const boundedInteger = (x: unknown, min: number, max: number): x is number =>
  typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max;

// Deliberately narrow plain-text vocabulary for exported behavior labels.
// Reject links, email/address/phone-like strings, control/bidi characters,
// formula punctuation, long identifier-like strings and credential markers.
// This is only a lexical safeguard, not a claim of semantic PII detection.
const labelText = /^[\p{Script=Hangul}A-Za-z0-9]+(?:[ ·][\p{Script=Hangul}A-Za-z0-9]+)*$/u;
// Explicit public fictional behavior-label manifest; no actual answer mappings or
// source bundle is shipped. New labels require a separate approved manifest update.
const allowedLabels = new Set<string>([
  "다른 의견을 경청하기",
  "불확실한 가정에 질문하기",
  "업무 정보를 정확히 공유하기",
  "안전을 우선하는 결정하기",
  "모범적인 행동 보여주기",
  "경험에서 배운 교훈 공유하기",
  "문제의 근거 확인하기",
  "우려 제기를 권리로 존중하기",
  "최신 문서를 확인하기",
  "맡은 업무에 책임지기",
  "명확하지 않은 내용 질문하기",
  "주요 업무 정보 공유하기",
  "중요한 판단은 관련 부서와 협의하기",
  "동료의 다른 의견 경청하기",
  "과거 경험의 교훈을 활용하기",
  "발견한 문제를 보고하기",
  "안전 우려를 자유롭게 제기하기",
  "문서 최신 개정본 확인하기",
  "예상 밖의 결과에 의문 갖기",
  "인수인계의 정보 정확성 확인하기",
  "현장 구성원 코칭하기",
  "불충분한 정보일수록 신중하게 결정하기",
  "직급과 관계없이 모두 존중하기",
  "유사 문제의 교훈 반영하기",
  "시정조치 효과성을 확인하기",
  "우려 제기자의 권리 지지하기",
  "작업 전 관련 문서 최신성 확인하기",
  "전문가적 협업 환경 조성하기",
  "잠재 문제의 가능성을 살피기",
  "의사결정의 배경 설명하기",
  "안전 개선 활동을 인정하기",
  "안전 영향이 큰 결정은 충분히 협의하기",
  "이견을 자연스럽게 받아들이기",
  "운전경험 교훈을 교육에 반영하기",
  "시정조치 효과를 검토하기",
  "보복 없는 우려 제기 환경 만들기",
  "구성원의 책임의식과 협업 장려하기",
  "불확실성을 고려하고 질문 장려하기",
  "의사결정 근거를 투명하게 설명하기",
  "안전 최우선 방침을 말과 행동으로 보여주기",
  "의사결정 과정의 일관성을 유지하기",
  "공정한 갈등 해결을 지원하기",
  "지속적 학습 환경을 조성하기",
  "우려 제기자의 기밀성과 권리를 보장하기",
  "정비·지원 업무 지연 예방을 관리하기",
]);
const sensitive = /(?:[0-9]{3,}|[A-Za-z0-9]{16,}|\b(?:bearer|password|passwd|credential|token|secret|api\s*key|private\s*key|access\s*key)\b|비밀번호|비밀키|인증키|접근토큰|주민등록번호|사번|전화번호)/iu;
function safeLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 50 &&
    value === value.trim() && value === value.normalize('NFC') &&
    labelText.test(value) && !sensitive.test(value) && allowedLabels.has(value);
}

export function buildAggregateExport(state: unknown): AggregateExportResult {
  try {
    if (!record(state) || own(state, 'role') !== 'host' || own(state, 'phase') !== 'FINISHED' ||
        own(state, 'practiceCollection') !== 'closed') return withheld('not-eligible');
    // Actual local/emulator host state omits preview markers; explicit false
    // is also accepted. A malformed marker cannot turn a preview into export.
    const preview = own(state, 'previewOnly');
    const real = own(state, 'realParticipantsAllowed');
    if ((Object.hasOwn(state, 'previewOnly') && preview !== false) ||
        (Object.hasOwn(state, 'realParticipantsAllowed') && real !== true)) return withheld('not-eligible');
    const summary = own(state, 'practiceSummary');
    if (!record(summary) || own(summary, 'kind') !== 'distribution') return withheld('privacy-protected');
    const roster = own(state, 'participants');
    const inputRows = own(summary, 'rows');
    if (!boundedInteger(roster, 10, 100) || !Array.isArray(inputRows) || inputRows.length < 2 || inputRows.length > 9) {
      return withheld('privacy-protected');
    }
    const tileIds = new Set<string>();
    const labels = new Set<string>();
    const rows: { label: string; count: number }[] = [];
    let responses = 0;
    for (let index = 0; index < inputRows.length; index++) {
      const d = Object.getOwnPropertyDescriptor(inputRows, String(index));
      if (!d || !Object.hasOwn(d, 'value') || !record(d.value)) return withheld('privacy-protected');
      const row = d.value;
      const id = own(row, 'tileId');
      const label = own(row, 'label');
      const count = own(row, 'count');
      if (typeof id !== 'string' || !/^B0[1-9]$/.test(id) || tileIds.has(id) ||
          !safeLabel(label) || labels.has(label) || !boundedInteger(count, 3, 100)) {
        return withheld('privacy-protected');
      }
      tileIds.add(id);
      labels.add(label);
      responses += count;
      if (responses > roster) return withheld('privacy-protected');
      rows.push({ label, count });
    }
    const nonresponse = roster - responses;
    if (responses < 10 || (nonresponse > 0 && nonresponse < 3)) return withheld('privacy-protected');
    return {
      kind: 'distribution',
      document: {
        schema: 'nsc006-practice-aggregate-v1',
        classification: 'development-class-aggregate',
        rows,
      },
    };
  } catch {
    return withheld('privacy-protected');
  }
}
