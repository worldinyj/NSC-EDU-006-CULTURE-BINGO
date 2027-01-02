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

---

# v0.5.10-dev 추가 (2027-01-02)

## 프로젝터 별도 읽기 전용 권한 — 트랙 C·B
- 기존: 프로젝터 화면은 강사 브라우저의 강사 인증과 같은 상태를 썼다(같은 기기 전제).
- 추가(로컬 개발 서버 모드): 강사가 `POST /api/v1/sessions/:sid/projector`로 읽기 전용 프로젝터 토큰을 발급(세션당 최대 3개, 최대 4시간·세션 만료 중 이른 시각), `POST …/projector/revoke`로 모두 폐기.
- 프로젝터 토큰은 `GET /api/v1/projector/state`, 대기실에서만 `GET /api/v1/projector/qr`만 가능. 그 밖의 모든 API는 403.
- 프로젝터 상태(`projectorState`)는 허용 목록: 단계, 라운드 번호·상황·마감시각·제출 수, 공개 후 인정 행동·해설·소규모 보호 분포, 마감된 실천 요약. 참가자 이름·보드·접수·소유자/행위자 id·세션 id·실제 라운드 id·토큰 없음. 참가코드와 참가 URL은 대기실에서만.
- 화면: 강사 화면에 "프로젝터 전용 화면" 카드(링크 만들기·끊기). 프로젝터 기기는 `/projector#pt=…`를 열면 토큰을 sessionStorage로 옮기고 주소창에서 지운 뒤 읽기 전용 화면을 표시. 폐기·만료 시 "프로젝터 링크가 끝났어요".
- 미리보기(AI Studio)·Firebase 에뮬레이터 모드에는 아직 적용하지 않았다. 미리보기는 한 합성 사용자의 가상 역할 화면이며, AI Studio 내장 미리보기에서는 URL 조각(#)이 사라질 수 있다.

## QR 여백
- 새 자동 검사에서 PNG가 240px 고정 폭 때문에 왼쪽 여백 3.99모듈로 판정됐다. 모듈당 정수 픽셀이 되도록 폭을 정해(예: 259·264px) 네 변 모두 정확히 4모듈로 고쳤다. SVG는 원래 정확히 4모듈.

## 확인만 한 항목
- 지난 라운드 접수 증거 없음 → "이전 라운드의 접수 여부는 이 화면에서 확인할 수 없습니다." 표시는 v0.5.7에 이미 구현·테스트됨.
- 실제 브라우저 E2E: 이 클라우드 환경에 브라우저가 없고 다운로드가 막혀 not_run.

## 실행 결과
build PASS, lint(tsc) PASS, `npm test` 281/281, 인수 실행기 local 281 pass accepted, `K_SERVICE` managed 280 pass + 1 not_applicable accepted.

---

# v0.5.11-dev 추가 (2027-01-02)

## Firebase(Firestore) 모드 프로젝터 권한
- 강사(허용 목록에 있는 Firebase 로그인)가 `POST /api/v1/sessions/:sid/projector`로 발급, `…/projector/revoke`로 폐기. 다른 강사·교육생은 403.
- 토큰 원문은 저장하지 않고 SHA-256 해시를 문서 id로 `projectorCapabilities/{hash}`에 서버 전용으로 저장(세션 id, 소유자 uid, 생성·만료·폐기 시각). Firestore 규칙은 기존 deny-all 그대로라 브라우저는 읽을 수 없다.
- 서버 인스턴스가 여러 대여도 같은 Firestore를 보므로 한 인스턴스에서 발급·폐기한 것이 다른 인스턴스에 바로 적용된다.
- 프로젝터 토큰은 Firebase ID 토큰이 아니어서 다른 API는 401, Firebase 토큰으로는 프로젝터 API가 401.
- 상태 허용 목록은 로컬 모드와 같다. 강사 화면의 프로젝터 링크 카드가 Firebase 모드에서도 보인다.
- 검증은 메모리 Firestore 대역(test-firestore-double.mjs)으로만 했다. 실제 Firestore Emulator·규칙 엔진 실행은 not_run(이 환경에 Firebase CLI·Java 없음).

## 강사 링크 카드 UI 테스트
React(happy-dom) + 실제 로컬 HTTP 서버: 로그인 → 세션 생성 → 링크 만들기(`/projector#pt=…`, 라벨 있는 입력칸) → 그 토큰으로 프로젝터 상태 200 → 모든 요청 주소에 토큰이 없음 → 링크 끊기 → 401.

## 실행 결과
build PASS, lint(tsc) PASS, `npm test` 283/283, 인수 실행기 local 283 accepted, `K_SERVICE` managed 282 pass + 1 not_applicable accepted.

---

# v0.5.12-dev 추가 (2027-01-02)

## 프로젝터 6자리 연결 코드
- 강사가 프로젝터 링크를 만들면 6자리 연결 코드도 함께 나온다. 프로젝터 기기에서 `/projector`를 열고 코드를 입력하면 읽기 전용 프로젝터 토큰으로 바뀐다. 긴 링크를 옮기지 않아도 되고, 링크의 `#` 뒷부분이 사라지는 AI Studio 내장 미리보기에서도 쓸 수 있다.
- 코드: 1회용, 10분 유효, 같은 세션에서 새 코드를 만들면 이전 미사용 코드는 무효, 링크 끊기 시 대기 중 코드도 무효, 주소별 분당 10회까지만 시도.
- 로컬 모드: 서버 메모리. Firebase 모드: `projectorPairs/{sha256(code)}` 서버 전용 문서(원문 코드 미저장), 트랜잭션으로 한 번만 사용, 서버 여러 대 공유.
- 미리보기 모드(AI Studio 시연): `/api/v1/preview/sessions/:sid/projector`로 발급, `/api/v1/preview/projector/pair`로 연결, `/api/v1/preview/projector/state`는 가상 참여자 이름 없이 DEMO00과 공개 허용 정보만. 합성 IAP 경계 모드에서는 같은 합성 subject만 연결. 로그아웃·끊기로 종료.
- 화면: 강사 카드에 연결 코드 표시, 프로젝터 대기 화면에 라벨 있는 6자리 입력칸.

## 실행 결과
build PASS, lint(tsc) PASS, `npm test` 287/287, 인수 실행기 local 287 accepted, `K_SERVICE` managed 286 pass + 1 not_applicable accepted. 실제 Firestore Emulator·실기 브라우저는 not_run.

---

# v0.5.13-dev 실제 Chrome 점검 (2027-01-02)

- 환경: 사용자 Windows PC의 Chrome(Claude in Chrome), AI Studio 기존 앱 비공개 미리보기(v0.5.12, 48e2fa4).
- 강사 탭: 모의 데이터 미리보기 시작 → "프로젝터 링크 만들기" → 6자리 연결 코드 표시 확인.
- 별도 탭: 미리보기 앱 주소의 `/projector`를 직접 열고 코드 입력 → 읽기 전용 프로젝터 대기실(PREVIEW DEMO, DEMO00, 참가 6명, 가상 참여자 이름 없음) 표시.
- 강사 탭에서 게임 시작 → 프로젝터 탭에 ROUND 1/8, 상황 문장, 타이머(60초 기본에서 카운트다운), 0/6 응답만 표시되고 정답·분포는 없음.
- 발견: 연결 코드 칸의 `autocomplete="one-time-code"` 때문에 브라우저 확장(비밀번호 관리자류) 오버레이가 떠서 입력을 가렸다. 로그인 코드가 아니므로 `autocomplete="off"`로 바꾸고 테스트를 추가했다.
- 실제 휴대폰·물리 프로젝터·교육장망은 여전히 not_run.

---

# v0.5.14-dev 실제 Firebase Emulator 점검 (2027-01-02)

- 환경: 클라우드 작업 공간, OpenJDK 21.0.13, firebase-tools 15.39.0(작업 공간 전용 설치, 저장소 의존성 아님; 16.x는 Java 25 이상 요구), 프로젝트 ID `demo-nsc-edu-006`, 합성 계정만 사용.
- 실제 Auth + Firestore Emulator 통합 9/9 통과: auth, full, timed-deadline, multi-instance, classroom-rehearsal, poll-load, load(100명), client SDK, projector(신규).
- 처음 돌렸을 때 5개 통합 테스트가 실패했다. 원인은 코드가 아니라 기대값이었다. 모두가 같은 칸(B01)을 고르는 시나리오라 v0.5.9 소규모 보호 규칙(항목 2개 이상, 항목별 3명 이상)에 따라 분포가 비공개가 되는데, 테스트가 이전처럼 `counts.B01`을 기대했다. 기대값을 `privacySuppressed: true`, `counts` 없음으로 바꿨다. 이 파일들은 `npm test` 대상이 아니라서 v0.5.9~v0.5.13 회귀에서 드러나지 않았다.
- 신규 `firebase-projector-emulator.integration.mjs`(`npm run test:projector-emulator`): 실제 Firestore에 토큰·코드가 SHA-256 해시로만 저장되는지, 서버 두 대가 같은 코드를 동시에 쓰면 정확히 1번만 성공하는지, 읽기 전용 범위, 공개 전 정답·분포 미노출, 해지 후 두 토큰과 대기 코드 무효, 10분 만료를 확인한다.
- 헤드리스 브라우저 E2E: not_run. Playwright 패키지는 설치했지만 이 환경이 Chromium 내려받기를 막고 있고 미리 설치된 브라우저도 없다. 대신 v0.5.13에서 사용자 Chrome으로 AI Studio 미리보기를 직접 확인했다.

---

# v0.5.15-dev GitHub Actions CI (2027-01-02)

- `.github/workflows/culture-bingo-ci.yml`: `dev/**` 브랜치 푸시와 수동 실행에만 동작한다. 토큰 권한은 `contents: read`이고 비밀값·배포·게시 단계는 없다.
  - unit: build, lint, `npm test`, 인수 검사(local, 합성 K_SERVICE managed).
  - emulator: Java 21 + firebase-tools 15.39.0(`--no-save`), `demo-nsc-edu-006`로 Emulator 통합 9개.
  - browser-e2e: Playwright 1.66.1 Chromium(`--no-save`)으로 `e2e/classroom.e2e.mjs`. 스크린샷은 CI 아티팩트 `e2e-screenshots`로 올린다.
- `e2e/classroom.e2e.mjs`(`npm run test:e2e`): 로컬 모드, 실행마다 새로 만든 일회용 강사 키. 강사 1명(1280×900), 참가자 3명(390×844 휴대폰 크기, `/join?code=` 주소로 입장), 프로젝터 1대(1920×1080, 6자리 코드로 연결)를 서로 다른 브라우저 컨텍스트로 띄운다. QR 이미지가 실제로 그려지는지, 코드 칸 자동완성 꺼짐, 시작 후 참가코드 숨김, 제출 중·마감 후 공개 전 정답 미노출, 공개 후 표시, 링크 끊기 후 프로젝터 종료, 페이지 오류 없음(링크를 끊은 뒤 프로젝터가 받는 401 한 건만 예상된 동작으로 허용)을 확인한다.
- 첫 CI 결과: 서버 가드가 `LOCAL_DEMO=1` 없는 실행을 막아 E2E가 시작하지 않았다(가드 정상). 두 번째는 링크 끊기 뒤 예상된 401을 오류로 잡았다. 둘 다 테스트 쪽을 고쳐 세 번째 실행(5082c9e)에서 unit·emulator·browser-e2e 모두 통과했다.
- 여전히 not_run: 실제 휴대폰, 물리 프로젝터, 교육장망, 파일럿.

---

# v0.5.16-dev 브라우저 점검 확장 (2027-01-02)

- `e2e/phone-reconnect.e2e.mjs`: 360×640·390×844 휴대폰(터치, 2배 해상도)에서 참가 화면·대기·라운드·제출·공개 단계마다 가로 스크롤 없음과 버튼·칸·입력란 44×44px 이상을 확인한다. 라운드 중 새로고침 전후 판 순서가 같고, 제출 전 새로고침 뒤에도 제출되며, 제출 후 새로고침 뒤에도 "접수됨"과 재제출 차단이 유지된다. 4초 오프라인 뒤 다시 연결되어 제출된다.
- `e2e/preview.e2e.mjs`: AI Studio와 같은 모의 미리보기(`PREVIEW_DEMO_MODE=1`)에서 강사 시작 → 프로젝터 링크 → 별도 브라우저 프로젝터가 6자리 코드로 연결 → 모의 참여자 5명 응답 → 같은 창 참가자 전환 후 제출 → 마감(정답 비공개 유지) → 공개 후 프로젝터에 해설 표시.
- CI 첫 실행(c73c644): 브라우저 3개 모두 통과, 휴대폰 화면 문제 0건. unit 작업의 관리형 인수에서 `candidate-revision-http.test.mjs` 1건이 실패했지만 로컬 5회 반복·다음 CI 실행(cc51aca)에서는 통과했다. 간헐 실패로 기록하고, 다음에 재발하면 원인을 볼 수 있게 인수 결과에 실패 메시지(`detail`)를 남기도록 했다.
- 직접 점검용 `docs/PHONE_CHECK.md`(H1~H10)를 추가했다. 실제 기기·큰 글씨 설정처럼 자동 점검이 대신할 수 없는 부분만 남겼다.
- 비용 원칙(운영 책임자, Jan 2): 비용이 드는 배포는 완성도가 거의 올라온 뒤 따로 확인받아 한다. AI Studio 동기화도 큰 단계가 끝날 때만 한다. 이번 변경은 테스트·문서뿐이라 AI Studio에는 아직 반영하지 않았다(앱은 v0.5.15, c7e99da).

---

# v0.5.17-dev 접근성·20명 브라우저 점검 (2027-01-02)

- `e2e/accessibility.e2e.mjs`: 강사(로그인·설정·대기실·공개), 참가자(대기·라운드·공개), 프로젝터(대기실·라운드·공개) 9개 화면에서 `lang="ko"`, 버튼·입력란·탭의 접근 가능한 이름, 이미지 alt, 글자 대비 WCAG AA(일반 4.5:1, 큰 글씨 3:1)를 확인한다. 참가자 한 명은 마우스 없이 Tab·Enter만으로 코드 입력 → 참가 → 칸 선택 → 제출하고, 각 단계에서 초점 표시가 보이는지 확인한다. 프로젝터는 1920×1080에서 보이는 글자가 모두 18px 이상인지 확인한다.
- 발견·수정: 프로젝터의 "CULTURE BINGO / CLASSROOM"·"ROUND n / m" 머리글이 12px, "현재 참가 인원" 줄이 14px였다. 교실 뒤에서 읽기 어려워 1080p에서 22px·24px로 키웠다(`styles.css` 끝 블록). 대비·이름표·키보드 이동은 처음부터 문제 0건.
- `e2e/classroom-20.e2e.mjs`: 참가자 20명이 각자 다른 브라우저(휴대폰 크기)로 5명씩 입장해 한 라운드에 답한다. CI 실측(aa9fb4f): 라운드 화면 표시 p95 1,845ms, 제출 p95 105ms·최대 133ms. 20명이 3개 칸에 나눠 답해 공개 분포가 보이는지(소규모 보호 기준 충족)도 확인한다.
- CI(aa9fb4f): unit·emulator·browser-e2e(5개 파일) 모두 통과.

---

# v0.5.18-dev 상용 수준 품질 보강 (2027-01-02)

- 입력 내성: `api-robustness.test.mjs` — POST 9개 경로에 깨진·악의적 입력 33가지, 이상한 GET 경로, 잘못된 토큰. 모두 JSON 오류가 있는 4xx, 500 0건, 스택·파일 경로 노출 0건, 프로토타입 오염 없음, 이후 세션 정상.
- 보안 헤더: 모든 응답에 Referrer-Policy(no-referrer; 참가 링크의 코드가 다른 사이트로 새지 않게), Permissions-Policy 추가. 테스트로 고정.
- CI: `npm audit --audit-level=high`(0건), CodeQL security-extended(결과는 보안 탭에 올리지 않고 요약만). CodeQL 주의 3건(파일 크기 확인과 읽기 사이 경쟁)을 같은 파일 디스크립터로 읽도록 고쳤다.
- WebKit(Safari 엔진): 교실·휴대폰·미리보기 E2E를 WebKit에서도 실행, 통과. 움직임 줄이기 설정에서 애니메이션·전환 0.05초 초과 없음.
- 장시간 안정성: `tools/soak.mjs`(`npm run test:soak`, 기본 30분). 5분 실행 301개 수업·184만 요청, 오류 0, p95 11.3ms, 힙 28MB 안팎 유지. 20초 판은 `npm test`에 포함.
- soak에서 찾은 실제 문제와 수정:
  - 끝나거나 취소된 세션이 만료(4시간)까지 동시 세션 20개 자리를 차지해, 짧은 수업을 연달아 하면 21번째 수업부터 만들 수 없었다. 이제 진행 중 세션만 세고, 끝난 세션은 20개를 넘으면 오래된 것부터 정리한다(`session-capacity.test.mjs`).
  - QR로 열린 참가 화면에서 서버 설정 확인이 끝나기 전에 "참여하기"를 누르면 "인증 설정을 확인한 후 다시 시도해 주세요"가 떴다(CI 20명 점검에서 재현). 이제 확인이 끝날 때까지 기다렸다가 참가한다(React 테스트, 수정 전 실패·후 통과 확인).
  - 게임 시작 뒤에도 강사 화면에 QR·참가코드가 남아 있었지만 실제로는 입장이 막혀 혼란스러웠다. 시작 뒤에는 "참가 마감"과 현재 인원만 보여 준다.
- 버전 표시를 v0.5.3-dev에서 v0.5.18-dev로 바로잡았다.
- 문서: `docs/FACILITATOR_GUIDE.md`(강사 진행 안내서), `docs/OPERATIONS_READINESS.md`(운영 전환 준비표, 아무것도 실행하지 않음), `docs/PHONE_CHECK.md`에 VoiceOver 점검 H11~H13 추가. PRD·TRD 끝에 코드와 다른 옛 설명 정정 절 추가.
- 진척도는 그대로다. 남은 P0 8개(CNT-05, API-02, API-08, UI-10, QA-05, QA-06, DEP-02, DEP-04)는 모두 전문가 승인, 보존 정책 결정, 스크린리더·실기기 확인, 스테이징·파일럿이 있어야 올라간다. 항목별로 누가 무엇을 해야 하는지는 `docs/OPERATIONS_READINESS.md` 표에 있다.

---

# v0.5.19-dev 보존 정책 반영·콘텐츠 초안 확대 (2027-01-02)

- 운영 책임자가 크리티컬하지 않은 결정은 권장안대로 반영하라고 해서, 보존 기간 초안(접근 24시간·참여 기록 7일·익명 집계 기본 꺼짐, 최대 90일)을 개발 기본값으로 반영했다. 나중에 바꿀 수 있다. 실제 DB에서 돌리는 것은 스테이징 결정과 함께 따로 승인받는다.
- `retention-apply.mjs`: Emulator 전용 정리 작업(`--dry-run` 기본, `--apply`일 때만 삭제). 자식 문서 → 세션 → 참가코드 순, 재사용된 코드는 유지, 버려진 세션도 7일 뒤 정리, 프로젝터 연결 기록 정리, 출력은 개수만. 종료·취소 시각(`finishedAt`/`cancelledAt`)을 새로 기록해 7일 기준으로 쓴다. 실제 Emulator 통합 5/5, 미리보기 점검 12/12, 두 번째 실행 삭제 0건. 남은 일: 접근 차단을 "수업 종료 후 24시간"으로 바꾸는 것(현재 생성 후 4시간, 더 엄격함).
- 콘텐츠 초안 v4(`content-drafts/v4/`): 기존 5팩은 그대로 두고 가상 초안 7팩(작업 전 점검, 교대·인수인계, 협력사·신규 직원, 관리자·리더십, 보고·질문, 변화 관리, 회의·의사결정)을 추가했다. 타일 63·라운드 56, 10원칙·40속성 모두 포함. 저장소의 검증기를 모두 통과하고, 금지어 검사(운전·설정값·설비·실제 발전소 이름 등) 0건. 활성화·게시·승인되지 않았고 앱은 여전히 기존 5팩만 읽는다. 전문가 워크시트 생성기는 5팩 고정이라 v4를 거부한다(가드를 우회하지 않음).
- 접근성 트리 점검: 선택한 칸이 "눌림" 상태의 이름 있는 버튼으로, 접수 안내가 상태 영역으로 전달되는지 CI에서 확인한다.
