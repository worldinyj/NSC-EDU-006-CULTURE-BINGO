# CULTURE BINGO · React + HTTP + Firestore 재시작 검증
2027-01-01 KST · **합성 로컬 리허설 전용, 실제 IAP/실제 교육생/클라우드 배포 금지**

## 구현
- 기존 역할별 React 화면을 새로 빌드하고, 실제 Firestore Emulator 1.19.8의 격리된 `demo-nsc-edu-006-iap` 프로젝트와 HTTP를 연결했다.
- `persistent-http-server.mjs`: `createPersistentHttpSupervisor({explicitSyntheticOnly:true})`가 생성하는 일회성 합성 키·로그인 비밀·고정 fixture는 감독자 RAM에만 둔다. `startPersistentHttpServer({explicitSyntheticOnly:true,supervisor,runId,emulatorHost,mode:'create'|'resume'})`는 127.0.0.1의 임시 포트만 사용한다. create는 중복 실행 거부, resume은 존재하는 문서만 연다. 직접 CLI 실행은 차단한다.
- 쿠키와 로컬 권한 핸들은 각 HTTP 프로세스에만 있다. 재시작 후 이전 쿠키/핸들은 무효이며, 새 로그인 및 역할 확인 후 React의 `세션 재입장` 버튼(POST `/api/resume`)으로 동일 가상 주체의 역할이 확인되면 핸들을 회전한다. 이전 핸들은 무효. 역할 추측, 미가입·철회·만료·종료 재입장 실패. 브라우저 localStorage/sessionStorage에 신원·핸들 저장 없음.
- 상태와 역할 변경은 검증된 단일 Firestore 문서의 원자적인 조건부 갱신으로 수행하며 전체 종료 시 tombstone을 유지한다. 실제 DB 운영/TTL/백업/복원 및 비용과 실계정 검증은 별도다.
- 이전 메모리 서버는 역사적 회귀 테스트와 `npm run start:memory` 전용이다. 지속 서버 테스트는 아래 에뮬레이터 스크립트를 사용한다. React 공용 재입장 버튼은 메모리 버전에서 실패하도록 유지한다.

## 검증 재현 (로컬 합성 전용)
Node.js 22.18 이상, Java 21, 고정 의존성(React, Firebase Web/Admin, TypeScript, esbuild, Happy DOM). `npm run build`, `npm test`. 실제 에뮬레이터는 공식 Firebase 1.19.8 JAR(별도 입수, ZIP 미포함) 및 SHA-256 `9d43599ed6151199e8d604dc87fac51218e49e5f3a48519b1ae560bbe5e3382d` 필요. 포트 18080을 사용하는 다른 프로세스와 실제 클라우드 자격증명을 거부한다.
```sh
bash run-emulator-tests.sh --synthetic-only /absolute/path/cloud-firestore-emulator-v1.19.8.jar
bash run-http-firestore-restart.sh --synthetic-only /absolute/path/cloud-firestore-emulator-v1.19.8.jar
```
공식 JAR 출처: https://storage.googleapis.com/firebase-preview-drop/emulator/cloud-firestore-emulator-v1.19.8.jar . 스크립트는 본인이 시작한 에뮬레이터 프로세스만 종료하고, 외부 서버를 연결하지 않는다.

## 실제 결과
- `npm run build` 성공. 단위·메모리 HTTP/React 보안·UI 포함 45/45, 실제 Firestore 7/7, 실제 HTTP 재시작 2/2. 합계 54/54 (서로 다른 테스트 케이스; 반복 실행은 중복 합산하지 않음).
- 첫 재시작 테스트: 별도 HTTP 프로세스를 강제 종료, 새 프로세스·동일 합성 run·새 쿠키, 기존 라운드·제출 기록 보존, 정확 재시도·중복 요청·이전 핸들·다른 역할·권한 철회·종료 후 재생성 차단을 확인.
- 둘째 재시작 테스트: 실제 제공 React 번들과 독립 Happy DOM 강사/교육생 화면. 종료 후 새로고침 실패시 이전 화면 제거, 새 프로세스에 로그인/재입장, 기존 참여자·라운드·접수 상태 복구, 답안 선 공개 없음, 중복 제출 불가, 종료 후 화면 제거.
- 전체 감독자 프로세스와 DB 에뮬레이터 자체의 재시작·복원은 검증하지 않았다. 실제 iPhone/Android/QR/프로젝터/조직 IAP/Cloud Run 및 동시 운영은 미검증. 합성 토큰과 역할만 사용.
- 마스코트 정식 화면 소스는 별도 dev/mascot-v0.5.4 브랜치이며 이 격리 검증판에 운영 연결하지 않는다.
- 개발 진척도 P0 90.9%, P1 66.7% 유지. 콘텐츠 실제 전문가 승인 0/5, 실제 설정 0/16, 스테이징 0/12, 실기기 파일럿 0/3. 운영 배포 NO-GO, 비용/실제 클라우드 생성 없음.
