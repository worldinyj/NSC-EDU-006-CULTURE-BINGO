# CULTURE BINGO | 관리형 환경 인수 분리·라운드 정책 v0.5.9-dev

**비운영 개발 검증만. 실제 IAP 인증, 실제 사용자, 공개 서비스, 운영 배포, 콘텐츠 승인을 허가하지 않는다. 운영 NO-GO 유지.**

기준: `dev/iap-preview-v0.5.8` commit `113c3cd07582ab54e88a353e8d9eecdc9ea61053`, tree `a3e07bcd6c0da4f13f5a5951f00a14bcd151e650` (240 파일, 2027-01-02 읽기 전용 재확인). 작업 브랜치 `dev/v0.5.9-managed-acceptance`.

## 1. 관리형 환경(K_SERVICE) 회귀 분리 — 트랙 C

- v0.5.8을 `K_SERVICE`가 있는 환경에서 실행하면 265/266: 합성 경계 HTTP 테스트가 `server.mjs`의 의도된 차단(`SYNTHETIC_PREVIEW_CONFIGURATION_DENIED`)에 막힌다. 클라우드 컨테이너에서 v0.5.8에 합성 `K_SERVICE` 값을 주고 같은 결과를 재현했다.
- 서버 가드와 환경 변수는 바꾸지 않았다. 테스트를 두 결과로 나눴다.
  - `[local-positive]` 기존 합성 IAP HTTP 검증. `K_SERVICE` 또는 `NODE_ENV=production`이 있으면 `not_applicable` 사유와 함께 건너뛴다.
  - `[managed-negative]` 관리형 신호가 있을 때 합성 경계 생성이 거부되고 일반 미리보기는 계속 생성되는지 확인. 관리형 환경에서는 같은 프로세스에서, 로컬에서는 신호를 **추가한** 자식 프로세스(`tools/managed-negative-probe.mjs`)에서 검사한다. 어떤 변수도 지우지 않는다.
- `tools/regression-acceptance.mjs` (`npm run test:acceptance[:sequential]`): 전체 회귀를 실행하고 환경 profile별로 독립 판정한다.
  - local: 실패 0, 건너뜀 0, local-positive 통과, managed-negative 통과.
  - managed: 실패 0, managed-negative 통과, 허용되는 건너뜀은 not_applicable local-positive뿐. 관리형 결과는 로컬 positive 증거로 쓰지 않는다.
  - 어느 결과도 실제 IAP·관리형 배포·운영 승인·실제 참여자 증거가 아니다.

## 2. 라운드 시간 기본값 — 트랙 B

- 기획 지시: 기본 60초, 관리자 변경 가능. 기존 코드: 핵심 게임·Firestore 15초, 미리보기·React 30초, 레거시 양식 15/30초가 첫 선택.
- `round-settings.mjs`(서버)와 `client/src/roundSettings.ts`(React) 단일 기준: 기본 60초, 허용 10~60초, 선택지 60/30/15초. 수동 마감 모드 유지. `round-settings.test.mjs`가 두 값과 레거시 양식 순서의 일치를 검사한다.

## 3. 공개 분포 소규모 보호 — 트랙 C

- 기존: 선택 3명 이상이면 3명 이상 항목만 부분 공개.
- 변경: 선택 10명 미만, 항목 2개 미만, 항목별 3명 미만, 패스 1~2명 중 하나라도 해당하면 분포 전체를 숨기고 제출 수만 표시(`discloseRoundAggregate`, 메모리·Firestore 저장소 공통). 강사·교육생·프로젝터가 같은 규칙을 받는다. 6명 미리보기 시연은 항상 비공개로 표시된다.
- 기존 테스트 5건의 기대값을 새 규칙으로 바꿨다(http, durable-load, firebase-emulator-adapter, firebase-count-path, preview-compat). 100명 부하 테스트는 분포 대신 제출 수 100으로 정확성을 확인한다.

## 4. 마감 경합 — 트랙 B

`round-disclosure.test.mjs`: 자동 마감과 강사 마감이 같은 시각에 겹쳐도 `closedAt`, 집계, revision이 한 번만 확정되고, 오래된 revision은 `STATE_CONFLICT`, 중복 마감은 `BAD_STATE`, 늦은 제출은 `ROUND_CLOSED`로 거부된다. 반대 순서도 검사.

## 5. 원칙·속성 고정 검사 — 트랙 A

`framework-reference.test.mjs`: 10원칙 코드·순서·영문명, 속성 수(3/4/4/8/3/4/4/4/2/4=40), 속성 코드와 한국어 명칭이 사용자 제공 색인과 정확히 일치. 역할 태그 4종, 실천지침 40개는 `educational_paraphrase`·`draft`, 5개 팩은 가상·초안. 차이: 데이터의 원칙 제목은 색인의 짧은 명칭(예: 개인 책임)이 아니라 사용자 제공 원칙 문장이다. 데이터는 바꾸지 않았다. 미승인 v4 archive는 저장소에 없고 재구성하지 않았다.

## 6. 실행 결과 (2027-01-02, 클라우드 Linux, Node v22.24.0, npm ci)

| 명령 | 결과 |
|---|---|
| v0.5.8 `npm test` (기준 재현) | 266/266 PASS |
| v0.5.8 `K_SERVICE=… npm test` | 265/266, 1 FAIL(의도된 차단) |
| `npm run build` / `npm run lint`(tsc 포함) | PASS / PASS |
| `npm test` | 277/277 PASS (3회 중 1회 React real mode 테스트가 병렬 부하 시간초과로 FAIL, 단독 및 이후 2회 전체 실행 PASS) |
| `node tools/regression-acceptance.mjs --sequential` | local: 277 pass, accepted |
| `K_SERVICE=… node tools/regression-acceptance.mjs --sequential` | managed: 276 pass, 1 not_applicable, accepted |
| `K_SERVICE=… npm test` | 276 pass, 1 skipped, 0 fail |

not_run: Firebase Auth/Firestore Emulator 통합(Java/Firebase CLI 미설치), 실제 브라우저 E2E, 실제 iPhone/Safari·Android/Chrome 로그인, QR 실물 판독, 별도 프로젝터 권한 실기, p95 실측, 물리 5~10→30→100명, AI Studio 재동기화.

## 7. 필요한 승인

실제 관리형 IAP·IAM·키·보존 정책, 실제 HTTPS 및 QR 발급, 콘텐츠 전문가 승인·발행, 스테이징 비용, 실기 파일럿. 승인 전 운영 NO-GO.
