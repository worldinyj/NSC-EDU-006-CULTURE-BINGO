# NSC-EDU-006 | CULTURE BINGO
## 기술 요구사항 정의서(TRD) v0.1
2026-12-31 · 설계 기준: PRD v0.1 · 구현 및 운영 배포 전

GitHub: https://github.com/worldinyj/NSC-EDU-006-CULTURE-BINGO
구현 예정 환경: Google AI Studio Build + React/TypeScript + Node.js + Firebase Auth/Cloud Firestore

### 설계 결정 요약
- 교실 세션·타이머·제출·빙고 판정은 서버 권한으로 관리한다.
- 선택을 접수할 때는 정답을 알려주지 않는다. 라운드 마감 후 집계를 확정하고, 강사가 해설을 공개할 때만 승인 행동·판정·완성선을 표시한다.
- 개인 판은 동일한 9개 행동을 참가자별로 섞고 시작 후 고정한다. 각 라운드에서 최대 1개 타일을 채운다.
- JSON 콘텐츠는 독립적으로 버전 관리하며 승인된 원본의 스냅샷을 세션에 고정한다. 운영 중 수정하지 않는다.
- MVP는 서버 API+짧은 주기의 상태 조회를 선택하고 Firebase는 영구 저장·인증에 사용한다. 실제 사용량을 측정한 후 실시간 구독 방식으로 최적화한다.
- 게임 점수는 안전문화 역량 평가가 아니므로 개인 결과를 인사·성과와 연결하지 않는다.

## 1. 시스템 구성 및 환경

```mermaid
flowchart LR
  I[강사 모바일/PC] --> W[React web]
  P[교육생 스마트폰] --> W
  D[프로젝터] --> W
  W --> A[Node HTTPS API]
  W --> F[Firebase Authentication]
  F --> A
  A --> C[Content service]
  A --> G[Game domain service]
  C --> DB[(Cloud Firestore)]
  G --> DB
  R[GitHub 승인 JSON/MD] --> C
```

| 레이어 | 권장 기술 | 역할 |
|---|---|---|
| UI | React, TypeScript, Vite 또는 AI Studio가 생성한 동등한 프론트엔드 | 강사, 참가자, 투사·결과 화면 |
| HTTP API | Node.js TypeScript, Express 또는 AI Studio 호환 서버 프레임워크 | 인증, 권한 검증, 상태·타이머·판정, JSON 응답 |
| 데이터 | Firestore Admin SDK 서버 연결 | 세션, 라운드, 참가자, 제출, 집계, 콘텐츠 |
| 인증 | Firebase Auth: 강사 Google 계정, 참가자 익명 인증 | 실명·사번 입력 없는 게스트 참여, 서버 ID token 검증 |
| 실시간 동기화 | 공개 상태·내 판 조회 1~2초 폴링, 진행 중 강사 응답 추이 1~2초 | MVP 단순성, WS/SSE/Firestore 구독은 부하 검증 후 |
| 검증 | JSON Schema Draft 2020-12 + Ajv 또는 호환 검증기 | 구조 및 관계 검증, 승인 상태 |
| 배포 | AI Studio Build, GitHub 개발 브랜치, 운영 환경 별도 | 로컬 → 개발/스테이징 → 운영 (사용자 승인) |

Google AI Studio Build의 Node.js 서버 및 Firebase 연결 지원은 공식 문서에서 확인했다. 익명 인증 활성화 및 Google 로그인 정책, 실행 환경 제공 방식·프로젝트 권한·지역·비용은 실제 사용자의 계정에서 확인하며 현재 연결/배포는 하지 않았다.

- **local-dev:** 메모리 저장소 또는 Emulator. 명시적인 LOCAL_DEMO 모드에서만 테스트 인증을 허용한다. 공개 네트워크에 시연용 인증을 노출하지 않는다.
- **staging:** 별도 Firebase 프로젝트/테스트 계정, 배포 검증.
- **production:** 검토된 공개 콘텐츠, 제한된 강사 계정, 별도의 프로젝트와 서비스를 사용. 001/002와 DB/접근 권한 분리, 외부 배포·비용·공개에는 사용자 승인.
- API·DB·인증용 서버 비밀값은 서버 환경이나 관리형 비밀 저장소에서만 취급. 브라우저에는 공개 웹 인증 설정만 제공.

## 2. 상태와 타이머

| 현재 상태 | 명령 | 조건 / 다음 상태 |
|---|---|---|
| DRAFT | create | 강사 인증, 게시팩 검증 → LOBBY |
| LOBBY | join | 접속 코드·세션 유효, 정원 100명 이하 → LOBBY |
| LOBBY | start | 강사, 인원 ≥1, pack 설정 유효, 참가자 명단 고정 → ROUND_OPEN |
| ROUND_OPEN | submit/pass | 멤버, 현재 라운드, 기한 내, 최초 제출 → ROUND_OPEN |
| ROUND_OPEN | extend | 강사, 현 기한 전, 상한 범위 → ROUND_OPEN (revision 증가) |
| ROUND_OPEN | close | 강사 수동 마감 또는 서버 deadline 이후 마감 처리 → ROUND_CLOSED |
| ROUND_CLOSED | finalize | 고정 제출 기록으로 집계 계산, 중복 실행 안전 → ROUND_CLOSED (aggregateReady=true) |
| ROUND_CLOSED | reveal | 강사, aggregateReady=true → ROUND_REVEALED |
| ROUND_REVEALED | next | 다음 라운드 존재, 이전 공개 완료 → ROUND_OPEN |
| ROUND_REVEALED | finish | 계획 종료 또는 강사 조기 종료 → FINISHED |
| LOBBY/진행 중 | cancel | 강사, 확인 화면 → CANCELLED |
| FINISHED/CANCELLED | expire | 보존 정책 적용 → 접속 차단 |

- 서버 UTC epoch millisecond로 `openedAt`, `deadlineAt`, `closedAt` 저장. 기본 60초(v0.5.9-dev, 기존 15초; `round-settings.mjs` 단일 기준), 10~60초 또는 수동 마감 모드. 기본 8라운드(5~12); 팩에 필요한 라운드 수 이상이 없으면 시작하지 않는다. 라운드마다 고유 ID와 단조 증가 revision.
- 클라이언트는 매 응답의 `serverNow`와 비교하여 남은 시간을 표시하되, 표시 시간이 채점 조건이 아니다. 네트워크 지연과 백그라운드 복귀 후 재동기화.
- 최초 제출의 서버 접수 시각이 deadline 미만이고 현재 ROUND_OPEN 상태이며 관련 트랜잭션 커밋이 마감보다 먼저 직렬화되는 경우만 인정한다. 마감과 제출 충돌 시 먼저 확정된 DB 상태를 기준으로 한다. 클라이언트 전송 시각·로컬 타이머·사용자 입력 시간을 신뢰하지 않는다.
- 타임아웃은 프로세스의 setTimeout에만 의존하지 않는다. 모든 서버의 명령/상태 조회에서 기한 만료를 검사하고, 원자적으로 마감하는 idempotent 작업 수행. 별도 스케줄러를 붙일 경우 같은 마감 함수를 호출한다.
- 강사는 마감 후 연장하거나 되돌리지 않는다. 현재 라운드 정정·재경기는 새 ID로 실시(후속 기능). 빙고를 먼저 완성해도 라운드를 계속한다.
- 재접속은 익명 인증의 같은 UID를 복원하고 기존 세션별 board를 되돌려 준다. 신규 익명 UID는 기존 판을 획득할 수 없다. MVP에서는 게임 시작 이후 신규 참가자 등록을 막아 집계 분모를 고정한다.

## 3. 데이터 모델 (Firestore 경로)
서버 전용 데이터베이스, 참가자는 아래 원시 문서에 직접 접근하지 않는다. API의 응답 전용 뷰에서 허용 필드만 전달한다.

| 경로 | 핵심 필드 | 제약 |
|---|---|---|
| instructorAllowlist/{uid} | enabled, role, createdAt | 운영자만 관리. 승인된 강사/콘텐츠관리자 |
| packs/{packId}/versions/{version} | schemaVersion, version, status, canonicalHash, frameworkVersion, tiles, rounds, sourceRefs | 승인·발행 버전 불변. 승인된 콘텐츠만 운영 |
| joinCodes/{code} | sessionId, expiresAt | 6자리 코드 고유 예약, 종료/만료 후 정리, 입장 시만 사용 |
| sessions/{sid} | ownerUid, status, stateRevision, packId, packVersion, packHash, settings, currentRoundId, rosterCount, createdAt, expiresAt | 강사 소유권, 스냅샷 값과 상태 고정 |
| sessions/{sid}/private/content | snapshot, approvedAt, hash | 서버 전용. 정답 및 미공개 해설 포함 |
| sessions/{sid}/participants/{uid} | pseudonym, boardTileIds[9], joinedAt, lastSeenAt(선택) | UID는 서버 전용, 세션별 가명, 배열 고정 |
| sessions/{sid}/rounds/{rid} | index, scenarioId, state, openedAt, deadlineAt, closedAt, revealAt, settingsVersion, aggregateReady | 상태 전이와 마감 이력 |
| sessions/{sid}/rounds/{rid}/submissions/{uid} | type(select/pass), tileId 또는 null, receivedAt, idempotencyKey | 문서 ID로 1인 1제출 보장, 승인 여부는 공개 이전 반환 금지 |
| sessions/{sid}/rounds/{rid}/results/aggregate | submittedCount, validCount, passCount, absentCount, tileCounts, cumulativeBingoCount, resultHash, generatedAt | 마감 후 계산, 공개 전 서버 전용, 3명 미만 분포 비공개 |
| projectorCapabilities/{sha256(token)} | sid, ownerUid, createdAt, expiresAt, revokedAt | v0.5.11-dev 프로젝터 읽기 전용 권한. 원문 토큰 미저장, 서버 전용(규칙 deny-all), 세션당 최대 3개, 최대 4시간 |
| projectorPairs/{sha256(code)} | sid, ownerUid, createdAt, expiresAt, usedAt | v0.5.12-dev 프로젝터 6자리 연결 코드. 원문 미저장, 서버 전용, 1회용·10분 |
| sessions/{sid}/practice/{uid} | tileId, selectedAt | 개인 선택, 집단별 최소 인원 충족할 때 집계만 |
| sessions/{sid}/events/{eventId} | command, actorRole, at, revision, outcome | 이름/자유서술/토큰·답변 기록 금지, 관리 이벤트 간단 기록 |

ID 규칙: sid·rid는 높은 엔트로피의 UUID, uid는 Auth 검증에서 유도하고 사용자 입력으로 받지 않는다. joinCode는 접근권한 자체가 아니라 세션 탐색 코드이고 무작위 생성/충돌 검사/시도 제한을 적용한다. QR에는 공개 앱의 입장 URL과 코드만 담는다. API에서 토큰·정답·관리 키를 QR에 넣지 않는다.

성능상 제출마다 session 공통 문서의 응답 카운터를 갱신하지 않는다. 문서가 몰려 잠금 경쟁을 유발할 수 있기 때문이다. 강사 현황은 현재 라운드 제출 수를 집계하고 1초 이상 캐시한다. 마감 후 제출 목록을 읽어 확정 집계를 계산한 뒤 상태/revision을 재확인하여 원자적으로 저장한다. 중복 finalize 요청은 동일한 상태 및 해시를 반환한다.

참조 데이터 최대 상한: 타일 정확히 9개, 라운드 5~12개, 참가자 100명/세션, 본문 길이 제한(타일 50자, 상황 240자, 해설 600자 권장), 최대 팩 256KB. 운영 측정 후 상한 조정.

## 4. 게임 판정 도메인

### 4.1 판 생성
- 팩의 고유 타일 ID 9개를 검증. 서버 CSPRNG/난수 기반 Fisher–Yates로 shuffle하고 참가자 문서를 처음 생성할 때 영구 저장한다.
- 다른 사람이 같은 배치를 우연히 받을 수 있다. 모든 참가자의 타일 집합은 동일하므로 콘텐츠 차이는 없다. 배치 운이 포함되는 게임이며 능력 순위로 사용하지 않는다.
- 클라이언트가 배열, 승인 타일, 점수, 완료 칸을 전송해 상태를 직접 바꾸지 못한다.

### 4.2 제출과 마감
서버 처리 순서(의사코드):
    authenticate bearer token → membership/role
    validate request shape and length
    set receivedAt = server clock
    transaction:
      read session, current round, participant, existing submission
      if previous submission exists: same key/body => existing receipt
                                    different => ALREADY_SUBMITTED
      enforce session status, current round and server deadline
      verify tileId belongs to board and was not marked in previously revealed rounds
      write immutable submission keyed by uid
    return receipt only (received, selected, submittedAt) — no correctness

PASS는 tileId 없이 제출하는 명시적 답변. 아직 제출하지 않은 것과 구별한다. 잘못된 입력(존재하지 않는 타일, 타인 판, 이미 완료된 칸, 미확인 필드)은 거부하며 기회를 소비하지 않는다. 유효하나 교육적 인정되지 않은 선택은 해당 라운드의 정상 제출이며 칸을 채우지 않는다. 동시 중복 요청에서 첫 커밋만 유효.

마감 후 `finalize`는 immutable submission과 서버 전용 팩의 acceptedTileIds를 조합하여 유효/인정/패스/무응답을 계산한다. '유효 제출'과 '인정 행동'은 이름을 분리한다. 미공개 결과는 강사·참가자·프로젝터 일반 API에서 읽지 않는다. 공개 명령 이후만 결과 화면에 표시한다.

### 4.3 빙고 계산 (순수함수 설계)
row-major index 0~8:
    0 1 2
    3 4 5
    6 7 8

8개 라인: [0,1,2], [3,4,5], [6,7,8], [0,3,6], [1,4,7], [2,5,8], [0,4,8], [2,4,6].
`markedMask`: 9bit 정수. 공개된 라운드 중 인정된 타일의 위치에 해당하는 bit만 OR 한다. 타일 중복 보상 없음. `lines` = 세 bit가 모두 1인 라인 ID 배열. `hasBingo = lines.length > 0`. 전체 결과는 고정 roster 내에서 hasBingo인 참가자 수를 계산한다. 후속 빙고선도 표시하되 순위·점수 경쟁을 만들지 않는다.
식: `(mask & lineMask) === lineMask`. 게임 중 상태는 공개된 역사에서 서버가 재구성하거나 검증한 캐시를 사용한다. 참가자의 private view에는 본인 완료 칸과 공개된 라운드 해설만 제공한다.

### 4.4 집계와 개인 비공개
- `submitted = selected + pass`, `absent = rosterCount - submitted`, `recognized ≤ selected`; 항상 불변식 유지.
- 빙고 인원은 실제 고정 roster에서 중복 없이 계산. 개인 순위 없음.
- v0.5.9-dev 라운드 공개 분포: 선택 응답 10명 미만, 선택 항목 2개 미만, 어느 항목이든 3명 미만, 또는 패스가 1~2명이면 분포 전체를 숨기고 제출 수만 표시한다(`discloseRoundAggregate`, 실천 카드 규칙과 동일). 이전 기준: 3명 미만 응답 시 분포 생략. 필터 및 조합으로 특정 인물을 추론할 수 있는 작은 범주 역시 숨기고, 교실 공개 화면은 응답 완료 숫자 및 일반 해설만 표시. 구체적인 최소 공개 규칙은 운영 기관 데이터 정책과 함께 검토.
- 집계는 마감 순간에 고정; 이후 늦은 전송이 집계에 들어가지 않는다.

## 5. API 계약 v1
JSON, HTTPS, `Authorization: Bearer <Firebase ID token>` (세션 접근 관련 API). 인증되지 않은 QR 진입 화면은 코드 입력 UI만 제공한다. 참가자 익명 인증을 생성한 후 join 호출.

| 메서드·경로 | 권한 | 요청/응답 주요 필드 |
|---|---|---|
| GET /api/v1/packs | 강사 | 승인된 packId/version/title/audience, 정답 미포함 |
| POST /api/v1/sessions | 강사 | packId/version, roundCount, durationSec, manualClose → sid/code/joinUrl/revision |
| POST /api/v1/sessions/join | 게스트/강사 | code → sid, pseudonym, board[9], state, serverNow |
| GET /api/v1/sessions/:sid/state | 멤버/소유 강사 | 공개 상태, serverNow, roundId, deadlineAt, scenario, respondedCount, revision, 공개 후 aggregate/explanation |
| GET /api/v1/sessions/:sid/me | 참가자 | board, revealedMarkMask, lines, currentSubmissionReceipt, publishedFeedback |
| POST /api/v1/sessions/:sid/command | 소유 강사 | action, expectedRevision, roundId(해당 시), idempotencyKey, durationSec(연장 시) → 새 상태 |
| POST /api/v1/sessions/:sid/rounds/:rid/submit | 참가자 | type, tileId 또는 null, idempotencyKey → 접수 확인 |
| GET /api/v1/sessions/:sid/result | 멤버/소유 강사 | 종료된 세션의 공개 집계·일반 실천 타일 |
| PUT /api/v1/sessions/:sid/me/practice | 참가자 | tileId, idempotencyKey → 본인 선택 확인 (FINISHED 기간 중) |
| POST /api/v1/content/import | 콘텐츠 관리자 | draft pack JSON (초기에는 개발용 import CLI) → validation 결과 |
| POST /api/v1/content/:id/publish | 검토 권한 | 검토된 version/hash 및 승인 기록 (P1 UI, MVP 승인된 코드 관리 콘텐츠) |

프로젝터는 강사의 별도 인증 화면 또는 같은 브라우저 새 탭(소유 강사 인증 사용). 공개 무인 URL을 도입할 경우 별도의 짧은 수명 read-only 토큰과 만료 규칙은 추후 설계.

제출 예:
```json
{"type":"select","tileId":"B01","idempotencyKey":"a93b116a-4135-4f82-989a-6f1f40d29fd6"}
```
응답(마감 전):
```json
{"status":"accepted","roundId":"r-demo-01","tileId":"B01","receivedAt":1798698000000}
```
서버는 acceptedTileIds, recognized, 해설, mask 갱신, 정답의 직접적 힌트를 마감 전 응답에 포함하지 않는다. 타일명과 현재 시나리오는 표시하되 전체 팩/정답 객체는 서버 번들에만 포함.

오류 envelope: `{"error":{"code":"ROUND_CLOSED","message":"응답 시간이 종료되었습니다.","retryable":false},"serverNow":1798698000000,"revision":7}`.
- 400 INVALID_REQUEST / INVALID_TILE: 입력 수정 가능
- 401 UNAUTHENTICATED: 익명 인증/강사 로그인 재검증
- 403 FORBIDDEN / NOT_MEMBER: 권한 없음
- 404 SESSION_NOT_FOUND: 코드 오류·만료 일반 안내
- 409 STATE_CONFLICT / ALREADY_SUBMITTED / ROUND_CLOSED / CAPACITY_REACHED: 현재 상태를 재조회
- 429 RATE_LIMITED: backoff; 타이머 유효성 서버 재확인
- 503 TEMPORARILY_UNAVAILABLE: 제출 완료 표시 금지, 동일 idempotencyKey로 재시도 가능

마감 이후 네트워크 재시도 시 이미 접수한 동일 요청은 기존 기록만 반환하고 신규 제출로 처리하지 않는다. 새 요청은 만료/제출 상태 검증.

## 6. 콘텐츠 구조 및 검증 계획
원본 기준: 사용자가 제공한 KHNP 10원칙·40속성 및 직급별 행동규범. 별도 공통 원본의 버전 관리. DM2=보수적 성향, DM3=의사결정 책임. OPIS 공개 사고·고장 조사 및 등급평가 문서의 이용 허용 여부와 페이지 근거를 확인하고, 사건 설명과 교육용 가상 상황을 분리한다.

권장 `content/schemas/bingo-pack.schema.json` 정의:
| 필드 | 타입 / 제약 |
|---|---|
| schemaVersion | 문자열, 초기 "1.0" |
| packId | 고유 문자열, 3~64자, 안전한 문자 |
| version | 정수 ≥1; 승인 후 변경 금지 |
| status | draft/reviewed/published/retired |
| frameworkVersion | 문자열, 실제 원본 버전과 연결 |
| sourceType | user_guidelines_fictional_example / opis_derived / mixed |
| title | 문자열 1~100자 |
| audience | 배열, employee/junior/middle/senior/ all 중 하나 이상 |
| tiles | 정확히 9개; id, label, attributeRefs, contentType, sourceRef, reviewStatus |
| rounds | 5~12개; id, scenario, scenarioType, acceptedTileIds, explanation, sourceRefs, reviewStatus |
| review | reviewedAt, reviewerRole, versionHash, notes(게시 시 필수) |

JSON Schema로 모양 검증 후 별도 semantic validator:
- id 고유성, 9개 타일·라운드 수, acceptedTileIds 존재 및 중복 없음, 적어도 한 개 인정 행동, attributeRefs는 실제 제공 framework 코드만.
- 출처를 공개 가능한 참조 정보로 검토; 실제 사건이면 문서 유형·페이지/URL·사건 ID 또는 이용 가능한 동등한 식별자 필수(페이지 그 자체가 근거가 없는 경우 표시).
- 실재 사건과 해석, 가상의 교육용 상황 구분. 직급별 행동 원문이 속성코드를 직접 제공하지 않으면 매핑은 교육 해석으로 표시하고 사람이 승인.
- 문장 길이 및 악성 HTML/script·개인식별·사설 내부 URL·비밀 키 검토; 브라우저에서는 일반 텍스트 처리, 외부 링크 허용 목록.
- 노출 전 승인 상태 및 canonical JSON hash(SHA-256) 검증. 동일 version의 내용 수정은 거부하고 새 version 발행.
- 가상 예시는 'DEMO' 배지를 명시하고 로컬/스테이징에서 초안 교육 시연 허용. 운영 세션은 게시 승인된 팩만 가능. 가상 예제라도 검토 없이 실제 수업에 자동 발행하지 않는다.

## 7. 자원 접근·보안·개인정보
- Firebase Auth ID token을 서버 verifyIdToken으로 검증하고 모든 요청에서 uid를 추출한다. 호출자가 전달한 uid/role/score/header를 믿지 않는다. 강사는 allowlist 활성 상태와 session.ownerUid 확인. 콘텐츠 관리자 권한은 강사와 구분. 게스트는 자기 세션·자기 판에만 접근.
- Firestore 클라이언트 직접 접근은 금지한다. 서버 API로만 운영한다. 따라서 초기에 적용할 Rules는 deny-by-default:
```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```
Admin SDK는 Rules를 우회하므로 서비스 계정 IAM 최소권한 및 서버 단위·통합 권한 테스트가 필수다. API에서 승인 행동의 노출 필드 허용목록 검사. 클라이언트 빌드의 JS/CSS/네트워크 응답에 전체 공개 전 팩이 없는지도 확인한다.
- 익명 사용자 토큰·QR 코드·session ID·자유입력에 대한 XSS, IDOR, CSRF(쿠키 사용 시), CORS, 브루트포스, rate limiting, 중복 전송, 입력 크기 상한, 인증 재검증을 적용.
- 참가자는 실명/사번/개인 이메일을 수집하지 않는다. 참가자 UID 및 접속 이력은 필요한 기간의 세션 운영에만 사용. GA 등 별도 추적 SDK는 기본 비활성.
- 개발 환경 .env.example에 이름만, Firebase Admin 인증은 관리형 기본 자격 증명(ADC) 또는 비밀 관리 서비스. GitHub에 토큰·키·서비스 계정 JSON·운영 DB 로컬 덤프 커밋 금지.
- 보존 정책 초안: 종료 24시간 이후 접속 차단; 7일 이내 개별 참여/제출/실천 데이터 자동 제거, 승인된 익명 집계 90일(기관 정책에 맞춰 별도 확정). Firestore 부모 삭제만으로 하위 컬렉션이 제거된다고 가정하지 않는다; 서버 관리 cleanup 작업과 익명 인증 계정의 별도 접근 관리/정리 절차 필요. 자동 정리 서비스 비용/권한 검토 후 사용.
- 공개 운영 전 기관의 인터넷 사용·데이터 위치·공개자료 활용 승인 여부 및 계정/서비스 비용을 확인한다.

## 8. 구성 요소 및 구현 구조
    NSC-EDU-006-CULTURE-BINGO/
      docs/
        PRD.md
        TRD.md
        UX_UI_SPEC.md           # 다음 단계
        TASK_LIST.md            # 이후 단계
      content/
        framework.json         # 원본 버전
        behaviors.json         # 출처/권한 검토 후
        schemas/bingo-pack.schema.json
        bingo/packs/demo-v1.json
      src/
        client/
          routes/{join,play,host,projector,result}
          components/{BingoBoard,ScenarioCard,Timer,LiveProgress,ResultSheet}
          api/
        server/
          middleware/{auth,authorization,rateLimit}
          routes/{sessions,rounds,content}
          domain/{stateMachine,board,bingo,submission,aggregate}
          services/{session,content,clock}
          repositories/{interface,memory,firestore}
        shared/
          contracts/
      tests/{unit,integration,e2e,rules,load}
      firebase.json
      firestore.rules
      firestore.indexes.json
      .env.example
      README.md
      PROJECT_STATUS.md

UI·서버·domain을 분리. 테스트용 clock/repository 주입으로 타임아웃/동시성 재현. 도메인 로직에 실시간 외부 API, AI 모델, 설비 세부 정보 의존 금지. QR 렌더링은 검증된 라이브러리로 생성하고 카메라 권한 없이 URL 접속 가능. 저장소와 실환경의 빌드/런타임 명령은 실제 구현 때 고정한다.

## 9. 비용·성능·장애 대응
- 목표 100명/세션, 1강사. 2초 조회라면 100명의 공개 상태 polling은 최대 약 50 req/s, 개인 판은 시작/재입장/공개 시에만 조회하도록 UI 구성; 강사 현황 추가. 실제 비용은 쿼리·캐시·재시도·동시 세션에 따라 다르므로 무료/요금 무발생을 보증하지 않는다.
- 공개 상태는 서버에서 0.5~1초 짧게 캐시하고 상태 전환 시 즉시 무효화한다. 인증·멤버십 검사 없이 캐시를 외부 노출하지 않는다. 사적 응답은 공유 캐시 금지, no-store.
- 응답 수 목록은 참가자 100명에 반복 전체 조회하지 않도록 count 집계 및 짧은 캐시. 결과 집계는 마감 후 단 한 번 확정. 부하 테스트로 Firestore contention/rate limits 및 API P95 제출 지연을 측정한다.
- 네트워크 끊김 시 '연결이 끊겼습니다', 미접수 상태 표시. 온라인 복귀 후 serverNow/현재 상태/서버 접수 여부 확인, 이미 저장한 idempotencyKey로 안전 재시도. 오래된 라운드 화면의 입력 금지. 오프라인 저장을 실제 응답으로 자동 확정하지 않는다.
- 서버 장애 시 강사에게 재시도 또는 조기 종료 안내. 게임 종료를 클라이언트가 마음대로 확정하지 않는다. 운영 알림은 익명 지표만 사용.
- 로그: API 요청량, P50/P95 지연, 오류 코드, 집계 누락/충돌, finalize 시간. 토큰·실명·개인 선택 원문 기록 금지. 비용 임계치/인프라 구성은 배포 전 승인.

## 10. 테스트 전략 / TRD 수용 기준
| 테스트 ID | 조건 | 기대 결과 |
|---|---|---|
| T01 | 9개 타일 중복/누락, 잘못된 source/code | 검증 거부 |
| T02 | 9개 전원 동일 집합, 여러 참가자 판 생성 | 고유 타일 9개, 배열 보존 |
| T03 | 8개 단일 라인 각각, 여러 라인, 빈 판 | lines 배열·boolean 정확 |
| T04 | 인정 행동 후보 2개 중 하나 선택 | 해당 칸만 공개 후 채움 |
| T05 | 잘못된/이미 완료 타일 선택, pass | 타일 상태 불변, 정상/비정상 분리 |
| T06 | 동일 UID 동시 2개 제출·동일 key 재시도 | 1개 문서, 같은 요청은 기존 receipt |
| T07 | deadline 정확히 같음/직전/마감 race | deadline 미만 및 마감 선행 커밋만 인정 |
| T08 | 강사 두 탭에서 next 동시 요청 | revision 검증으로 한 라운드만 진행 |
| T09 | 제출 후 응답 유실, 재입장 | 판·접수 상태 동일, 중복 없음 |
| T10 | 다른 uid·sessionId 직접 요청 | 403 또는 안전한 404 |
| T11 | 마감 전 응답·번들·API 조사 | 인정 목록/정답 해설 및 타인 선택 없음 |
| T12 | 0·1·2명 응답, 패스/미참가, 모두 빙고 | 집단 개인정보 보호; 불변식 유지 |
| T13 | finalize 두 번, 중단 후 재시도 | 동일 집계, 결과 중복/누락 없음 |
| T14 | 익명 Auth/Firestore Rules Emulator | 브라우저 직통 접근 모두 거부, 실제 서버 접근 권한 검증 |
| T15 | 1강사/50~100 가상 사용자 병렬 HTTP | 유효 제출 수와 저장 수·집계 일치, P95 목표 2초 이내 |
| T16 | 모바일 Safari·Chrome, 작은 화면, 프로젝터 | QR 입장·3×3 터치·타이머·결과 사용 가능 |
| T17 | 타임아웃 이후 서버 재시작 및 만료 세션 | 상태 DB 복원; 오래된 제출 거부 |
| T18 | 승인팩 반입/버전 변경/초안 공개 시도 | 검증·버전 고정; draft 운영 차단 |

테스트 실행 결과가 나오기 전에는 통과했다고 표현하지 않는다. Emulator 결과, 가상 HTTP 부하, 실제 스마트폰/교육장 네트워크를 명확히 구분하여 보고한다. 단계별 PROJECT_STATUS.md 갱신.

## 11. 설계 승인 이후의 단계
1. UX/UI 화면 설계·디자인 토큰(다음 단계).
2. Task List 및 콘텐츠 JSON Schema/샘플 작성(타일·라운드의 출처 검토).
3. 로컬 실행 프로토타입: domain + repository + API + React.
4. 단위·통합·다중 사용자 모의 테스트, 모바일 UI.
5. 별도 Firebase 개발 스테이징 연결 및 실제 환경 검증.
6. 검토 후 GitHub 개발 브랜치 반영, AI Studio Build 통합/운영 승인 준비.

## 12. 기술 참고 자료 (공식 문서, 확인일 2026-12-31)
- Google AI Studio Build mode: https://ai.google.dev/gemini-api/docs/aistudio-build-mode — 웹앱 풀스택/Node.js 및 Firebase·GitHub 연계 기능.
- Firebase Anonymous Auth: https://firebase.google.com/docs/auth/web/anonymous-auth — 별도의 실명 입력 없이 인증 가능한 임시 계정 방식.
- Firestore transactions: https://firebase.google.com/docs/firestore/manage-data/transactions — 트랜잭션·동시 갱신 및 재시도 설계.
- Firestore security: https://firebase.google.com/docs/firestore/security/get-started — 클라이언트 Rules와 서버 IAM 구분.
- Firestore Rules emulator: https://firebase.google.com/docs/firestore/security/test-rules-emulator — 로컬 보안 규칙 검증.

> 본 TRD는 개발 설계 문서이며 실제 AI Studio 빌드, Firebase 연결, GitHub 운영 반영, 동시접속·모바일 테스트는 구현 및 검증 이후의 일이다.

---

## v0.5.18-dev 정정 (2027-01-02, 코드 기준)

- 연장 명령: `{action:'extend', seconds}`로 1~60초를 받고, 남은 시간은 최대 60초로 제한한다(`durationSec` 아님).
- 프로젝터: 같은 브라우저 표시가 아니라 별도 읽기 전용 토큰과 6자리 연결 코드(1회용, 10분, 분당 10회 제한)를 쓴다. 해지 시 연결된 토큰과 대기 중 코드가 모두 무효가 된다. 앞의 "추후 설계" 설명은 이 내용으로 대체한다.
- 소규모 보호 규칙은 §137(분포 전체 비공개 기준)이 맞고, §87의 "항목별 3명 미만만 숨김"은 옛 설명이다.
- 세션 자리: 메모리 저장소는 진행 중 세션만 동시 20개로 센다. 끝나거나 취소된 세션은 만료 전까지 읽을 수 있지만 자리를 차지하지 않고, 끝난 세션이 20개를 넘으면 오래된 것부터 정리한다(v0.5.18).
- 응답 헤더: 모든 응답에 `Referrer-Policy: no-referrer`, `Permissions-Policy`(카메라·마이크·위치·결제·USB 끔), `X-Content-Type-Options: nosniff`, API는 `Cache-Control: no-store`.
