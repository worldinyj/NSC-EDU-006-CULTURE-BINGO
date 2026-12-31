# NSC-EDU-006 | Firebase 로컬 에뮬레이터 통합 체크리스트 (준비 문서)

기준 문서: `FIREBASE_INTEGRATION.md`, `docs/TRD.md`, `firebase.json`, `firestore.rules`, `firestore.indexes.json`
현재 상태: **미연결·미배포 (준비 단계)** — 실제 Firebase/GCP 프로젝트 생성, 실서비스 인증·저장, 유료 설정, 외부 배포는 아직 수행하지 않음.

---

## 0. 착수 전 승인·격리 게이트 (실서비스 착수 금지 조건)
- [ ] 기존 프로젝트(001/002 등)와 완전히 분리된 **전용 테스트용 에뮬레이터 프로젝트 ID**(예: `demo-nsc-edu-006`, `demo-` 접두사)만 로컬 에뮬레이터 실행에 사용.
- [ ] 실제 Firebase/GCP 프로젝트 생성, 리전 선택, 예산/비용 상한, Google 로그인 승인 정책은 담당자 명시 승인 전까지 보류.
- [ ] 서비스 계정 JSON, 개인 키, 운영 DB 덤프, 실제 `HOST_KEY`를 저장소나 클라이언트에 커밋하지 않음(`.gitignore` 및 `.env.example` 변수명 전용 유지).
- [ ] 공개 배포·`main` 브랜치 직접 반영 금지; 모든 통합 검증은 별도 개발 브랜치 + 로컬 에뮬레이터에서 선행.

## 1. 로컬 에뮬레이터 환경 구성
- [ ] `firebase.json` 포트 확인: Auth Emulator `127.0.0.1:9099`, Firestore Emulator `127.0.0.1:8080`.
- [ ] `firestore.rules`가 클라이언트 직통 접근 전면 차단(`allow read, write: if false;`) 상태인지 확인.
- [ ] 서버/클라이언트용 핀 고정(pinned) Firebase Admin SDK 및 Web SDK 패키지 설치 계획 수립(설치 시 `npm audit` 수행).
- [ ] 에뮬레이터 전용 환경변수(`FIREBASE_AUTH_EMULATOR_HOST`, `FIRESTORE_EMULATOR_HOST`, `GCLOUD_PROJECT=demo-nsc-edu-006`)를 서버 시작 시에만 주입하고, 실제 프로젝트 자격증명이 없는 상태에서 에뮬레이터가 기동되는지 확인.

## 2. 인증 및 권한 경계 (Auth + Allowlist)
- [ ] **교육생(게스트)**: 웹 클라이언트에서 Firebase Anonymous Auth(`signInAnonymously`)로 발급받은 ID Token을 `Authorization: Bearer <idToken>`으로 전송.
- [ ] **강사**: 에뮬레이터 단계에서는 테스트용 강사 계정 발급, 이후 승인된 개발 프로젝트에서 Google 로그인 + 서버 측 `instructorAllowlist/{uid}` 검증 적용.
- [ ] **서버 검증**: 모든 보호 API에서 Admin SDK `verifyIdToken()`으로 `uid`를 추출하며 클라이언트가 전달한 `uid`/`role`/`actor` 필드는 전면 무시.
- [ ] **소유권·멤버십**: 강사는 `sessions/{sid}.ownerUid === uid`인 세션만 제어·QR 조회 가능; 교육생은 본인이 등록된 `sessions/{sid}/participants/{uid}` 세션의 공개 DTO + 본인 판만 조회 가능.
- [ ] **Admin SDK 우회 보완**: Firebase Admin SDK는 `firestore.rules`를 우회하므로, 서버 미들웨어 및 저장소 계층 단위·통합 테스트로 권한/소유권/세션 범위 검사를 별도 강제.

## 3. Firestore 저장소 인터페이스 및 트랜잭션 전환
`MemoryGame`/`SnapshotStore` 단일 프로세스 저장소를 TRD 제3장 컬렉션 구조 기반의 저장소 구현으로 대체:
- [ ] `CREATE_SESSION`: 승인된 팩 스냅샷을 `sessions/{sid}/private/content`에 동결 저장, `joinCodes/{code}` 고유 예약, `sessions/{sid}` 초기 `stateRevision=1` 생성.
- [ ] `JOIN`: 트랜잭션으로 `joinCodes/{code}` 조회 → `LOBBY` 상태·정원(≤100명) 확인 → `participants/{uid}` 최초 생성 시 CSPRNG 9칸 셔플 고정(재입장 시 기존 판 반환, 시작 후 신규 입장 차단).
- [ ] `SUBMIT`: 트랜잭션으로 현재 활성 `roundId`·`ROUND_OPEN`·서버 마감시각(`serverNow < deadlineAt`)·멤버십·유효 미완료 타일 검증 후 `rounds/{rid}/submissions/{uid}`에 불변 문서 기록(동일 `idempotencyKey` 재시도는 기존 영수증 반환, 다른 선택은 `409 ALREADY_SUBMITTED`).
- [ ] **핫스팟 방지**: 제출 시마다 `sessions/{sid}` 공통 문서를 덮어쓰지 않고 라운드 제출 서브컬렉션에 분산 기록; 강사 현황 카운트는 집계 쿼리/짧은 서버 캐시 사용.
- [ ] `CLOSE` / `FINALIZE`: 서버 시각 만료 또는 강사 마감 명령을 트랜잭션으로 원자 처리, 마감 이후 제출 차단, 고정 제출 목록으로 불변 집계(`results/aggregate`) 생성(중복 실행 idempotent).
- [ ] `REVEAL`: `ROUND_CLOSED` + `aggregateReady=true` 조건에서만 `ROUND_REVEALED` 전환. 공개 전 응답 DTO에 `acceptedTileIds`·`explanation`·`recognized`·타인 선택 미포함 검증.
- [ ] `FINISH` / `PRACTICE`: `FINISHED` 이후 `sessions/{sid}/practice/{uid}` 기록, 3명 미만 집단 분포/빙고 수 비공개 정책 유지.
- [ ] **보존/정리(TTL)**: 세션 만료 시각 및 하위 컬렉션 재귀 삭제 절차 구현(부모 문서 삭제만으로 하위 컬렉션이 삭제되지 않음에 유의).

## 4. 로컬 에뮬레이터 필수 검증 항목 (TRD T10~T18 기준)
- [ ] **Rules 테스트**: 익명/강사/미인증 클라이언트 SDK로 `sessions`, `private/content`, `submissions`, `instructorAllowlist`, `joinCodes` 직접 read/write 시도 시 전원 거부(`PERMISSION_DENIED`).
- [ ] **권한·격리 테스트**: 비인가 강사, 타 강사 세션 제어/QR 조회, 타인 세션 조회, 만료·폐기 토큰, 잘못된 세션 ID 접근 차단.
- [ ] **동시성·경합 테스트**: 동일 `uid` 중복 제출 race, 마감 직전 `submit` vs `close` race, 강사 두 탭 동시 `next`/`reveal`(`expectedRevision` 충돌 `409`).
- [ ] **재접속·재시작 복구**: 익명 Auth 토큰 갱신 및 서버 재시작 후 기존 판·접수 영수증·타이머 만료 상태 정확 복원.
- [ ] **100명 동시 부하(에뮬레이터 기준)**: 100명 가상 HTTP 병렬 제출 시 제출 수·저장 문서 수·최종 집계 일치 및 P95 지연 측정(에뮬레이터 수치를 운영 성능으로 단정하지 않고 별도 기록).
- [ ] **초안 콘텐츠 경계**: 에뮬레이터/개발 단계에서만 `draft` 팩 허용, 운영 모드에서는 검토·승인 완료(`published`) 팩만 허용하는 가드 확인.

## 5. 다음 단계 전환 조건 (실제 개발 프로젝트 연결 전)
- [ ] 위 1~4항 에뮬레이터 테스트 전량 통과 및 결과 기록(`PROJECT_STATUS.md` 갱신).
- [ ] React + TypeScript 프론트엔드 전환 여부와 Node 서버 배포 구조 확정.
- [ ] 실제 개발용 Firebase 프로젝트 ID, 리전, 비용 알림/한도, 강사 allowlist 정책에 대한 사용자 최종 승인 획득.
