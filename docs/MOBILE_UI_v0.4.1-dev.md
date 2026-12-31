# NSC-EDU-006 CULTURE BINGO — 모바일 ROUND_OPEN UI 개선 보고서 (v0.4.1-dev)

## 1. 작업 배경 및 범위

- **동기화 베이스라인**: 공개 GitHub `dev/count-optimization-v0.4.0` 커밋 `63285c04d64955c0f0f847d67c6e24db8477257c` (101개 추적 파일, Git tree `5d200883e7483ebbcdfa4745b9515c2da481eb1e`, 동기화 직후 SHA-256 101/101 일치 확인).
- **문제 출처**: `MOBILE_CLASSROOM_REHEARSAL_v0.4.0-dev.md`의 375×667 모바일 검증에서 교육생 `ROUND_OPEN` 화면의 세로 길이가 약 1,206px에 달해, 3×3 빙고 칸을 선택한 뒤 남은 시간 확인과 `선택 제출` / `패스` 조작을 위해 추가 스크롤이 필요했던 UX 병목.
- **변경 범위 제한**:
  - 교육생 `ROUND_OPEN` 화면과 모바일 레이아웃/스타일, 버전 표기(`v0.4.1-dev`), 관련 React UI 테스트 및 문서만 수정.
  - 서버·게임 엔진·QR·스냅샷·인증 어댑터·Firestore 핵심 코드 및 테스트(`server.mjs`, `game.mjs`, `qr-encoder.mjs`, `snapshot-store.mjs`, `firestore-repository.mjs`, `firebase-*.mjs`, `client/firebase-auth.ts`, `app.js`, `legacy.html`)는 일체 변경하지 않음.
  - 패키지 의존성 추가/변경 없음(`bun.lock` 무변경, `package.json`/`package-lock.json` 루트 버전 메타만 `0.4.1-dev`로 갱신).

## 2. 모바일 ROUND_OPEN UI 개선 내용

### 2.1 `ROUND_OPEN` 전용 컴팩트 상단 구조
- `client/src/App.tsx`: 교육생이 세션에 참여 중이고 `phase === 'ROUND_OPEN'`일 때만 `shell-player-open` 클래스와 `data-player-round-open` 속성을 적용하고, `AppHeader` 및 `PreviewBanner`에 `compact={isPlayerRoundOpen}` 전달.
- `client/src/components/AppHeader.tsx` / `PreviewBanner.tsx`: `ROUND_OPEN` 시 여백과 줄 간격을 압축하되 **교육생/강사/프로젝터 3개 역할 탭, 버전 표기(`v0.4.1-dev`), 데모 전용/실제 참여자 수집 불가 고지, 세션 초기화·미리보기 종료 버튼**은 그대로 유지.

### 2.2 하단 고정 액션 독 (`player-action-dock`) 및 상태·타이머 동기화
- `client/src/components/PlayerScreen.tsx`:
  - `ROUND_OPEN` 상태에서만 `data-round-action-bar="sticky"` 영역(`role="region"`, `aria-label="라운드 남은 시간 및 제출 조작"`)을 활성화.
  - 서버 기준 남은 시간(`[data-dock-timer]`)은 `aria-live="off"`로 유지하여 1초 단위 틱이 스크린 리더를 방해하지 않도록 설계.
  - `[data-dock-selection]`에 선택 상태(미선택/선택 타일 번호·라벨/접수 완료/패스 접수/전송 재확인/응답 마감)를 텍스트로 명확히 표기.
  - `패스`(`data-action="pass"`)와 `선택 제출`(`data-action="submit"`, 접수 시 `접수 완료 ✓`, 재확인 대기 시 `접수 재확인`) 버튼은 모두 최소 `44px` 터치 영역 유지.
  - `ROUND_CLOSED` 및 `ROUND_REVEALED`에서는 고정 독을 해제하고 정적 영역(`data-round-action-bar="static"`)으로 복귀하여 기존 재연결·접수 재확인 계약(TRD T09/T16)과 프로젝터/강사 화면 영향을 최소화.
- `client/src/components/BingoBoard.tsx`:
  - 색상만으로 상태를 구분하지 않도록 타일 메타 표기에 체크 기호(`접수됨 ✓`, `선택됨 ✓`)를 병행 표시.

### 2.3 안전 영역·가림 방지·폴백·좁은 폭 대응 (`styles.css`)
- **하단 안전 영역 & 마지막 행 가림 방지**:
  - `@media (max-width: 780px) and (min-height: 540px)`에서 `.player-action-dock`을 `position: sticky; bottom: 0`으로 배치하고 `padding-bottom: calc(10px + env(safe-area-inset-bottom, 0px))` 적용.
  - `.shell-player-open`에 `scroll-padding-bottom: 132px`, `.player-round-open .tile`에 `scroll-margin-bottom: 132px`을 지정해 3행 타일(`07`–`09`) 클릭·키보드 포커스 시 하단 독에 가리지 않도록 보장.
- **짧은 화면 / 가로 모드 / 200% 확대 폴백**:
  - `@media (max-height: 539px)`에서는 `.player-action-dock`을 `position: static`으로 자동 전환해 세로 공간이 좁을 때 빙고판이 가리는 현상을 방지.
- **320px–430px 가로 오버플로우 방지 & 터치 타겟**:
  - `@media (max-width: 375px)` 및 `@media (max-width: 340px)`에서 3×3 그리드 간격·패딩·폰트 크기 조정 및 `min-width: 0` 적용, 모든 주요 조작 버튼 `min-height: 44px` 유지.

## 3. 변경 파일 목록

1. `client/src/types/api.ts` — `APP_UI_VERSION = 'v0.4.1-dev'`
2. `client/src/App.tsx` — `isPlayerRoundOpen` 판별 및 컴팩트 레이아웃 연계
3. `client/src/components/AppHeader.tsx` — `compact` 옵션 추가
4. `client/src/components/PreviewBanner.tsx` — `compact` 옵션 추가
5. `client/src/components/BingoBoard.tsx` — 비색상 이중 표기(`접수됨 ✓`, `선택됨 ✓`)
6. `client/src/components/PlayerScreen.tsx` — `ROUND_OPEN` 하단 액션 독(`sticky`) / 종료 후 `static` 분기
7. `styles.css` — 모바일 `ROUND_OPEN` 컴팩트 스타일, sticky 독, safe-area, `scroll-padding-bottom`/`scroll-margin-bottom`, 짧은 높이 `static` 폴백, 320–430px 반응형 규칙
8. `index.html` — 버전 메타(`0.4.1-dev`) 갱신
9. `package.json`, `package-lock.json` — 루트 버전 `0.4.1-dev` 갱신(의존성 변경 없음)
10. `react-ui.test.mjs` — 버전 검증 갱신 + 모바일 `ROUND_OPEN` UI 동작/상태/CSS 계약 테스트 2건 추가
11. `docs/MOBILE_UI_v0.4.1-dev.md` — 본 보고서

## 4. 검증 결과 (실측)

| 항목 | 명령 / 대상 | 결과 |
| --- | --- | --- |
| 빌드 | `npm run build` | 통과 (`client/app.js`, `client/firebase-auth.js` 생성) |
| 린트 / 타입검사 | `npm run lint` (`node --check` 9개 + `tsc -p client/tsconfig.json`) | 통과 (오류 0) |
| 순차 회귀 테스트 | `node --test --test-concurrency=1 *.test.mjs` | **32/32 통과** (기존 30건 보존 + 모바일 UI 신규 2건, 15,157ms) |
| 실제 Auth 에뮬레이터 | `npm run test:auth-emulator` (`127.0.0.1:9099`, `demo-nsc-edu-006`) | **1/1 통과** (2,320ms) |
| 패키지 감사 | `bun audit` | 취약점 0건 (`268 packages` 점검) |
| 라이브 미리보기 HTTP | `http://127.0.0.1:3000` (`PREVIEW_DEMO_MODE=1`) | `/`, `/join`, `/host`, `/projector`, `/legacy`, `/client/app.js`, `/styles.css` 200 + CSP 확인; 내부 파일 404, 비인증 `/api/v1/sessions` 401, 타 출처 POST 403, 프리뷰 QR 404, 6명 전체 라운드(선택·제출 6/6·마감 비공개·공개·종료·실천·로그아웃) 통과 |

## 5. 미검증 항목 (솔직한 분리 표기)

1. **실제 모바일 브라우저 렌더링 및 실기기 테스트 미실행**:
   - 본 컨테이너에는 Chromium/Playwright 등 헤드리스 브라우저 바이너리가 없어, React UI 테스트는 `happy-dom` + `react-dom/client` DOM 검증과 CSS 계약 검증, 라이브 프리뷰 HTTP 검증으로 수행함.
   - 실제 320/360/375/390/430px 브라우저 뷰포트 스크롤 높이, 실기기 iOS Safari(주소창 수축·`safe-area-inset-bottom`) 및 Android Chrome 터치 조작·200% 브라우저 확대는 **사용자 직접 미리보기 클릭 검증이 필요함**.
2. **실제 Firestore Emulator 통합 테스트 미실행**:
   - 본 컨테이너에는 JVM(`java`)이 설치되어 있지 않아 `test:emulator`, `test:load-emulator`, `test:client-emulator`, `firebase-classroom-rehearsal.integration.mjs` 등 Firestore Emulator 실행 테스트는 수행할 수 없음(`firebase-auth-emulator.integration.mjs` 1건만 실제 Auth Emulator로 검증).
   - Firestore 핵심 코드 및 테스트는 베이스라인 `63285c0`에서 일절 수정하지 않음.
