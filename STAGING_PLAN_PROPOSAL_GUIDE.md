# CULTURE BINGO v0.5.3-dev | 비운영 스테이징 계획 제안서

**미승인 제안 · 운영 NO-GO.** 이 폴더는 기존 템플릿에서 출발해 첫 비운영 실기 검증의 규모를 검토하기 위한 준비 자료다. 실제 클라우드 계정·프로젝트 생성, 비용 승인, 실제 교육생·자료 반입, 네트워크 연결, 데이터 삭제, 배포는 하지 않았다. 실제 관리형 어댑터도 구현되지 않았다.

## 1. 파일과 검증 범위

| 파일 | 역할 |
| --- | --- |
| STAGING_PLAN_PROPOSAL.json | 기존 스키마에 정확히 부합하는 미승인 planning JSON. 규모와 조회 빈도는 제안일 뿐 실제 리소스 설정이나 실행 권한 아님 |
| STAGING_PLAN_PREFLIGHT_RESULT.json | 해당 JSON을 기존 사전점검 CLI에 실제 넣어 확인한 결과. 전체 출력은 일반화된 상태·증빙 수·구성 항목명·예상 HTTP 요청 수만 포함 |
| 이 안내문 | 실제 확인된 릴리스 메타데이터, 제안 가정, 사용자/담당자 승인 질문과 후속 순서. 실제 승인 증빙 아님 |

확인한 개발 기준판:

- version: `0.5.3-dev`
- commit: `9846b36e425ea52bcdc6b1b6a5102b705f9a6ae5`
- tree: `65f8a04a472e21d6f5a1607cb2fac9670429d04f`

로컬 Git 객체에서 해당 commit 존재, tree 동일 및 해당 commit의 package.json 버전 0.5.3-dev를 읽기 전용으로 확인했다. 현재 체크아웃도 같은 tree이고 package 버전이 일치했다(현재 로컬 commit 3fa65278a567aaef405801f05bd0a95e654e80a0과는 commit 자체가 다르므로 구분). 제안서에는 요청된 정확한 commit만 기록했다. **독립 릴리스 증명, 신뢰 pin, 실제 승인 아티팩트 배포 근거는 아직 없다.** 별도 담당자가 실제 배포 후보와 다시 대조해야 한다.

## 2. 안전한 범위 가정 (미승인)

기존 계획 템플릿에서 바꾼 용량 필드 6개만 아래와 같다. 기존 mode=planning, cloudAdapter=not_implemented, deployEnabled=false 및 나머지 접근/로그 제한은 유지했다.

| JSON 필드 | 제안값 | 가정 |
| --- | ---: | --- |
| maxParticipants | 10 | 첫 5–10명 소규모 가상 상황 리허설의 최대 인원 |
| maxInstances | 1 | 장래 격리 관리형 환경의 초기 제한 후보. 실제 동시 요청 및 비용과 별도 검토 |
| requestConcurrency | 10 | 초기 요청 동시성 검토값. 실제 부하 검증 전 확정 아님 |
| pollIntervalMs | 2000 | 상태 조회 2초 기준 (실제 런타임 적용·성능 미검증) |
| sessionMinutes | 20 | 한 회차 20분 가정, 가상 사례 5라운드 권고 |
| classesPerMonth | 1 | 첫 달 1회 비운영 시험만 상정 |

사전점검의 단순 트래픽 계산:

- 참가 10명 + 강사/프로젝터 2 화면 = 12개 조회 화면.
- 회차 20분, 2초 간격 → 600번 조회 wave.
- 회당 12 × 600 = **7,200 상태 HTTP 조회**, 월 1회로 월 7,200회. 평균 6회/초.
- 인증·QR·제출·재시도·Firestore 읽기/쓰기·저장·네트워크·비용 제외. 실제 성능 측정이나 가격·과금 추정이 아니며 인스턴스 상한/경보만으로 비용을 보장하지 않음.

앞서 개발용 100명/1.5초 가상 검증을 실제 운영 근거로 승격하지 않는다. 사용자 별도 예산 승인 전 신규 비용 집행 금지. 월 예산은 null 유지.

## 3. 남은 구성 결정표 (16개 모두 null)

| 미결 항목 | 확인/승인 책임 및 결정 질문 |
| --- | --- |
| resources.projectId, region, baseOrigin | 서비스 책임자: 기존 운영·개인·타 프로젝트와 격리된 프로젝트 및 실제 허용 지역, 제한된 HTTPS 오리진을 승인할 수 있는가? |
| resources.networkScope, projectIsolationConfirmed | 서비스·망/보안 책임자: 승인 테스트망과 접근 범위, 실데이터 격리의 실제 검증 근거는 무엇인가? |
| resources.credentialMode, hostAuth, guestAuth | 보안 책임자: 관리형 자격증명(키 파일 없음), 확인된 강사 allowlist 및 익명 세션 바인딩, 실제 IAM 검증 완료 후 결정할 수 있는가? |
| resources.monthlyBudgetKrw, budgetAlerts, stopProcedure | 비용 책임자 및 사용자: 실제 월별 한도와 승인 결제 범위, 50/80/100% 알림, 신규세션 중지·청구 검토 책임을 정할 수 있는가? 제안만으로 비용 집행 불가 |
| retention.accessHours, rawDays, anonymousAggregateDays | 개인정보 책임자: 실제 접근/원시데이터/익명 집계 보존 기간을 정할 수 있는가? 실제 교육생 자료 수집·개인 평가 및 저장은 별도 승인 전 금지 |
| retention.ttlTimestamp, recursiveCleanup | 개인정보·개발 책임자: 실제 TTL 스키마/하위 데이터와 재사용 코드 보존·삭제 검증을 별도 승인할 수 있는가? 실제 삭제·정책 변경 없음 |

참조용 제안: 기존 개발용 4시간 접속 만료와 실제 보존정책을 구별한다. TRD 검토값 24시간/7일/90일 및 짧은 파일럿 기간 제안은 미승인이다. 실제 승인된 기간과 이관/반출 조건이 정해지기 전에는 값을 기입하지 않는다.

## 4. 증빙 12개 전부 대기(실제 완료 없음)

템플릿에 이미 정의된 역할은 조직 내 실제 담당자 지정 전의 책임 구분이다. 모든 상태 pending, evidenceRef/checkedAt=null로 남겼다. 이름·연락처·사번·서명·키·토큰·교육생 ID 또는 실제 자료를 공개 저장소나 계획 JSON에 적지 않는다.

| 증빙 항목 | 역할 | 다음 필요 증거 |
| --- | --- | --- |
| sourceRights | content_expert | 공식 판본·출처/교육·배포 권한 및 정확한 판본 검토 |
| consentAndPrivacy | privacy_owner | 최소수집·동의/철회/익명 집계의 독립 검토 |
| projectIsolation | service_owner | 격리된 실제 승인 범위·환경 확인 |
| budgetAndStopProcedure | finance_owner | 비용 한도/알림/중단 정책의 승인 |
| iamAndSecretStorage | security_owner | 인증·임시 접근·권한 경계/비밀 관리 |
| cloudAdapterAndApprovedOnly | developer | 실제 관리형 어댑터·승인 콘텐츠·철회/최신성 확인 |
| authenticatedStagingSmoke | developer | 승인된 격리 환경의 독립 인증/흐름 검증 |
| ttlAndRecursiveDeletion | privacy_owner | 승인된 실제 보존 및 재귀 제거·재사용 코드 보존 검증 |
| redactedLoggingAndAlerts | security_owner | 원시 응답·개인정보·토큰이 없는 로그/경보 |
| canaryAndRollback | service_owner | 제한 검증, 중단, 복구 및 구버전 차단 |
| physicalPilot | facilitator | 물리 단말·망·동의 단계별 5–10→30→100명 실증 |
| releaseSignoff | release_owner | 독립 빌드/릴리스/증거 pin, 실제 최종 승인 |

## 5. 실제 실행한 읽기 전용 검증 결과

기존 checkout의 `staging-preflight.mjs`를 제안서 파일 1개 인수로 호출했다. 실제 이벤트 파일·신뢰키·릴리스 증명 파일을 제공하지 않았고 기본 현재 bundle만 구조 점검했다.

```sh
# 로컬 개발 체크아웃에서만 실행 (경로는 제안서 위치로 대체)
CONTENT_PUBLIC_SOURCE_HOSTS='' node staging-preflight.mjs STAGING_PLAN_PROPOSAL.json
```

- CLI exit 2(설계상 배포 항상 차단), **NOT_READY / BLOCKED / deployAllowed=false**.
- 스테이징 증빙 완료 **0/12**, 대기 12, 실패 0; 미결 구성 **16개**.
- 기존 23개 null 구성 중 릴리스 메타데이터 3개와 용량 계획 4개(null이었던 값)만 채웠다. 기존 maxParticipants/pollIntervalMs는 제안으로 낮췄다. 줄어든 7개 null은 **승인 완료 또는 증거 충족을 의미하지 않는다**.
- 검증된 현행 게시 팩 0; 독립-release proof 미제공, 실제 클라우드 어댑터 미구현, 배포 미승인 유지.
- networkCalls / writes / deletes / billingActions = 0. 계획 파일과 결과 파일 로컬 작성 외 서비스 연결·변경 없음.
- 결과 JSON을 파싱해 상태·증빙 수·미결 필드 수·예상 요청 수 일치, 위 차단 코드 보존과 0 실행 수를 검증했다.

파일 SHA-256:
- STAGING_PLAN_PROPOSAL.json: 7c6a52202ad7b209811c1bedd0c6b398a005100f2a44e34e5e68142d778808a4
- STAGING_PLAN_PREFLIGHT_RESULT.json: ac64d7f9c09f1dd64ba61aa662255015ef7fd00abeac7a689dc17e31be6637a0

## 6. 권고할 다음 의사결정

1. 비공개 가상 시연 및 첫 공통 가상 팩 전문가 검토 먼저. 실제 출처 및 승인 주체 지정. 실제 OPIS 자료/원문 수집·반입은 명시적 별도 승인 후.
2. 사설 LAN 개발 리허설은 승인된 망/장비/장소/시간 및 가상 자료만. 실제 참여·교육장 테스트를 승인하지 않았다. 개발 프리뷰와 실제 참가자 세션 혼용 금지.
3. 관리형 스테이징은 위 16개 미결 구성 검토 및 담당 지정 이후 별도 설계·보안·비용 승인. 실제 클라우드 계정 생성, 외부 연결, 결제/작동, 운영 배포는 미승인. 현재 합성 스테이징 모듈로 실제 운영을 시작하지 않는다.
4. 실제 전용 런타임과 독립 최신 승인·릴리스 증거를 갖춘 뒤 각 12개 증빙을 검토·입력. 파일럿별 별도 승인 및 동의 아래 순차 실증. **운영은 모든 독립 게이트 및 최종 승인 이전까지 NO-GO.**
