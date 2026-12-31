# CULTURE BINGO | 개발 진행 현황
2026-12-31 · NSC-EDU-006 · v0.4.1-dev · deadline coordination candidate

**최초 필수 P0 계획 진척: 81.8%** (31 완료, 10 부분, 3 미완료 / 44개 동일 가중치).
상세 Task ID별 현황은 [DEVELOPMENT_PROGRESS_v0.4.0-dev.md](DEVELOPMENT_PROGRESS_v0.4.0-dev.md) 참조.

- React/TypeScript 실행 소스, 공개 GitHub 개발 브랜치, AI Studio 비공개 시연 및 로컬 Firebase Auth/Firestore 구현.
- 100명·5라운드 연속 리허설: 조회 12,240/12,240, 제출 490/490, 실천 100/100 및 서버 재시작 복구, 최종 서버 p95 340ms.
- 실제 AI Studio 모바일 미리보기 375×667에서 선택·접수·공개 전 비공개·해설 공개 및 회전 확인. 물리 단말과 교육장망 미검증.
- [Firestore 조회 최적화 및 자동 마감 검증](FIRESTORE_COUNT_OPTIMIZATION_v0.4.0-dev.md).
- [자동 마감 분산 조정 검증](DEADLINE_COORDINATION_VALIDATION_v0.4.1-dev.md): 100명+강사 2 화면, 306/306 조회 2회, p95 969/753ms, 정확한 지연 거부 및 장애 상태 복구. 전체 회귀 34/34.
- [운영 준비 체크리스트](OPERATIONS_READINESS_v0.4.1-dev.md): 콘텐츠 검토, 익명 집계, 실물 단말·교실망, 인증·TTL, 비용/배포 승인 필요.
- 실제 콘텐츠 전문가 승인, 운영 스테이징 및 외부 배포·비용, 개인 실천 익명 집계와 접근성 상세 기준은 추가 작업.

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
