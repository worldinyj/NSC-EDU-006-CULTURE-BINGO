# CULTURE BINGO | 2027-01-01 교육장 인수 준비
**개발용·미승인·실제 교육장 연결 금지.** 앱 v0.5.3 및 활성 v1은 변경되지 않았고 v4는 별도 미승인 후보이다. 이 패키지는 클라우드 서비스나 실제 사용자 데이터를 사용하지 않는다.

|트랙|산출물|실제 검증 범위|
|---|---|---|
|승인 상태 영속성|staging-checkpoint-prototype/|로컬 SQLite 별도 프로세스 재시작·동시 CAS, 폐기·손상 차단 6/6|
|격리 환경 준비|staging-implementation-prep-v0.5.3/|16개 구성 중 13개 제안과 3개 실값 미정, 체크리스트 검증 5/5|
|기준자료|staging-proposal-v0.5.3/, validation/v030/|v0.5.3 고정 개발 소스의 최소 읽기 전용 사본과 원 제안 그대로|

원본 앱 개발 브랜치: dev/learning-guide-v0.5.3, 커밋 9846b36e425ea52bcdc6b1b6a5102b705f9a6ae5. 원 제안 브랜치: docs/staging-proposal-v0.5.3, 커밋 26a4498912ac3e61eaece0e7afc1e85972df023b. 이 압축파일은 소스 전체나 설치 실행본이 아니다.

Node.js v24.24.0 실제 재현:
```sh
node --test staging-checkpoint-prototype/synthetic-checkpoint.test.mjs
node --test staging-implementation-prep-v0.5.3/validate-staging-readiness.test.mjs
node staging-implementation-prep-v0.5.3/validate-staging-readiness.mjs
```
마지막 명령은 정상적으로 미승인 BLOCKED / exit 2를 반환해야 한다. 합성 체크포인트는 기존 런타임과 연결하지 않으며 독립 지속 신뢰기관·전체 DB 롤백·다중 호스트·실제 승인 검증은 미완료다.

결정 우선순위: 별도 콘텐츠 전문가와 권리 확인 → 파일럿 담당자·격리 프로젝트·사설 HTTPS 테스트망·비용 한도 승인 → 실제 관리형 어댑터 구현 및 검증 → 5~10명에 한정한 별도 동의 실기기 파일럿. 예산/비용·부서 승인·실제 프로젝트/개인정보는 이 제안에 입력하지 않는다. 실제 운영 승인 0/12, 실기기 시험 0/3, 콘텐츠 승인 0/5. P0 90.9%, P1 66.7% 유지.
