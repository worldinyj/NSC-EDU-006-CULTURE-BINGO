# CULTURE BINGO | v0.5.6 사전 인수 일관성 점검
**실행 결과: HANDOFF_BLOCKED / NO-GO.** 별도 읽기 전용 점검으로 기존 v0.5.3 staging plan과 최신 v0.5.5 기록 사이의 부재·불일치를 발견하기 위한 도구이다. 기존 staging/pilot/content 검증기와 중복 구현하지 않고 그대로 호출한다. 사용자·클라우드·권한·배포·과금·실데이터를 연결하지 않는다.

## 실행
기존 NSC-EDU-006 작업 폴더 구조와 Node 의존성, Git 있는 로컬 코어 사본이 필요하다. 이 파일만 독립 배포 실행파일로 보지 않는다.

```sh
cd nsc-edu-006/next-v0.5.6/preflight
node --test handoff-preflight.test.mjs
node handoff-preflight.mjs
```

Exit 2는 올바르게 실행된 영구 배포 불허 결과이고, 1은 입력/파일/증거 불일치 또는 읽기 오류로 실패한 상태이다. CLI는 외부 경로·승인 플래그를 받지 않는다. 어떤 입력에도 배포 허가 또는 실제 참가 허용을 반환하지 않는다. 출력은 고정 상태/집계/불일치 코드만 나타낸다.

## 이번 실제 결과
- 기존 handoff 파일 6개 SHA256 고정 검증 및 로컬 tracked Git tree 일치 확인. 원격 commit의 실시간 상태를 새로 검증하거나 원격 작업은 하지 않았다. Local HEAD와 기록된 remote commit이 다를 수 있으며 동일 tree 검사는 원격 존재 증명과 다르다.
- v0.5.5 실제 handoff의 release pin은 이전 v0.5.3 staging plan의 commit/tree와 일치하지 않는다. 승인 증거에 연결하는 최신 후보 pin은 실제 별도 승인자가 마련해야 한다. 기존 이전 계획에는 손대지 않는다.
- 기존 staging validator로 재평가: 구성 미결 16개, 실제 증거 0/12, 실제 cloud adapter 및 승인 부재. 기존 비용 설계를 재승인/업데이트하지 않았다.
- v4 검토 보관함 실제 승인 이벤트/서명/evidence 없음. 5팩, 18판본, 검증 가능한 release 0. Active base bundle SHA는 기존 고정값과 동일. 실제 서명자 신원/자료권리는 별도 미검증.
- 물리 파일럿 blank template validator 결과 valid하지만 NO_GO, 최근 모바일 보조 체크 23건 전부 not_run. 파일 구조의 유효성은 물리 실증이 아니다.
- 최신 core의 emulator guard 유효 합성 설정 1개, 실제 모드/프로젝트/외부 DB 호스트/credential 환경변수 위조 4개 각각 확인. deny-all 규칙 텍스트도 확인했다. 이는 실제 IAM, 네트워크, 운영 Firestore Rules 배포 증거가 아니다.
- 이전 기록의 합성 IAP/Firestore/React 응답소실 재접속 프로토타입은 canonical 운영 통합이 아니다. 두 패키지·해시를 각각 유지한다.
- 테스트 **5/5 PASS (실패·생략 0)**, CLI exit 2. 이 결과는 자동 검증 품질 개선이며 운영 인수 진척을 높이지 않는다.

## 남은 실제 승인 단계
1. 독립 승인권자에게 기존 staging release pin과 신규 정확한 artifact를 대조하여 권리·승인·철회·content pin의 별도 결정 요청.
2. 격리 프로젝트, 제한 HTTPS, 비용 및 보안/망/신원 권한을 승인된 비공개 기록에 확보. 재검토 전 실제 provisioning 금지.
3. 승인된 실제 adapter/identity/IAM/보안경계/보존·정리·비용 중지 검증. 로컬 합성 프로그램을 운영 모드로 치환하지 않는다.
4. 기존 모바일 보조 체크(실제 IAP·QR·iOS/Android·lost acknowledgement)와 물리 증거 workbook에 따라 승인된 실기 진행. 0/3 유지. 운영 배포는 별도 release 승인 후에만 검토.

이 보고서에 실제 프로젝트 ID, 계정, URL, 키, QR, 응답, 개인 증거를 기록하지 않는다. 공식 요금·구성 변경 여부는 이 오프라인 점검 범위 밖이다.

### 독립 검토자에게 전달할 unsigned pin 갱신 준비
| 항목 | 이전 staging plan pin (그대로 보존) | v0.5.5 handoff 기록상 후보 pin (미검증·미승인) |
|---|---|---|
| application version | 0.5.3-dev | 0.5.3-dev |
| source commit | 9846b36e425ea52bcdc6b1b6a5102b705f9a6ae5 | 7b48ec4282ace78f9d922c8a9669b0e3675c25d9 |
| source tree | 65f8a04a472e21d6f5a1607cb2fac9670429d04f | a2cd0982e491dc619099b37c5aa35f43a67f7de7 |
| core source archive SHA256 | 별도 과거 기록 | 007d235f7961485ad1bddc5fe32a861788ff2c0a638a050501b093a67a3ab6b9 |

v0.5.5는 개발 handoff 표기로 package 자체 버전과 다르다. branch alias는 이동 가능하므로 승인 신원/증명이 아니다. 이 표의 candidate commit은 이전 전달 기록에 있는 값이며 원격에서 독립 재조회하지 않았다. 로컬 tracked tree만 동일함을 검사했다.

1. 권한자가 독립적으로 정확한 commit/tree 및 archive를 검증하고 해당 snapshot에서 승인 검토 여부를 판단한다. 서명자/권리/evidence 자체가 없으면 검토 미진행 상태로 유지한다.
2. 별도 새 planning draft 파일을 만들고 release 후보 tuple을 넣되 기존 staging plan, evidence logs, approval artifacts는 덮어쓰지 않는다. 모든 실제 증빙 및 승인 상태는 새 후보에 대해 다시 pending으로 둔다. 부재한 값은 null이며 이전 문서의 승인 상태를 복제하지 않는다.
3. 해당 새 planning draft와 독립 검증한 release proof tuple을 기존 staging-preflight API에 넣어 일치 여부를 확인한다. 일치하더라도 승인 검증·실제 adapter·보안/권한/비용·실기 단계가 남으며 deployAllowed는 false이다.
4. 본 검사는 기존 기록의 불일치를 감지하는 용도이므로 unsigned candidate 파일로 기존 입력을 치환하지 않는다. 향후 새 handoff 자체가 검증될 때 별도 버전의 점검기를 갱신한다.

### 압축 파일을 받은 경우
압축에는 다음 4개 파일만 들어 있으며 기존 큰 저장소/콘텐츠/승인 자료를 복제하지 않는다. 아래 위치에 풀어 실행한다. 상대경로가 의도적으로 고정되어 있어 해당 폴더를 임의 변경하면 실행 실패한다.

```
nsc-edu-006/
  common-design-v0.5.5/     # 로컬 Git checkout + node_modules
    staging-preflight.mjs
    pilot-evidence.mjs
    content-review-queue.mjs
    firebase-emulator-guard.mjs
    firestore.rules
    content-bundle.json
  handoff-classroom-v0.5.5/ # 기존 SHA 고정 handoff 6파일
  staging-proposal-v0.5.3/STAGING_PLAN_PROPOSAL.json
  physical-pilot-evidence-kit-v0.5.3/PILOT_EVIDENCE_BLANK_TEMPLATE.json
  content-v4-review/BINGO_V4_CANDIDATE_ARCHIVE.json
  next-v0.5.6/preflight/    # 이번 4파일
```

기존 core checkout의 모듈 의존성(firestore Admin SDK 포함)은 설치된 로컬 환경을 사용한다. 이 스크립트는 패키지 다운로드, SDK 초기화, Firebase/Firestore 연결을 수행하지 않는다. Git은 로컬 읽기 전용 tree/diff 확인에만 사용한다.
