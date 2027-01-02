# CULTURE BINGO | 개발 진행 현황

> 2027-01-02 · v0.5.22-dev: AI Studio 미리보기에서 OPIS 팩 한 라운드를 돌려 본 뒤 고친 것 2건 — OPIS 팩이 "가상 팩"으로 표시되던 것을 "공개 사건보고서 기반 팩"으로, 7라운드 팩을 8라운드 기본값으로 만들 때 실패하던 것을 팩에 맞는 라운드 선택으로. 팩 목록에 "공개 사건보고서" 표시, OPIS 팩 브라우저 E2E 추가.
> 2027-01-02 · v0.5.21-dev: Robert 소유자 승인(13:26)으로 OPIS 3팩을 개발판(AI Studio 미리보기·npm run start:opis)에서 켬. 공개 직후 화면에 근거 보고서 제목·관리번호 표시. 기본 번들·npm start는 가상 팩만 유지, OPIS_PACKS=0으로 끔. 전문가 검토·원문 PDF 대조는 남음.
> 2027-01-02 · v0.5.20-dev: KINS OPIS 공개 사건 10건(인적 7·전기·계측·기타 3) 사건요약을 읽고 행동 중심 교육 초안 3팩(타일 27·라운드 22, 8원칙·20속성) 작성, 라운드마다 OPIS 관리번호·보고서 출처, 화면 문장에는 호기명·날짜·수치 없음. content-drafts/opis/, 활성화 안 함(전문가 검토·발행 승인 전). 근거문서 권리는 Robert 판단으로 해결. CI 보존 정리 테스트를 전용 데모 프로젝트로 분리.
> 2027-01-02 · v0.5.19-dev: 보존 기간 권장안을 개발 기본값으로 반영하고 Emulator 전용 정리 작업 추가, 가상 콘텐츠 초안 v4(새 7팩·56라운드, 활성화 안 함), 접근성 트리 점검.
> 2027-01-02 · v0.5.18-dev: 상용 수준 품질 보강 — 입력 내성·보안 헤더·npm audit·CodeQL·WebKit·움직임 줄이기·30분 soak. 끝난 세션이 자리를 차지하던 문제, 설정 확인 전 참가 오류, 시작 뒤 강사 화면 QR 수정. 강사 안내서·운영 준비표 추가. 진척도 P0 90.9%·P1 66.7% 유지(남은 항목은 승인·실기기 필요).
> 2027-01-02 · v0.5.17-dev: 접근성 점검(9개 화면 이름표·대비·lang, 키보드만으로 참여, 프로젝터 1080p 18px 이상)과 20명 브라우저 수업 점검 추가. 프로젝터 작은 머리글(12·14px) 수정. CI 3개 작업 통과.
> 2027-01-02 · v0.5.16-dev: 실제 Chromium 점검 확장(휴대폰 화면 44px·가로 스크롤, 새로고침·오프라인 복구, 모의 미리보기 프로젝터), 휴대폰 직접 점검표 docs/PHONE_CHECK.md. AI Studio는 큰 단계에서만 동기화(현재 c7e99da).
> 2027-01-02 · v0.5.15-dev: GitHub Actions CI(기본 테스트·실제 Emulator 9개·실제 Chromium 교실 E2E) 추가, 3개 작업 모두 통과.
> 2027-01-02 · v0.5.14-dev: 실제 Firebase Auth·Firestore Emulator 통합 9/9 통과(프로젝터 연결 코드 신규 포함). 소규모 보호 규칙에 맞게 통합 테스트 기대값 5개 수정. 헤드리스 브라우저 E2E는 이 환경에서 Chromium을 받을 수 없어 not_run.
> 2027-01-02 · v0.5.13-dev: 실제 Chrome(AI Studio 미리보기)에서 강사 탭 → 별도 프로젝터 탭 6자리 코드 연결·라운드 표시 확인, 코드 칸 자동완성 오버레이 수정.
> 2027-01-02 · v0.5.12-dev: 프로젝터 6자리 연결 코드(로컬·Firebase·AI Studio 미리보기, 1회용·10분·시도 제한), 회귀 287/287 (로컬)·286+1 not_applicable (관리형).
> 2027-01-02 · v0.5.11-dev: Firebase(Firestore) 모드 프로젝터 전용 권한(해시 저장·다중 서버 공유·폐기), 강사 링크 카드 UI 테스트, 회귀 283/283 (로컬)·282+1 not_applicable (관리형). 실제 Firestore Emulator는 not_run.
> 2027-01-02 · v0.5.10-dev: 프로젝터 별도 읽기 전용 권한, QR PNG 여백 정확히 4모듈, 회귀 281/281 (로컬)·280+1 not_applicable (관리형).
> 2027-01-02 · v0.5.9-dev: [관리형 환경 인수 분리·라운드 정책](MANAGED_ACCEPTANCE_v0.5.9-dev.md). K_SERVICE 회귀를 로컬 positive/관리형 negative로 독립 인수, 기본 60초, 공개 분포 소규모 보호 강화, 마감 경합·원칙 40속성 고정 검사. 전체 회귀 277/277(로컬), 관리형 276+1 not_applicable. P0/P1 가중 점수는 실제 승인·실기 증거 필요 항목이 남아 90.9%/66.7% 유지. 운영 NO-GO.
2026-12-31 · NSC-EDU-006 · v0.5.3-dev · classroom learning guide and offline expert worksheet

**필수 P0 계획 진척: 최신 동기화 검증 후 90.9%** (36 완료, 8 부분, 0 미착수 / 44), 동기화 전 89.8%. **P1 확장: 66.7%** (1 완료, 2 부분, 0 미착수 / 3). 수업 학습 안내와 오프라인 전문가 검토표 개선, 실제 자료 권리/전문가 승인·게시/관리형 운영 미완료로 동일 점수.
상세 Task ID별 현황은 [DEVELOPMENT_PROGRESS_v0.5.3-dev.md](DEVELOPMENT_PROGRESS_v0.5.3-dev.md) 참조.

- React/TypeScript 실행 소스, 공개 GitHub 개발 브랜치, AI Studio 비공개 시연 및 로컬 Firebase Auth/Firestore 구현.
- 100명·5라운드 연속 리허설: 조회 12,240/12,240, 제출 490/490, 실천 100/100 및 서버 재시작 복구, v0.4.2 최종 서버 p95 365ms.
- 실제 AI Studio 모바일 미리보기 375×667에서 선택·접수·공개 전 비공개·해설 공개 및 회전 확인. 물리 단말과 교육장망 미검증.
- [Firestore 조회 최적화 및 자동 마감 검증](FIRESTORE_COUNT_OPTIMIZATION_v0.4.0-dev.md).
- [자동 마감 분산 조정 검증](DEADLINE_COORDINATION_VALIDATION_v0.4.1-dev.md): 100명+강사 2 화면, 306/306 조회 2회, p95 969/753ms, 정확한 지연 거부 및 장애 상태 복구. 전체 회귀 34/34.
- [실천 카드 마무리](PRACTICE_DEBRIEF_v0.4.2-dev.md): 강사 별도 마감, 가상 클래스 익명 요약, 소수 보호, 선택 잠금, React/레거시 표시. 38/38 회귀 및 100명 실제 Auth/Firestore emulator 동시 마감·재시작 검증 통과.
- v0.4.3 병렬 3개 작업: [콘텐츠 반입/검토/판본](CONTENT_INTAKE_v0.4.3-dev.md), [보존 점검](RETENTION_POLICY_v0.4.3-dev.md), [접근성 검증](ACCESSIBILITY_AUDIT_v0.4.3-dev.md). 60/60 통합 회귀, build/lint, 실제 격리 Firestore Emulator 콘텐츠 8/8 및 보존 9/9 확인.
- v0.4.4 병렬 3개 준비: [5팩 전문가 검토서](CONTENT_EXPERT_REVIEW_PACKET_v0.4.4-dev.md), [스테이징 사전점검](STAGING_READINESS_v0.4.4-dev.md), [실단말 파일럿 수용기준](PILOT_ACCEPTANCE_v0.4.4-dev.md). 전체 회귀 82/82 및 실제 로컬 Auth/Firestore 1/1. 현재 실제 콘텐츠 승인 0팩, 스테이징 운영 승인 0/12, 실제 파일럿 0/3, 운영 NO-GO.
- v0.4.5 병렬 3개 작업: [검토 증빙 워크플로](CONTENT_APPROVAL_WORKFLOW_v0.4.5-dev.md), [오프라인 스테이징 계약](STAGING_ADAPTER_v0.4.5-dev.md), [교실 모의 리허설](CLASSROOM_REHEARSAL_v0.4.5-dev.md). 8/30/100명 합성 루프백 687/687 정상 접수, 늦은 접수 3건 거부, 현장 검증 미실행. 실제 팩 승인 0, 스테이징 0/12, 파일럿 0/3 유지.
- v0.4.6 관리자 확장: [콘텐츠 검토 작업대](CONTENT_WORKBENCH_v0.4.6-dev.md), [스테이징 증빙 연결](STAGING_EVIDENCE_BRIDGE_v0.4.6-dev.md). 명시적 localhost 개발용 후보 검증, preview에서는 가상 예시만 표시하며 실제 파일의 전송·승인·게시·저장 불가. 실제 운영 승인 미완료.
- v0.4.7 확장: [가상 후보 수정·내보내기](CANDIDATE_REVISION_v0.4.7-dev.md), [교육생 개인 복습](LEARNER_REVIEW_v0.4.7-dev.md). 실제 콘텐츠 승인·게시·활성 게임·실사용자 자료에는 반영하지 않음.
- v0.4.8 확장: [강사 조작 협동 빙고](TEAM_BINGO_v0.4.8-dev.md), [익명 학급 집계 내려받기](AGGREGATE_EXPORT_v0.4.8-dev.md). 9개 독립 가상 단서와 마감된 소수보호 집계 JSON만, 추가 네트워크/개인정보/점수·팀순위 없음. 운영·현장 검사 미실행.
- v0.4.9 확장: [OPIS 콘텐츠 반입 체계](OPIS_CONTENT_PIPELINE_v0.4.9-dev.md), [행동 중심 AI 분석 교환 프롬프트](OPIS_AI_INTAKE_PROMPT_v0.4.9-dev.md). 합성 출처·가상 후보만 링크 검증, 기존 게임 불변, 실제 OPIS 자료/권리·현장 검증 미실행.
- v0.5.0 개발: [판본 변경 이력·읽기 전용 전문가 검토 대기열](CONTENT_REVIEW_QUEUE_v0.5.0-dev.md). 실제 승인/발행 없음. 안전한 변경 요약만 제공. 별도 출처 재발행 점검은 문서 해시와 인쇄 라벨/PDF 실제 페이지 변경 시 재대조 필요를 표시한다(합성 검증).
- v0.5.1 개발: [증빙에 연결된 합성 스테이징 세션 런타임](STAGING_RUNTIME_v0.5.1-dev.md). 정확한 팩·판본·콘텐츠·증빙 해시 선택, 별도 메모리 세션, 명시적 합성만 실행. 실제 운영·스테이징 금지 유지.
- v0.5.2 개발: [승인 최신성·판본 변경·보존 정책 합성 검증](STAGING_LIFECYCLE_v0.5.2-dev.md). 별도 합성 권위 상태의 서명·최신성·역행 방지 및 기존 세션 차단, 검토된 가상 인벤토리의 예상 정리 검증. 실제 신뢰권한/데이터 삭제/운영 배포 없음.
- v0.5.3 개발: [수업 학습 안내·오프라인 전문가 검토표](LEARNING_GUIDE_v0.5.3-dev.md). 9칸은 전체 원칙 평가가 아니며 정답 공개 이후에만 근거·대안·실천 습관 토론을 안내한다. 실제 콘텐츠 승인은 별도.
- [운영 준비 체크리스트](OPERATIONS_READINESS_v0.4.1-dev.md)는 이전 버전 기록. 남은 콘텐츠 검토, 실물 단말·교실망, 인증·TTL, 비용/배포 승인과 새 집계 정책의 운영 검토 필요.
- 실제 콘텐츠 전문가 승인, 운영 스테이징 및 외부 배포·비용, 실천 집계의 운영 정책 및 접근성 상세 기준은 추가 작업.

---

## 이전 기록 (v0.2)


| 단계 | 상태 | 산출물 |
|---|---|---|
| 1~4. PRD / TRD / UX/UI / Task List·콘텐츠 | 완료 | docs/, 콘텐츠 및 기획 ZIP |
| 5. 로컬 MVP v0.1 | 완료 | NSC-EDU-006_local_MVP_v0.1.zip |
| 6. v0.2 지속성·권한·Firebase 준비 | 완료(로컬) | [v0.2 소스 ZIP](NSC-EDU-006_local_MVP_v0.2.zip), [테스트](MVP_TEST_RESULTS_v0.2.txt), [README](MVP_README_v0.2.md) |
| 7. 실제 브라우저·Firebase SDK/Emulator·React/TypeScript·AI Studio 통합 | 미완료 | 실제 실행 환경 필요 |

추가 구현: 원자적 로컬 상태 저장, 서버 재시작 후 판/접수/타이머 복구, 인증 토큰 해시 저장·로그아웃 폐기, 강사 재로그인 세션 목록, 손상 데이터 fail-closed, 파일 단일 프로세스 락.
검증 9/9 Node 테스트 통과: 실제 루프백 HTTP 가상 100명 저장·재시작 후 100/100 정확 집계, 토큰 원문 미저장, 재로그인/폐기, 종료/중복, 렌더링 계약, 보안 API. 전원은 실제 스마트폰이 아닌 가상 HTTP 요청이다.
실제 Chromium E2E 실행 시도했으나 바이너리 누락으로 미검증. E2E 스크립트 포함. Firebase SDK/Emulator는 연결/실행하지 않고 deny-all Rules 초안/Emulator 설정·통합 기술 가이드만 작성했다. 현 소스는 로컬 개발용이며 공개 배포 금지.
