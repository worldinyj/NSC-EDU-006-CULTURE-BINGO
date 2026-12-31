# NSC-EDU-006 CULTURE BINGO — v0.3.0-dev 로컬 에뮬레이터 통합 보고서

작성 기준: `docs/FIREBASE_EMULATOR_CHECKLIST.md`, `FIREBASE_INTEGRATION.md`, `docs/TRD.md`
상태: **로컬 에뮬레이터 어댑터 구현 완료 · Auth 에뮬레이터 실기 통과 · Firestore 에뮬레이터(JVM) 미설치로 별도 환경 검증 필요**
제약 준수: 실제 Firebase/GCP 프로젝트 생성·로그인·프로비저닝·유료 설정·외부 배포·GitHub push/`main` 변경·React/TS 전환 미수행.

---

## 1. 변경·추가 파일 목록

| 파일 | 구분 | 주요 내용 |
|---|---|---|
| `firebase-emulator-guard.mjs` | 신규 | Fail-closed 에뮬레이터 가드: `FIREBASE_EMULATOR_MODE=1` 명시 필수, `demo-*` 프로젝트 ID 강제, `127.0.0.1`/`localhost`/`[::1]` 루프백 주소 강제, `GOOGLE_APPLICATION_CREDENTIALS`·`FIREBASE_SERVICE_ACCOUNT`·비-demo `FIREBASE_CONFIG` 존재 시 기동 거부. |
| `firebase-auth-adapter.mjs` | 신규 | 서버 측 `firebase-admin/auth` `verifyIdToken(token, checkRevoked)` 검증기. 클라이언트 전달 `uid`/`role` 불신, 익명 사용자(`anonymous`) 강사 승격 차단, 서버 `instructorAllowlist/{uid}` 기반 `host`/`guest` 역할 결정. |
| `firestore-repository.mjs` | 신규 | TRD 제3장 컬렉션(`instructorAllowlist`, `joinCodes`, `sessions`, `sessions/{sid}/private/content`, `participants`, `rounds`, `submissions/{uid}`, `results/aggregate`, `practice`, `events`) 기반 Firestore Admin SDK 트랜잭션 어댑터. 팩 스냅샷 동결, 1인 1제출 불변성, 제출 시 세션 문서 미갱신(핫스팟 방지), 서버 시각 마감, 공개 전 정답 비노출, 3명 미만 분포·빙고 수 비공개 유지. |
| `server.mjs` | 수정 | 기본 로컬 데모(`LOCAL_DEMO=1`) 및 비공개 데모 미리보기(`PREVIEW_DEMO_MODE=1`) 독립 실행 유지. 명시적 `FIREBASE_EMULATOR_MODE=1`(또는 `emulatorAdapter` 주입)일 때만 Firebase 에뮬레이터 모드 활성화(`/api/v1/auth/*` 로컬 토큰 발급 차단 `409`). |
| `.env.example` | 수정 | `FIREBASE_EMULATOR_MODE=`, `FIREBASE_PROJECT_ID=`, `FIREBASE_AUTH_EMULATOR_HOST=`, `FIRESTORE_EMULATOR_HOST=` 변수명 추가(비밀값 미기재). |
| `package.json` | 수정 | `firebase-admin` 의존성 추가, `build`/`lint` 문법 검사 대상 확장, `test:auth-emulator` 및 `test:emulator` 스크립트 추가. |
| `bun.lock` | 갱신 | `firebase-admin` 설치에 따라 기존 잠금파일 보존·갱신. |
| `test-firestore-double.mjs` | 신규 | JVM 미설치 환경에서 어댑터 계약·트랜잭션 read-before-write 규칙을 검증하기 위한 인메모리 테스트 더블(실제 Firestore 에뮬레이터 대체 불가 명시). |
| `firebase-emulator-adapter.test.mjs` | 신규 | Fail-closed 가드 검증 및 인메모리 Firestore 더블 기반 계약 테스트 2건(RBAC, 팩 동결, 20명 동시 참가/제출, 중복·멱등성, 서버 마감, 서버 재시작 복구, 3명 미만 비공개). |
| `firebase-auth-emulator.integration.mjs` | 신규 | **실제 Firebase Auth 에뮬레이터(`127.0.0.1:9099`, `demo-nsc-edu-006`)** 실기 통합 테스트(실제 ID Token 검증, 익명/미등록/타 강사 차단, 토큰 폐기 `revokeRefreshTokens` 후 `401`). |
| `firebase-full-emulator.integration.mjs` | 신규 | Java 21+ 보유 개발자 PC에서 **실제 Auth + Firestore 에뮬레이터(`127.0.0.1:9099`, `127.0.0.1:8080`)** 및 `firestore.rules` 직통 차단(`403`)까지 일괄 검증하는 풀 통합 테스트. |

---

## 2. 잠금파일(`bun.lock`) 및 패키지 보안 감사 결과

- 잠금파일: `bun.lock` 보존 및 `firebase-admin` 추가 반영(`package-lock.json` 없음).
- 실행 도구: `bun audit` (`bun v1.4.5`).
  - `firebase-admin` 설치 전: `bun audit` → `No vulnerabilities found (checked 30 packages)`
  - `firebase-admin` 설치 후: `bun audit` → `No vulnerabilities found (checked 145 packages)`
- 발견된 취약점: **0건** (실제 `bun audit` 명령 출력 기준).

---

## 3. 테스트 명령 및 실측 결과 (실기 vs 모의 명확 구분)

| 명령 | 검증 범위 | 결과 | 비고 |
|---|---|---|---|
| `npm test` | 기존 15개 테스트 전원 + 신규 어댑터/가드 테스트 2건 | **17/17 통과** | 기존 15개 테스트 무수정 보존. 신규 어댑터 테스트 1건은 `InMemoryFirestoreDouble` 기반 **계약 검증**이며 실제 Firestore 에뮬레이터 실행이 아님. |
| `npm run test:auth-emulator` | **실제 Firebase Auth 에뮬레이터**(`firebase-tools 15.39.0`, `127.0.0.1:9099`, `demo-nsc-edu-006`) + `firebase-admin/auth` 실기 검증 | **1/1 통과** | 실제 익명/이메일 에뮬레이터 ID Token 발급·`verifyIdToken(token, true)` 검증·위조 토큰 `401`·allowlist/익명/소유권 `403`·`revokeRefreshTokens` 후 `401` 실기 확인. (Firestore 계층은 JVM 부재로 더블 사용) |
| `npm run test:emulator` | 실제 Auth + **Firestore 에뮬레이터**(`127.0.0.1:9099`, `127.0.0.1:8080`) + `firestore.rules` 검증 | **실행 불가 (환경 제약)** | 실제 오류: `Error: Could not spawn java -version. Please make sure Java is installed and on your system PATH.` (컨테이너에 JDK/JRE 미설치) |
| `npm run build` / `npm run lint` | 전체 서버/어댑터/클라이언트 JS 문법 검사 | **통과** | 모든 `.mjs`/`app.js` 구문 정상. |
| `bun audit` | `bun.lock` 기반 145개 패키지 보안 감사 | **통과 (0 vulnerabilities)** | 실측 출력 확인. |
| 비공개 미리보기 서버(`0.0.0.0:3000`) 회귀 검증 | `npm run dev` (`PREVIEW_DEMO_MODE=1`) 독립 동작 및 격리 | **통과** | 기존 미리보기 모드(`DEMO00`, 외부 `joinUrl`/QR 비활성, 실제 `/api/v1/*` 분리) 영향 없음. |

---

## 4. 미검증 사항 및 후속 실행 방법

1. **실제 Firestore 에뮬레이터 및 `firestore.rules` 엔진 실기 검증 (미검증 — Java 미설치)**:
   - 본 AI Studio 컨테이너에는 `java` 바이너리가 없어 Firestore 에뮬레이터를 기동할 수 없음.
   - Java 21+ 및 Firebase CLI가 설치된 로컬 개발자 PC에서 아래 명령으로 즉시 실행 가능:
     ```bash
     npm run test:emulator
     # 실행 내용: firebase emulators:exec --only auth,firestore --project demo-nsc-edu-006 "node --test firebase-full-emulator.integration.mjs"
     ```
2. **Firestore 에뮬레이터 100명 동시 트랜잭션 부하 및 P95 지연 측정 (미검증)**:
   - Java 보유 환경에서 `firebase-full-emulator.integration.mjs` 통과 후 100명 병렬 HTTP 제출 부하 테스트로 확장 예정.
3. **클라이언트 Firebase Web SDK 로그인/익명 인증 UI 및 React + TypeScript 전환 (이번 범위 외)**:
   - 현재 브라우저는 기존 로컬 데모 / 비공개 미리보기 UI를 유지하며, React/TS 전환 단계에서 Firebase Web SDK(`signInAnonymously`, 강사 로그인)와 연결 예정.
4. **실제 Firebase/GCP 프로젝트 연결 및 운영 배포 (미수행 — 별도 승인 필요)**.
