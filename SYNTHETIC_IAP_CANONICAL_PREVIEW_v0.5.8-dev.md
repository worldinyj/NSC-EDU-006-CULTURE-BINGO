# CULTURE BINGO | 기존 앱의 합성 IAP 경계 검증 v0.5.8-dev

**비운영 로컬 합성 개발 검증만. 실제 IAP 인증, 사용자 계정, 공개 서비스, 운영 배포 또는 교육생 수용을 허가하지 않는다.**

기존 서버의 실제 private preview HTTP 경로(정적 UI, runtime, 미리보기 시작·게임 명령·접수·공개·종료) 앞에 선택적 합성 서명 검증 경계를 추가했다. 기존 AI Studio private preview와 로컬/에뮬레이터 기본 동작은 변경하지 않았다.

## 검증 범위

- 프로그래밍 테스트에서만 `createSyntheticPreviewBoundary({explicitSyntheticOnly:true,audience,keys,clock,approvedBindings})`를 생성하여 `createServer({syntheticIapBoundary:boundary,previewDemoMode:true})`에 전달할 수 있다. 임시 EC P-256 시험 키, synthetic 전용 audience 및 subject만 사용한다. CLI나 환경변수로 활성화하는 경로는 없다.
- 승인된 합성 subject의 해시만 명시적 allowlist로 고정한다. 매 요청 ES256 서명, issuer/audience, 발행·만료 시간과 subject를 검증한다. 실제 Google 키를 읽거나 요청하지 않는다. 합성 JWT 형식은 일부러 제한한 시험 형식이다.
- 실제 서버 bind 및 상대 주소가 모두 **127.0.0.1**이고 Host는 실제 포트와 일치해야 한다. POST/PUT 등 비 GET은 정확한 동일 Origin이 필요하다. 중복 헤더·전달 헤더 및 비서명 신원 헤더를 거부한다.
- 기존 앱의 미리보기 토큰은 별도 Authorization Bearer로 전달되며 발행 시 합성 subject 해시와 결합된다. 다른 승인된 합성 subject가 같은 토큰을 제시하더라도 접근할 수 없다. 매 요청 IAP 합성 서명이 별도로 필요하다. 토큰 폐기 후에는 재사용 불가. 원시 신원이나 서명 토큰, 키를 응답/로그로 내보내지 않는다.
- 실제 참가 가능성 없이 canonical 허구 콘텐츠만 이용한 RAM 미리보기다. 정상 인증·게임 세션·관리 콘텐츠 API, emulator/persistence, 외부 bind와 실제 cloud origin을 허용하지 않는다. runtime 응답 또한 syntheticIapPreviewOnly 및 realParticipantsAllowed=false, approvedForProduction=false로 표시한다.

## 재현

```sh
npm run build
node --test synthetic-iap-verifier.test.mjs synthetic-preview-boundary.test.mjs
npm test
```

HTTP 통합 테스트는 실제 canonical entrypoint에서 서명 누락/위조/만료, Host/Origin, 경로 및 다른 subject 토큰 거부, 정상 preview 동작, 게임 접수·마감·공개 종료를 검증한다. 기존 default preview 회귀도 포함한다. 실제 웹 브라우저 모바일 IAP 로그인 및 QR, 관리형 Google IAM/키회전/가용성, 실제 운영 접근권한·비용·개인정보 처리, 실제 참가자용 IAP 역할 연동은 수행하지 않았다. 테스트 allowlist는 고정되며 승인 계정 철회·관리형 신원 검증·서버 재시작 후 권한 복원은 운영 시스템 구현이 아니다.

## 다음 승인 필요 사항

실제 관리형 IAP 연동에는 신뢰 경계와 키 검색 및 검증 정책, 승인된 계정/역할과 폐기 정책, 조직 네트워크, 실제 HTTPS, 콘텐츠 승인, 별도 격리 환경 및 비용 승인이 필요하다. 본 개발 검증은 이러한 승인을 대체하지 않는다. 기존 스테이징 및 운영 NO-GO 유지.
