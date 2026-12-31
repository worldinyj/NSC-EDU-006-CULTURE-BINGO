# CULTURE BINGO v0.3.2-dev — Firebase Web SDK 연결

## 범위와 기준
- 기반 소스: GitHub `dev/ai-studio-firebase-load-v0.3.1`, commit `468eed3ad8690d9f60d466f9fcf58cd18d8a77e8`와 동일한 Git tree.
- 100명 동시 입장·응답을 검증한 Firestore 저장소 및 큐 로직은 변경하지 않았습니다.
- v0.3.2는 **기존 화면을 유지하면서** 클라이언트 인증 경계와 SDK를 TypeScript로 분리한 개발 단계입니다. UI React 전환은 다음 단계입니다.
- Google AI Studio 앱에 아직 반영되지 않았으며 실제 운영 배포, Firebase 클라우드 프로젝트 생성, 실제 계정 수집은 하지 않았습니다.

## 변경
1. 서버 `/api/v1/runtime`에서 명시적인 Firebase 에뮬레이터 인증 모드와 검증된 loopback URL을 제공합니다.
2. TypeScript Firebase Web SDK 모듈은 `demo-*` 프로젝트와 로컬 HTTP 에뮬레이터 주소에서만 동작합니다. 교육생 익명 로그인과 강사 이메일/암호 로그인은 별개 SDK 앱 및 세션 저장소로 관리합니다. Firebase ID Token은 SDK가 발급·갱신하며 별도 원문 토큰 저장은 하지 않습니다.
3. 강사 권한은 기존 서버의 검증된 ID Token + allowlist로 결정하며, 로그인 성공만으로 강사 권한을 주지 않습니다.
4. QR 및 API는 서버가 인증하고, Firestore는 클라이언트 직접 접근을 계속 차단합니다. 기존 모의 미리보기 모드와 로컬 키 인증은 유지합니다.
5. 역할 전환 중 도착한 이전 화면 응답은 무시합니다. 브라우저 CSP는 에뮬레이터가 명시된 경우에만 정확한 로컬 인증 endpoint를 허용합니다.
6. TypeScript 검사, esbuild 번들링, npm/Bun 잠금 파일을 추가 또는 갱신했습니다.

## 실행 (개발자 로컬)
Node 22.18+ 및 Firebase CLI 15.x, Java 21을 사용합니다. Java 25 이상은 CLI 16.x 요구사항입니다.
- `npm ci`, `npm run build`, `npm test`
- `npm run test:client-emulator` (Auth + Firestore Emulator)
- `npm run dev`는 기존 AI Studio 비공개 모의 데이터 미리보기. 실 Firebase 에뮬레이터 모드가 아닙니다.
- 로컬 에뮬레이터 실습: `firebase emulators:start --only auth,firestore --project demo-nsc-edu-006` 실행 후 다른 터미널에서
  `FIREBASE_EMULATOR_MODE=1 FIREBASE_PROJECT_ID=demo-nsc-edu-006 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 HOST=127.0.0.1 npm start`.
  강사 계정은 로컬 Auth 에뮬레이터에서만 생성하고 기존 FirestoreGameRepository.setInstructorAllowlist로 승인해야 합니다. 자동 통합 테스트는 가상의 임시 계정을 생성 및 승인합니다. 실제 이메일이나 암호를 넣지 마세요.
- 에뮬레이터 모드의 실제 QR은 로컬 서버에만 연결됩니다. 외부 모바일 접근/실제 교육생 입장 및 클라우드 배포는 별도 구성·검증 전에는 활성화하지 않습니다.

## 검증 결과 (2026-12-31)
- TypeScript + 브라우저 SDK 번들 + Node 문법 빌드: 통과
- 일반 회귀 테스트: 20/20
- 실제 Auth + Firestore 에뮬레이터, Firebase Web SDK Node 실행 통합 테스트: 1/1
  - 익명 가입, 강사/교육생 별도 인증, 비승인 강사 403, 승인 강사 200, QR, 입장, 라운드 시작, 응답 제출, 강사 로그아웃 후에도 교육생 인증 유지.
  - 개발 런타임 URL과 CSP, SDK 번들 HTTP 제공 확인.
- 기존 테스트의 100명 가상 HTTP 제출: 100/100
- Firebase CLI 종료 시 이전과 같은 CLI 내부 오류가 발생. 테스트 스크립트 자체는 0 종료, 에뮬레이터 정지 단계 이후 CLI 전체 종료코드는 오류. 브라우저 실제 SDK 동작/세션 유지와 다중 인스턴스는 아직 미검증.

## AI Studio 반영 절차
기존 앱에서 현재 v0.3.0 소스에 직접 덧붙이지 말고 검증된 v0.3.1을 먼저 적용한 후 v0.3.2 변경을 적용합니다. 파일 변경은 Git 개발 브랜치에만 반영하고 main과 앱의 운영 배포는 수행하지 않습니다. 기존 미리보기 데모에서 교육생/강사/프로젝터 동작이 동일한지 확인하고, 이후 React/TypeScript UI 전환을 독립적으로 진행합니다. 브라우저가 loopback Firebase 에뮬레이터에 연결될 수 없는 AI Studio 호스팅 미리보기에서는 SDK 모드를 실행하지 않습니다.
