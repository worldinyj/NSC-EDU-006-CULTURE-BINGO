# CULTURE BINGO v0.5.0-dev | 전문가 콘텐츠 검토·비운영 스테이징 인수인계

## 1. 현재 판정 (2026-12-31 기준)

**개발 검증은 진행 가능, 실제 스테이징·운영·현장 교육은 NO-GO.** 기존 5개 팩(45개 타일, 40개 가상 라운드)은 모두 사용자 제공 실천지침 기반 가상 예시이며, 실제 OPIS 보고서 확인·권한·전문가 승인은 없다. 실제 서명·게시·배포·현장 시험을 수행하지 않았다.

동일 체크아웃에서 읽기 전용 진입점을 재실행한 결과:

| 진입점 | 확인 결과 |
|---|---|
| `node content-review-queue.mjs` | exit 0, 5팩/5판본, 증빙 대기 5, 유효 검토 및 현행 게시 0 |
| `node approval-workflow.mjs audit` | exit 0, 실제 승인·게시 0, approvedForProduction/releaseExecuted=false |
| `node staging-preflight.mjs` | exit 2(의도된 배포 차단), NOT_READY/BLOCKED, 12개 증빙 전부 대기, 구성 23개 미결, 게시 팩 0 |
| `node staging-evidence-bridge.mjs` | exit 2, BLOCKED_NO_EXTERNAL_PINS, 실제 배포 없음 |
| `node pilot-evidence.mjs pilot-evidence.template.json` | exit 1, NO_GO. 실기기 파일럿 0/3 |

개발 진척 P0 90.9%, P1 66.7% 및 199/199 로컬 회귀 통과는 v0.5.0 개발 보고서 기준이며 운영 허가율 또는 실제 현장 검증률이 아니다. 이번 인수인계에서는 회귀 전체를 재실행하지 않았다.

## 2. 전문가 검토: 담당자 지정 → 전수 검토 → 새 판본 → 독립 서명

**우선 승인/지정 요청:** 콘텐츠 전문가(검토자), 별도 게시 권한자, 출처/배포권한 확인 담당자, 신뢰 키 관리자. 실제 전문가 검토·권한 확인이 먼저이며 자동 승인이나 대리 서명은 금지.

1. 기존 검토서 `CONTENT_EXPERT_REVIEW_PACKET_v0.4.4-dev.md`를 판본·SHA-256에 고정한다. `content:review-queue`에서 전 판본과 변경 범주를 확인하고 5팩/45타일/40라운드를 빠짐없이 검토한다.
2. 팩 ID·버전·정규 contentHash·타일/라운드 ID를 기준으로 각 항목을 적합/수정/보류 판정한다.
   - 근거 정확성: 공식 10원칙·40속성/역할 행동규범 판본·개정일·페이지·공개 및 교육/재배포 허용 범위와 대조.
   - 행동 매핑: 코드·역할·행동 취지 일치, 추정 매핑 금지.
   - 정답 공정성: 복수 정답과 합리적 대안, 개인 비난 및 인사평가 방지. 예: 공통팩 R01의 WE2/RC1 동등 인정 근거를 R07과 비교(확정 오류 아님).
   - 이해 가능성: 모바일 문장, 직급별 책임, 명료한 질문, 토론 효과.
   - 비기술 안전문화: 실제 설비 조작·작업 지시·운전 판단 대신 행동과 토론, 가상 상황 명확히 표시.
   - 출처·권한: 공식 문서 및 원문 위치, 교육·재배포 허용 범위. 권한 불명·사실 미확인이면 보류.
3. OPIS 공개 자료를 향후 승인받아 반입할 경우, 공개 원문을 담당자가 직접 확인하고 문서 식별자/제목/종류/허용 HTTPS 호스트/URL/PDF 해시/확보일/인쇄 페이지 및 실제 PDF 페이지를 기록한다. 문서 자체·기술 세부·개인정보는 공개 저장소에 넣지 않는다. `opis-provenance.mjs`의 메타데이터와 시나리오 출처 일치 검증은 원문·권리 확인을 대신하지 않는다. 출처 재발행으로 해시/실제 페이지 변경 시 `compareSourceReceipts`가 재대조를 요구한다. 이전 기록을 덮어쓰거나 승인 승계하지 않는다.
4. 수정이 필요하면 강사용 Workbench(localhost·강사 토큰 한정)로 새 초안 판본을 만들어 이전 판본 보존·새 해시 및 재검토를 한다. 신원·공식 출처·서명은 검증 도구 밖에서 별도로 확인한다.
5. 모든 6항목 적합 후 실제 기록의 SHA-256을 각 checks.recordHash로, 공식판본/출처대조/배포권한 기록 해시를 sourceProofs로 연결한다. 가상 예시의 OPIS proof는 null; OPIS 인용 시 실제 출처 근거 해시 필요. 증빙 파일과 서명은 승인된 별도 보관소에 저장한다.
6. 검토자 서명은 해당 증빙 해시에, 별도 게시 권한자 서명은 정확한 증빙+직전 서명 해시에 연결한다. 기존 `approval-workflow.mjs verify`로 검증하되 caller-supplied trust는 신원·권한·실제 승인 증명이 아니다. 실제 신뢰 키 발급·보관·회수와 게시 승인 절차는 별도 관리한다. 검토 6/6·권한·키·신뢰성 미확인 시 NO-GO. 전과 동일한 버전이라도 증빙이나 권한이 달라지면 다시 확인한다.

## 3. 비운영 스테이징 준비: 12개 증빙 및 23개 구성 결재

실제 환경 생성/연결 전에 서비스·비용·네트워크·보안·보존/삭제·출처 권리 담당자의 명시적 승인이 필요하다. **지금은 아래 계획과 증거 양식 준비만 허용하며 결재/서명·클라우드 연결·비용 집행은 수행하지 않는다.**

| 증빙 ID / 책임 역할 | 제출해야 할 최소 증빙 |
|---|---|
| sourceRights / 콘텐츠 전문가 | 공식판본·출처 대조 및 배포권한 확인, 정확한 판본·해시/독립 서명 |
| consentAndPrivacy / 개인정보 책임자 | 참가 자원동의, 철회권, 최소수집, 개인 성과평가 금지, 공개 집계 위험 검토 |
| projectIsolation / 서비스 책임자 | 전용 staging 프로젝트와 제한망, 운영·개인 자원 분리 및 실제 확인 기록 |
| budgetAndStopProcedure / 비용 책임자 | 월 예산·규모·최대 인스턴스·동시요청, 50/80/100% 알림 및 신규세션 정지 책임/절차 |
| iamAndSecretStorage / 보안 책임자 | 관리형 ADC(키 파일 없음), 강사 allowlist, 게스트 익명/세션 제한, Firestore 직접 접근 금지 |
| cloudAdapterAndApprovedOnly / 개발자 | 승인된 팩만 읽는 전용 관리형 어댑터, 초안/폐기/이전 판본 fallback 금지, 별도 코드·보안 검토 |
| authenticatedStagingSmoke / 개발자 | 승인된 스테이징 환경에서 인증·권한 경계·제출/복구·공개조건 검증 (현재 미실시) |
| ttlAndRecursiveDeletion / 개인정보 책임자 | 보존기간 및 access/TTL 검토, 세션 하위/조인코드까지 삭제 효과 검증, 실제 삭제 별도 승인 |
| redactedLoggingAndAlerts / 보안 책임자 | 응답 원시 선택·토큰·개인 식별정보 없는 기록, 경보/정지 경로 |
| canaryAndRollback / 서비스 책임자 | 점진 검증, 중단/복구 기준, 승인 버전 롤백 및 구버전 오적용 방지 |
| physicalPilot / 강사·진행자 | 단계별 실제 장비·동의·수용 기준 충족, 독립 증거 검토 |
| releaseSignoff / 출시 책임자 | 독립적 빌드/릴리스 provenance, 승인 범위와 한계, 최종 승인 기록 |

23개 미결 구성은 release.version/commit/tree(3), 프로젝트 ID/지역/origin/망범위/credentialMode/hostAuth/guestAuth/최대인스턴스/동시요청/회차 시간/월 회차/월예산/예산알림/정지절차/격리확인(15), 접근시간/원시보존일/익명집계보존일/TTL timestamp/하위삭제 정책(5). 현재 계획의 cloudAdapter=not_implemented, deployEnabled=false는 유지. 권한·보안 담당자가 실제 값을 확인하기 전에는 임의 입력 금지. 증빙 승인·실패 상태는 EV-... 참조와 실제 UTC 확인 시각으로 기록하되 비공개 승인 증거 자체는 별도로 보관한다.

**기술 게이트:** `staging-preflight`의 유효 게시 팩 확인만으로 통과시키지 않는다. 별도 evidence-bound bridge는 독립 release pin(version/commit/tree/manifest hash) 및 evidence pin(정규 evidence list hash), 정확한 후보 bundle/events/trust/허용 host와 팩 ID·버전·해시, 모든 검토 증빙 연결을 검증해야 한다. 현재 도구는 synthetic_test 전용이며 실제 관리형 클라우드 어댑터 없음. 자체 생성한 pin·실제와 혼용한 fixture·구버전 로그·caller-supplied 신뢰는 승인 근거가 아니다. 로그 최신성, 신뢰 회수, anti-rollback은 별도 확인 필요하다.

## 4. 비운영 실기 파일럿: 승인 후만 순차 실행

같은 전체 Git commit으로 5–10명 → 30명 → 100명, 단계별 별도 동의/범위/이전 합격 확인. 각 단계 iOS/Android 실물 카메라 QR 및 코드 대체, 5라운드, 교육망/셀룰러/통제 연결중단과 재접속 2명 이상, 모두 입장 및 참가자×5 접수·표본; 접수 응답 p95≤2초(실측), 중복/늦은 응답·정답 사전노출 금지, 강사/프로젝터, 실제 VoiceOver/TalkBack, 가로·확대·키보드·모션, 실천 마감 및 소집단 집계 보호 확인. 원시 응답/개인명/개별 소요시각/URL·망 식별정보 저장 금지. 실제 현장 진행 전 파일럿 책임자 및 승인 필요.

9개 파일럿 승인(pilotAuthorization, networkAndCostAuthorization, volunteerConsent, contentExpertReview, securityAndPrivacyReview, retentionAndDeletionReview, facilitatorAcceptance, independentEvidenceReview, releaseAuthorization) 전부 검토 및 각 단계 승인. 실제 결과만 physical_attested; 합성·에뮬레이터·화면 크기 테스트는 실물 증거 대체 불가. 문제가 있거나 이전 단계 미통과면 다음 단계 확대 금지. 완료되더라도 CLI의 human-go-review는 실제 운영 승인이 아니다.

## 5. 최종 GO/NO-GO

- **현재 GO:** 개발용 가상 팩 활용 코드리뷰/검토서/증빙 양식 정교화, 로컬·격리 합성 검증, 담당자 및 별도 승인 요청.
- **현재 NO-GO:** 실제 공개 보고서 반입·권한 없는 원문 활용, 전문가 승인·게시, 실제 클라우드 스테이징, 실제 참가자 시험, 운영 배포.
- **향후 제한된 비운영 GO 검토 조건:** 승인 담당자 지정, 출처·전문가 승인 및 보안/개인정보/비용/망 승인, 독립 릴리스·증빙 pin 및 전용 관리형 어댑터 검토, 승인 범위 내 실기기 시험. 실제 환경 생성 및 접속·비용·데이터 삭제는 각각 명시적 승인 후.
- **운영 GO 검토 조건:** 12개 스테이징 증빙 및 9개 파일럿 승인·3개 물리 시험/21개 퀄리티 체크/정량 기준 완료, 독립 증거와 신뢰 최신성·권리 검증, 장애/롤백 검토, 출시 책임자 최종 운영 승인. 개발용 CLI는 어떤 입력으로도 실제 배포를 허가하지 않는다.

참조: CONTENT_APPROVAL_WORKFLOW_v0.4.5-dev.md / CONTENT_REVIEW_QUEUE_v0.5.0-dev.md / STAGING_READINESS_v0.4.4-dev.md / STAGING_ADAPTER_v0.4.5-dev.md / STAGING_EVIDENCE_BRIDGE_v0.4.6-dev.md / PILOT_ACCEPTANCE_v0.4.4-dev.md / DEVELOPMENT_PROGRESS_v0.5.0-dev.md.
