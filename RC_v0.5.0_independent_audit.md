# CULTURE BINGO v0.5.0-dev 독립 출시 준비 점검

검토 대상: NSC-EDU-006 로컬 체크아웃, Node v24.24.0.
- Git commit: `633b7afd2b2cc3b7dfd8b681f241cec5ea9cd112`
- Git tree: `26a8df6c34ef70c4c470a4f1c808cc08a00282d6`
- 확인 시 작업 트리 변경 없음. 원격 저장소·AI Studio의 동기화 및 실제 배포본 동일성은 이 점검에서 확인하지 않았다.

## 종합 판정

**개발 후보 검토 가능 / 실제 교육장 운영·스테이징·외부 배포 NO-GO.**
로컬 개발·합성 검증과 실제 승인·현장 증거를 구분했다. 검토자가 확인한 범위에서는 누락된 승인과 운영 설정이 실제 실행 허가로 전환되지 않는다. 새로운 운영 승인, 데이터 반입, 배포 또는 비용 발생 작업은 수행하지 않았다.

| 게이트 | 직접 읽기 전용 확인 결과 | 남은 실제 증거 |
|---|---|---|
| 콘텐츠 권리·전문가 검토 | `node content-review-queue.mjs` (exit 0): 실제 기본 5팩·5판본 모두 증빙 대기, 게시 관련 기록 0, 승인/발행 false | 공식 출처 판본·배포권, 교육 적절성 및 행동 매핑, 실제 책임자 신원·독립 서명 및 게시 승인. 실제 승인 0/5 |
| OPIS 자료 반입 | `node opis-pipeline-audit.mjs` (exit 2): BLOCKED_NO_EXPLICIT_INPUT, 합성용·배포 false | 사용자가 허용한 공개 원문과 정확한 페이지·해시·권리 증거, 전문가 검토. 문서 실제 진위나 권리를 해시로만 확인할 수 없음 |
| 운영 설정·승인 | `node staging-preflight.mjs` (exit 2): NOT_READY, BLOCKED, deployAllowed=false, 0/12 통과·12 대기 | 프로젝트 분리, 권한/IAM, 인증, 비용 한도·중단, TTL·하위 자료 삭제, 익명 로그·경보, 제한 배포/복구 및 릴리스 결재 |
| 스테이징 런타임 | `node staging-adapter.mjs`, `node staging-evidence-bridge.mjs` (각 exit 2): 독립 릴리스/evidence pin 없음, runtimeAvailable=false, deployAllowed=false | 실제 관리형 클라우드 어댑터·승인 팩 전용 런타임, 독립 검증된 배포본/신뢰키, 실제 환경 인증·보안 시험 |
| 운영 시작 차단 | `LOCAL_DEMO=0 FIREBASE_EMULATOR_MODE=0 node server.mjs` (exit 1) 운영 사용 금지 메시지, listen 전 종료 | 실제 운영 모드가 구현되지 않았음. 명시적 로컬 데모 플래그는 개발 기능일 뿐이며 운영 안전성을 입증하지 않음. 콘텐츠 관리자 라우트는 루프백 개발 강사 전용; Firestore 클라이언트 규칙은 deny-all |
| 실단말 파일럿 | `node pilot-evidence.mjs pilot-evidence.template.json` (exit 1): NO_GO, 물리 시험 0/3, 정확한 시험 빌드 및 9개 승인 미확인 | 승인된 교육장망, 동의한 참여자, 실제 iOS/Android 카메라 QR/접근성 및 강사·프로젝터, 5~10→30→100명 단계별 5라운드, 접수/복구/소수 보호 직접 검증 |

## 개발 근거와 한계

- 저장소의 v0.5.0 개발 기록은 **199/199 회귀 및 build/lint 통과, 로컬 Auth/Firestore emulator 1/1**을 기재한다. 에뮬레이터 테스트 본체 성공과 CLI 종료 업데이트 확인 오류는 별개라고 기록한다. 이번 독립 점검에서는 중복 실행을 하지 않아 해당 수치를 독자 재현했다고 주장하지 않는다.
- 이전 버전 100명 합성 요청, 모바일 화면 크기 에뮬레이션, 접근성 DOM/CSS 시험 및 8/30/100명 합성 리허설은 유효한 개발 검증 기록이지만 최신 정확한 빌드의 물리 기기·실교육장·현장 성능 근거가 아니다.
- 문서의 개발 진척은 P0 90.9%(36 완료, 8 부분/44, 동기화 미확인 시 문서 기준 89.8%), P1 66.7%(1 완료, 2 부분/3). 이 점검에서는 원격 동기화를 독립 검증하지 않았고, 이를 실제 운영 준비율 또는 승인율로 간주하지 않는다.
- 현재 개발 상태에서는 승인되지 않은 실제 교육생/원전 자료를 반입하거나 실제 클라우드 리소스에 연결하거나 교육 서비스로 운영해서는 안 된다. 보존 정책 미승인, 실제 삭제 검증 미실행, 실물 스마트폰 스크린리더 및 교육장망 미검증 상태 또한 유지한다.

## 다음 권장 순서

1. 5팩의 출처 권리·교육 적합성 검토 책임자 지정 및 실제 검토 착수 (가상 자료 범위 유지).
2. 승인된 격리 스테이징의 프로젝트/권한/예산/보존 정책과 독립 배포본 해시 확정, 실제 런타임 및 보안/삭제 시험은 별도 승인 후 진행.
3. 같은 승인 빌드에서 소규모 물리 파일럿부터 단계별 증거를 갖추고 확인되지 않은 항목은 보류. 최종 운영 승인과 배포는 별개의 결정.

점검 근거: PROJECT_STATUS.md, DEVELOPMENT_PROGRESS_v0.5.0-dev.md, CONTENT_REVIEW_QUEUE_v0.5.0-dev.md, STAGING_READINESS_v0.4.4-dev.md, STAGING_ADAPTER_v0.4.5-dev.md, STAGING_EVIDENCE_BRIDGE_v0.4.6-dev.md, PILOT_ACCEPTANCE_v0.4.4-dev.md, RETENTION_POLICY_v0.4.3-dev.md, 서버 시작/관리자 라우트·Firestore 규칙 및 위 CLI 직접 결과.
