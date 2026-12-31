# NSC-EDU-006 CULTURE BINGO · React + TypeScript Frontend Migration (`v0.4.0-dev`)

- **기준 베이스라인**: `v0.3.2-dev` (GitHub `dev/client-auth-v0.3.2`, commit `4c81c808568335e70b2f27d761075b19beacfeba`)
- **목표 버전**: `v0.4.0-dev` (비운영 개발용 · 로컬 세션 및 비공개 모의 미리보기 전용)
- **범위**: 기존 검증된 Node 백엔드(`server.mjs`, `game.mjs`, `firestore-repository.mjs`, `firebase-auth-adapter.mjs`, `firebase-emulator-guard.mjs`, `qr-encoder.mjs`, `snapshot-store.mjs`)와 보안 경계를 그대로 보존하면서 프론트엔드만 React + TypeScript로 전환

---

## 1. 기존 `app.js` ↔ React + TypeScript 대응표

### A. 화면(Screen) 및 컴포넌트 대응

| 기존 `app.js` 렌더 함수 | 신규 React + TypeScript 모듈 | 핵심 역할 및 보안 경계 |
| --- | --- | --- |
| `index.html` 상단 헤더 + 역할 탭 | `client/src/components/AppHeader.tsx` | 브랜드 3×3 심볼, `v0.4.0-dev · 비운영 개발용` 표시, `role="tablist"` 역할 전환 탭(`교육생 입장` / `강사 화면` / `프로젝터`) |
| `previewBanner()` | `client/src/components/PreviewBanner.tsx` | 비공개 모의 미리보기 전용 안내, `새 모의 세션` / `미리보기 종료` |
| `previewEntryCard()` | `client/src/components/PreviewEntryCard.tsx` | `previewDemoAvailable === true`일 때만 노출되는 6명 모의 전용 시작 카드 |
| `pbar()` + `timeLabel()` | `client/src/components/RoundProgress.tsx` + `client/src/hooks/useServerClock.ts` | 서버 오프셋(`serverNow - Date.now()`) 기반 250ms 카운트다운, `tabular-nums`, 5초 이하 마감 임박 텍스트/시각 병행 표기 |
| `scenario()` | `client/src/components/ScenarioCard.tsx` | 고대비 다크틸(`#174b40`) 가상 사례 카드 |
| `board()` | `client/src/components/BingoBoard.tsx` | 모바일 중심 3×3 접근성 보드(`role="group"`, `aria-pressed`, `완료 ✓` / `관련 행동` / `접수됨` / `선택됨` 이중 표기) |
| `feedback()` | `client/src/components/RevealFeedback.tsx` | 서버 `state.round.reveal`이 `ROUND_REVEALED`/`FINISHED`에 전달된 경우에만 렌더링 (공개 전 정답 비노출 강제) |
| `qrCard()` + `ensureQR()` | `client/src/components/QrJoinCard.tsx` + `client/src/hooks/useQrObjectUrl.ts` | `previewOnly`일 때 QR 요청/외부 URL 전면 차단(`DEMO00`), 실모드에서 강사 Bearer 인증 Blob fetch + `AbortController` + `URL.revokeObjectURL` 정리 |
| `entryPlayer()` + `player()` | `client/src/components/PlayerScreen.tsx` | 6자리 숫자 참가코드 입장(이름/개인정보 수집 없음), 대기실, 라운드 진행, 제출 불변성, 결과 및 개인 실천 선택 |
| `login()` + `create()` + `createPreview()` + `host()` + `commands()` + `aggregate()` | `client/src/components/HostScreen.tsx` | 로컬 `HOST_KEY` / 에뮬레이터 이메일·비밀번호 로그인 분리, 세션 생성·재개, 실시간 참가/접수/진행 집계, 응답률 바, 5명 모의 응답, 소수 응답 비공개 집계, 2단계 취소 확인 |
| `projector()` | `client/src/components/ProjectorScreen.tsx` | 대형 강의실 고대비 다크틸(`#102d28`) 표출, 응답 비율 막대, 공개 행동/해설 강조 |
| `V.innerHTML` + 전역 클릭/제출 리스너 | `client/src/App.tsx` + `client/src/main.tsx` | 최상위 상태 결합, 에러/재접속 배너(`role="alert"`), `#root` 마운트 |

### B. 상태(State) 및 이벤트(Event) 대응

| 기존 `app.js` 전역 상태/함수 | 신규 React 모듈/훅 | 개선된 안전성 |
| --- | --- | --- |
| `api()`, `previewApi()`, `probeRuntime()` | `client/src/api/transport.ts`, `client/src/types/api.ts` | 요청/응답 DTO 엄격 타입화, `AbortSignal` 지원, `/api/v1`과 `/api/v1/preview` 완전 분리 |
| `getToken()`, `bearer()`, `clearAuth()`, `firebaseClient` | `client/src/api/auth.ts` → `client/firebase-auth.ts` 재사용 | `guest`(익명)와 `host`(이메일/비밀번호) Firebase Auth 인스턴스 분리 유지, ID Token은 `Authorization: Bearer` 헤더로만 전달, 에뮬레이터 loopback/`demo-*` 가드 그대로 유지 |
| `viewEpoch`, `polling`, `busy`, `incoming()`, `refresh()`, `switchRole()` | `client/src/hooks/useCultureBingo.ts` | `viewEpochRef` + `AbortController`로 역할 전환·변이 요청 시 진행 중 폴링 즉시 취소(과거 응답 역전 차단), `busyRef` 중복 제출 방지, 네트워크 오류 시 동일 `idempotencyKey` 보존 재확인(`접수 재확인`) |
| `document.addEventListener('click' / 'submit')` | 각 화면 컴포넌트의 명시적 React 핸들러 | 이벤트 위임 충돌 제거, 키보드/스크린리더 호환 버튼·폼 제어 |

---

## 2. 보안 경계 및 비변경(보존) 원칙 확인

1. **백엔드 핵심 로직 비변경**: `game.mjs`, `firestore-repository.mjs`, `firebase-auth-adapter.mjs`, `firebase-emulator-guard.mjs`, `firestore.rules`, `qr-encoder.mjs`, `snapshot-store.mjs`, `client/firebase-auth.ts`, `app.js`는 그대로 보존했습니다.
2. **정적 파일 화이트리스트 및 CSP 유지 (`server.mjs`)**:
   - `staticFiles`에 컴파일된 번들 `/client/app.js` (`dist/app.js`)와 로컬 개발용 레거시 폴백 `/legacy` (`legacy.html`)만 정확히 추가했습니다.
   - `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, 엄격한 `frame-ancestors` 정규식 검증을 유지하며, `index.html`에 인라인 스크립트를 두지 않았습니다.
   - `/content-bundle.json`, `/server.mjs`, `/game.mjs`, `/client/src/App.tsx`, `/client/firebase-auth.ts`, `/dist/app.js`, `/package.json` 모두 `404`로 차단됩니다.
3. **정답·콘텐츠 비노출**: 프론트엔드(`client/src/**`)는 `content-bundle.json`이나 `acceptedTileIds`를 import하지 않으며, 서버가 `ROUND_REVEALED`/`FINISHED`에서 반환한 `round.reveal`만 표출합니다.
4. **모의 미리보기와 실모드 격리**: 모의 모드(`PREVIEW_DEMO_MODE=1`)에서는 가상 참여자 6명(체험자 1 + 모의 5), 코드 `DEMO00`으로 동작하며 외부 참가 URL·QR 발급, 실제 참여자 수집 및 영구 저장을 차단합니다.
5. **로컬 레거시 폴백 보존**: 기존 `app.js`와 `client-render.test.mjs`를 보존했으며, 로컬 개발 중 비교가 필요하면 `/legacy` 경로로 기존 바닐라 화면을 확인할 수 있습니다. 기본 경로(`/`, `/join`, `/host`, `/projector`)는 모두 새 React + TypeScript UI를 렌더링합니다.

---

## 3. 변경 및 추가 파일 목록

### 신규 추가
- `client/src/types/api.ts` — API DTO 및 순수 상태·카운트다운 유틸리티
- `client/src/api/transport.ts` — `AbortSignal` 지원 타입화 HTTP transport (`api` / `previewApi` / `fetchQrBlob`)
- `client/src/api/auth.ts` — `client/firebase-auth.ts` 재사용 및 `guest`/`host` 인증 분리 컨트롤러
- `client/src/hooks/useServerClock.ts` — 서버 오프셋 기반 카운트다운 훅
- `client/src/hooks/useQrObjectUrl.ts` — 강사 인증 QR Blob 조회 및 `URL.revokeObjectURL` 정리 훅
- `client/src/hooks/useCultureBingo.ts` — 서버 권위 상태·폴링·역할 전환·중복 방지 훅
- `client/src/components/AppHeader.tsx`
- `client/src/components/PreviewBanner.tsx`
- `client/src/components/PreviewEntryCard.tsx`
- `client/src/components/RoundProgress.tsx`
- `client/src/components/ScenarioCard.tsx`
- `client/src/components/BingoBoard.tsx`
- `client/src/components/RevealFeedback.tsx`
- `client/src/components/QrJoinCard.tsx`
- `client/src/components/PlayerScreen.tsx`
- `client/src/components/HostScreen.tsx`
- `client/src/components/ProjectorScreen.tsx`
- `client/src/App.tsx`
- `client/src/main.tsx`
- `legacy.html` — 로컬 개발용 레거시 폴백 HTML (`/legacy`)
- `react-ui.test.mjs` — 신규 React UI 직접 검증 테스트 7건 (`happy-dom` + `react-dom/client`)
- `docs/REACT_MIGRATION_v0.4.0-dev.md` — 본 마이그레이션 문서

### 수정
- `package.json` — 버전 `0.4.0-dev`, 명시적 핀 버전(`react@19.3.1`, `react-dom@19.3.1`, `@types/react@19.3.4`, `@types/react-dom@19.3.0`, `happy-dom@21.0.4`), `build:client` 및 `lint`(`tsc -p client/tsconfig.json`) 스크립트 갱신
- `package-lock.json`, `bun.lock` — 핀 버전 기준 잠금파일 동기화
- `client/tsconfig.json` — `"jsx": "react-jsx"` 및 `src/**/*.ts(x)` 포함
- `index.html` — React 번들(`/client/app.js`) 마운트 및 `v0.4.0-dev` 메타데이터 반영
- `styles.css` — 기존 색 정체성 보존 + 모바일 중심 3×3 가독성·접근성·강사 응답률·프로젝터 대비 개선
- `server.mjs` — `staticFiles` 화이트리스트에 `/client/app.js` (`dist/app.js`), `/legacy` (`legacy.html`) 1줄 추가

---

## 4. 빌드 · 감사 · 테스트 실행 결과 (본 AI Studio 컨테이너)

| 항목 | 명령 / 대상 | 결과 |
| --- | --- | --- |
| 의존성 잠금파일 감사 | `bun audit` (268 packages) / `npm audit` (292 packages) | **취약점 0건** |
| 빌드 (`npm run build`) | 서버 구문 체크 + `tsc -p client/tsconfig.json` + `esbuild` (`dist/firebase-auth.js` 140KB, `dist/app.js` 272KB) | **통과** |
| 린트 (`npm run lint`) | 서버 구문 체크 + `tsc -p client/tsconfig.json` | **통과** |
| 전체 단위/계약/HTTP/React UI 테스트 (`npm test`) | 기존 회귀 20건 + 신규 React UI 7건 = **총 27건** | **27/27 통과** |
| 실제 Firebase Auth 에뮬레이터 (`npm run test:auth-emulator`) | `demo-nsc-edu-006`, `127.0.0.1:9099` (Firestore 계층은 인메모리 대역) | **1/1 통과** |
| AI Studio 비공개 미리보기 라이브 HTTP 검증 (`0.0.0.0:3000`) | `/`, `/join`, `/host`, `/projector`, `/client/app.js`, `/legacy`, CSP, 404 차단, 6명 모의 라운드 시작→모의 5명→체험자 제출→마감→공개→종료→실천 선택→로그아웃 | **통과** |

### 신규 React UI 테스트 (`react-ui.test.mjs`, 7건) 검증 범위
1. 6명 모의 미리보기 전체 흐름 (3×3 보드 9칸 렌더링, 선택, 제출 불변성, 공개 전 정답 비노출, 5명 모의 + 체험자 1명 = 6/6 접수, 마감, 해설 공개, 프로젝터 100% 표출, 마무리 및 개인 실천 9개 선택/저장, 미리보기 종료)
2. 역할 전환 시 과거 폴링 응답 취소(`AbortController` + `viewEpoch`)로 상태 역전 방지
3. 일시적 네트워크 오류 시 에러 배너(`role="alert"`) 노출, 동일 `idempotencyKey` 유지 재시도(`접수 재확인`) 및 복구
4. 실모드 강사 `HOST_KEY` 로그인, 인증 QR Blob `URL.createObjectURL` / 역할 전환 시 `URL.revokeObjectURL` 정리, 교육생 6자리 코드 입장 및 `host`/`guest` 토큰 완전 분리
5. `firebase_emulator` 모드에서 `client/firebase-auth.ts` 어댑터 재사용 및 ID Token `Bearer` 헤더 전달 검증
6. 정적 자산 화이트리스트(`/`, `/join`, `/host`, `/projector`, `/legacy`), 엄격한 CSP, 소스/콘텐츠 번들 `404` 차단 및 프론트엔드 소스 내 답안 키 비참조 검증
7. XSS 문자열(`<img src=x onerror=alert(1)>`) 텍스트 이스케이프 및 강사 화면 소수 응답 비공개(`privacySuppressed`, `bingoParticipants: null`) 유지

---

## 5. 미실행 · 미검증 사항 (정직한 분리 보고)

1. **실제 Firestore 에뮬레이터 기반 통합·부하·Web SDK 테스트 미실행 (컨테이너 제약)**:
   - 대상 명령: `npm run test:emulator`, `npm run test:load-emulator`, `npm run test:client-emulator`
   - 사유: 현재 AI Studio 컨테이너에 Java(JVM)가 설치되어 있지 않아 Firestore 에뮬레이터를 기동할 수 없습니다.
   - 기준 이력 보존: 백엔드 `firestore-repository.mjs` 및 `client/firebase-auth.ts`는 변경하지 않았으므로, v0.3.1(`FIREBASE_LOAD_VALIDATION_v0.3.1.md`) 및 v0.3.2(`CLIENT_AUTH_VALIDATION_v0.3.2.md`)의 외부 로컬 실제 에뮬레이터 검증 보고서가 그대로 유지됩니다. 로컬 Java 환경에서 동기화 후 위 3개 명령을 재실행해 최종 교차 확인을 권장합니다.
2. **실제 브라우저 시각 클릭 확인 (수동 확인 필요)**:
   - 본 검증은 `happy-dom` + `react-dom/client` 실제 React 컴포넌트 DOM 테스트 및 라이브 Preview 서버(`0.0.0.0:3000`) HTTP 검증으로 수행되었으며, 실제 브라우저 화면에서의 수동 클릭·레이아웃 육안 확인은 AI Studio 미리보기 창에서 직접 확인해 주세요.

---

## 6. 로컬 실행 및 검증 안내

```bash
# 1) 빌드 및 전체 회귀 + React UI 테스트 (27건)
npm run build
npm run lint
npm test

# 2) 로컬 비공개 모의 미리보기 실행 (기본 포트 3000)
npm run dev
# 기본 경로: http://127.0.0.1:3000/ (React + TypeScript v0.4.0-dev)
# 레거시 비교 폴백: http://127.0.0.1:3000/legacy (기존 app.js)

# 3) (Java가 설치된 로컬 개발 PC에서) 실제 Auth + Firestore 에뮬레이터 교차 검증
npm run test:emulator
npm run test:load-emulator
npm run test:client-emulator
```
