# NSC-EDU-006 CULTURE BINGO | 데이터 보존·개인정보 최소화 준비
v0.4.3-dev · 2026-12-31 KST · 개발환경 전용

## 1. 현황과 경계
현재 에뮬레이터용 FirestoreGameRepository는 모든 세션의 생성 시각 기준 `expiresAt`(epoch milliseconds)을 검사하며 기본 4시간 후 입장·상태·제출 등 접속을 차단한다. 이는 게임의 개발용 세션 만료로, 실제 기관의 데이터 보존 승인이나 물리 삭제를 의미하지 않는다. 기존 로컬 메모리 게임은 만료 시 메모리 세션 및 관련 참가코드를 정리한다. Firestore에 부모 문서 삭제만 요청해서 하위 컬렉션이 함께 삭제되리라고 가정하지 않는다.

1–6장은 **읽기 전용 정리 후보 점검(dry-run)과 가상 입력의 무삭제 시뮬레이션**(`retention-preview.mjs`)을 다룬다. 로컬 Firestore Emulator에서의 실제 삭제는 문서 끝 v0.5.19 절의 `retention-apply.mjs`만 수행한다. 실제 DB 삭제·TTL/스케줄러 설정·실제 계정 정리·프로덕션 연결은 구현하거나 수행하지 않는다. 실제 데이터에 대한 조회·삭제·운영 자격 증명 변경은 별도의 책임자 승인 및 운영 설계가 필요하다.

## 2. 보존 정책 (2027-01-02 개발 기본값으로 수락)
기존 TRD 7장을 기준으로 한 아래 보존기간은 2027-01-02 **개발 기본값으로 수락**되었다(추후 변경 가능). 에뮬레이터에서만 적용하며, 실제 DB 적용은 별도 승인 전까지 하지 않는다. 미리보기 보고서는 이를 `policy: 'dev-default-accepted-2027-01-02'`, `realDatabaseApproved: false`로 표시한다.

| 대상 | 제안 | 검토/조치 |
|---|---|---|
| 세션 접근 | 수업 종료 후 24시간 이내 또는 기관 승인 시간을 기준으로 차단 | 현재 개발용 4시간 expiry와 구분, 실제 종료 시각과 절대 만료 정책을 설계 |
| 개인 참여·판·제출·실천 선택·세션 이벤트 | 7일 이내 제거(기준: 종료·취소 시각, 없으면 생성 시각; 끝나지 않고 방치된 세션은 생성 후 7일) | `participants`, `rounds/*/submissions`, `practice`, `events`와 부모/비공개 snapshot을 포함한 삭제 검증 |
| 공개 가능한 익명 집계 | 개발 기본값은 저장 안 함; 켜면 최대 90일 | 독립적으로 승인된 정적 집계만 이관; 소집단/개인 추정 가능한 집계는 저장·반출하지 않음 |
| 참가코드 | 연결된 세션 만료 및 코드 재사용 확인 이후 정리 | 코드가 새 세션을 가리키면 보존 |
| 프로젝터 연결 기록(`projectorCapabilities`, `projectorPairs`) | 세션 삭제 시 함께, 또는 만료 후 해당 세션이 없으면 제거 | 해시 id에 세션 id·강사 UID를 담음; 보고서에는 건수만 |
| Firebase 익명 인증 계정 및 토큰 | 세션 사용 목적에 필요한 기간만 | 별도 계정·토큰 수명, 여러 세션 연계, 권한 및 비활성화 검토. 본 모듈의 범위 아님 |
| 콘텐츠·출처·검토 승인 기록 | 운영 책임자의 문서관리 정책 승인 | 참가자 데이터와 분리; 팩 승인/철회 이력과 강사 allowlist는 정리 대상에서 제외 |

## 3. 후보 판정 및 검증 가능한 범위
`retention-preview.mjs`는 로컬 Firestore Emulator의 루프백 호스트, 명시적 FIREBASE_EMULATOR_MODE=1, demo-* 프로젝트 및 실클라우드 자격 증명 부재를 기존 가드로 확인한다. 기본 CLI에는 실행/삭제 옵션이 없다.

- 세션 루트는 `sid`, `code`, `status`, `expiresAt`, `createdAt`, `finishedAt`, `cancelledAt`만 projection한다. 참가코드는 `sessionId`, `expiresAt`만 조회한다.
- 후보는 `FINISHED` 또는 `CANCELLED`이며 `expiresAt <= now`인 세션, 그리고 끝나지 않은 채 접속이 만료되고 기준 시각(`createdAt`, 없으면 `expiresAt`)에서 7일이 지난 방치 세션(`abandonedCandidates`로 별도 집계)이다. 7일이 안 된 만료 비종료 세션, 아직 만료되지 않은 종료 세션, 일관성이 깨진 메타데이터는 별도 집계 후 보류한다.
- 후보의 하위 컬렉션을 실제 Admin SDK 참조 목록(`listCollections`, `listDocuments`)으로 재귀 점검한다: `private/content`, `participants/*`, `rounds/*`, `rounds/*/submissions/*`, `rounds/*/results/aggregate`, `practice/*`, `events/*`. 새로운 미인식 경로나 중복·불완전 목록·한도 초과가 있으면 해당 후보 또는 전체 점검을 보류·실패 처리한다.
- 명시적으로 연결된, 만료된 동일 참가코드만 후보에 포함하며 재할당된 코드는 남긴다. 다른 연결코드가 있거나 만료 시각이 불일치하면 해당 세션을 보류한다. 연결이 없거나 루트가 없는 코드는 참고 수치만 집계하며 삭제하지 않는다.
- **로그에는 실제 session ID, 참가코드, UID 가명, 개인판, 답변, 선택, 팩 본문, 비밀값, DB 경로·SDK 오류가 들어가지 않는다.** 보고서는 유형별 후보 문서 참조 수와 보류 원인 수, 0 writes/0 deletes라는 집계만 반환한다. 점검 보고서 역시 승인된 관리자만 접근하도록 한다.
- 대량 데이터에는 상한이 적용된다(세션 250, 참가코드 500, 하위 참조 5,000, 탐색 깊이 6). 상한 초과 시 일부 결과를 삭제 근거로 쓰지 않고 점검 실패 처리한다. Admin SDK 참조 목록은 missing parent placeholder도 반환할 수 있으므로 수치는 참조 수이지 실제 존재 문서·삭제 수·과금량의 확정값이 아니다. 루트 문서 자체가 없는 orphan 하위 데이터는 이 루트 기반 조회로 완전하게 찾을 수 없어 별도 운영 점검이 필요하다.

## 4. 개발 실행 방법 (에뮬레이터에서만)
```sh
# 별도 격리 demo 프로젝트의 로컬 Firestore Emulator가 이미 실행 중일 때 읽기 전용 검사
FIREBASE_EMULATOR_MODE=1 \
FIREBASE_PROJECT_ID=demo-nsc-edu-006-retention-fixture \
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
node retention-preview.mjs

node --test retention-preview.test.mjs
```
실제 운영 DB 또는 업무 증명용 데이터에는 실행하지 않는다. 테스트는 가상 메타데이터·참조만을 이용한다. `simulateSyntheticRetention`은 명시적인 fixture 표기를 확인해 이전 계획과 새 인벤토리의 대상 경로·상태·만료 시각을 비교한 후 동일할 때만 **가상 삭제 수**를 산출한다. 실 DB나 입력 fixture를 변경하지 않으며 실제 삭제 API를 노출하지 않는다. 사용자에게 표시되는 산출물은 개별 경로 없이 집계뿐이다.

## 5. 운영 도입 전 필수 승인 및 추가 작업
1. 보존기간(개발 기본값 수락됨)의 운영 확정, 처리 목적·개인정보 담당자·자료 이관/반출 정책 확정. 종료·취소 시각(`finishedAt`/`cancelledAt`)은 저장하며, 접근 만료를 종료 후 24시간으로 맞추는 스키마는 남은 작업.
2. 안전한 정리 작업의 사전 조회, 만료·종료 상태 검증, 코드 재사용 경계, 상태 변경 또는 처리 도중 서비스 충돌 방지를 실제 DB 트랜잭션·유지보수 락으로 보장하고 승인받기. dry-run 결과를 삭제 권한으로 간주하지 않음.
3. 승인된 로그·삭제 명세, 순서(자식 문서 → 세션 부모, 코드 소유관계 재검증), 실패 시 재시도·부분 완료/재개, 부모 부재 orphan 탐색 및 제어된 감사 기록 설계. 현재 모듈은 실제 삭제 경로/TTL 정책을 변경하지 않음.
4. 운영 환경에서는 별도 최소권한 서버 계정, 보존 설정/백업 정책, 비용, 지역/네트워크, 토큰·익명 계정 수명, 익명 집계의 재식별 위험을 검토. 라이브 환경 시험·스테이징·실제 삭제를 별도로 승인받고 운영 변경 전후에 검증.
5. 학생 본인의 실천 선택과 소집단 정보는 개인 평가·추적 용도로 전용하지 않는다. 관리자 로그도 과도한 상세 필드 저장을 금지하며 보존 승인과 접근 통제 적용.

## 6. 검증
- (v0.4.3 당시) 단위/계약 테스트 8개: 전체 하위 경로/보존 후보 수, 상태·만료 경계, 미인지 경로·불완전 목록, 참가코드 재할당/orphan 보류, 최신 계획 재검증·가상 태그, 에뮬레이터 설정·projection·참조 목록, 입력 한도·시각 검증, CLI fail-closed 검증.
- 별도 opt-in 실제 Firestore Emulator 시험은 완전히 격리된 정확한 `demo-nsc-edu-006-retention-fixture` 프로젝트, 빈 세션/참가코드 컬렉션을 확인한 뒤 가상 fixture만 생성하고 모든 문서가 변경되지 않았음을 확인하는 방식이다. 운영 DB, 사용자 자료, 삭제 테스트는 사용하지 않는다.
- 2027-01-02 후속 반영 후: 미리보기 단위 테스트 11개, 격리 Firestore Emulator 시험 포함 **12/12 통과**.
- v0.4.3 당시 실제 실행 결과: 위 단위 테스트 **8/8 통과**. 추가 격리 Firestore Emulator 시험을 포함해 **9/9 통과**, Node 내부 스크립트 종료 코드 0; 후보 참조 9건, 활성 세션 1건 보류, 가상 fixture 10개 문서 내용 전부 그대로 확인. Auth는 이 조회의 요구사항이 아니므로 실제 실행은 Firestore Emulator만 기동했다. Firebase CLI는 성공한 내부 시험 이후 에뮬레이터 정리 단계에서 별도의 `An unexpected error has occurred` 메시지를 반환했으므로 CLI 자체의 성공은 주장하지 않는다. 운영 환경, 실제 계정/자료/삭제, 스케줄러, TTL 설정은 모두 미검증·미실행.

재현 예(별도 빈 가상 에뮬레이터 프로젝트에서만 실행; 테스트 fixture를 생성하지만 삭제하지 않음):

```sh
firebase emulators:exec --only firestore --project demo-nsc-edu-006-retention-fixture \
  'FIREBASE_EMULATOR_MODE=1 FIREBASE_PROJECT_ID=demo-nsc-edu-006-retention-fixture RETENTION_REAL_EMULATOR_TEST=1 node --test --test-timeout=60000 retention-preview.test.mjs'
```

## v0.5.19 결정과 구현
- 2027-01-02 운영 책임자가 2장의 보존기간 초안(접근 24시간 이내 차단, 참여 데이터 7일 이내 제거, 익명 집계 승인 시 최대 90일, 참가코드는 세션 삭제·재사용 확인 후 정리)을 **개발 기본값**으로 수락했다. 추후 변경할 수 있다.
- `retention-apply.mjs`(`applyRetention`)를 추가했다. 정리 후보 판정은 `retention-preview.mjs`의 판정(`FINISHED`/`CANCELLED`, 접근 만료, 인식된 하위 경로만, 코드 충돌 없음)을 세션별로 그대로 사용한다.
- 참여 데이터 기준: 기준 시각에서 7일이 지나야 삭제한다. 기준 시각은 종료 세션의 `finishedAt`, 취소 세션의 `cancelledAt`이며, 없거나(이전 데이터) 맞지 않으면 `createdAt`, 그것도 없으면 `expiresAt`이다. 그 전에는 종료·취소 세션 모두 `withinParticipantWindow`로 보류한다(예: 2일 전 취소 세션은 보류, 7일 경과 후 삭제).
- 삭제 순서: 하위 문서(`rounds/*/submissions`, `rounds/*/results`, `rounds`, `participants`, `practice`, `events`, `private/content`) → 세션 루트 → 참가코드. 루트와 코드는 한 트랜잭션에서 메타데이터를 다시 확인한 뒤 삭제하며, 코드가 여전히 그 세션을 가리킬 때만 지운다(재사용 코드 보존).
- 진행 중·미만료 세션은 건드리지 않는다. 만료됐지만 종료되지 않은 세션은 생성 후 7일까지 `expiredNonterminal`로 보류하고, 그 뒤에는 방치 세션으로 삭제한다(아래 후속 반영). 실행 상한은 미리보기와 같다(세션 250, 참가코드 500, 하위 참조 5,000, 깊이 6). 두 번째 실행은 0건을 삭제한다.
- 익명 집계는 `policy.keepAggregates: true`일 때만 월 단위 카운트(세션·참여자·라운드·제출·실천 선택 수)로 남기고 90일 후 삭제한다. 기본값은 저장 안 함이며 개인별 값은 저장하지 않는다.
- 출력은 유형별 건수·보류 사유 건수·오류 수뿐이며 세션 ID, 참가코드, UID, 이름, 답변, 경로, SDK 오류문을 남기지 않는다.
- CLI: `node retention-apply.mjs`(기본 `--dry-run`, 계획 건수만 출력) / `--apply`(삭제). 미리보기와 같은 에뮬레이터 가드(FIREBASE_EMULATOR_MODE=1, 루프백 호스트, demo-* 프로젝트, 실클라우드 자격 증명 없음)가 통과해야만 실행한다. 검증: `npm run test:retention-emulator`.
- **Firestore Emulator 전용이다.** 실제 데이터베이스에서 실행하려면 스테이징 결정과 함께 별도의 실행 승인이 필요하다.

## v0.5.19 후속 반영 (2027-01-02, 권장안대로)
- **방치 세션**: `LOBBY`나 라운드 단계에서 끝나지 않은 채 접속이 만료된 세션은 이전에는 계속 남았다. 이제 기준 시각(`createdAt`, 없으면 `expiresAt`)에서 7일(정책의 `participantDataDays`)이 지나면 정리 후보로 보고 같은 순서로 삭제한다. 그 전에는 `expiredNonterminal`로 보류한다. 판정은 `retention-preview.mjs`의 `accessClass`에 있으며 미리보기·적용이 같은 판정을 쓴다. 실행 시 세션 메타데이터를 트랜잭션에서 다시 확인하므로 상태가 바뀐 세션은 지우지 않는다.
- **종료·취소 시각**: `FirestoreGameRepository`(와 메모리 게임)는 종료 시 `finishedAt`, 취소 시 `cancelledAt`을 서버 시각으로 기록한다. 7일 기준은 이 값을 우선하고, 이 필드가 없는 이전 문서는 `createdAt`으로 계속 처리한다.
- **프로젝터 기록**: 삭제된 세션의 `projectorCapabilities`·`projectorPairs`, 그리고 만료됐고 세션이 없는 기록을 지운다. 기록마다 트랜잭션에서 세션 id·만료 시각이 그대로이고 세션 문서가 없는지 다시 확인한다(6자리 연결코드 해시가 새 세션에 재사용된 경우 보존). 출력은 `projectorRecords`의 건수뿐이며 해시·세션 id·UID는 남기지 않는다.
- 익명 집계(켠 경우)에 `sessionsAbandoned` 건수를 추가했다.
- 하위 참조 탐색(`listDescendantRefs`)과 상한(`RETENTION_LIMITS`)은 미리보기에서 내보내 적용 모듈이 그대로 쓴다. 프로젝터 기록 조회 상한은 컬렉션별 1,000건이며 넘으면 `scanCapped`로 표시한다.
- 검증: `npm run test:retention-emulator`(실제 Firestore Emulator, 5개 테스트: 방치 세션 삭제·보류, 프로젝터 기록 정리·보존, 종료·취소 시각 기준과 이전 문서 호환 포함).
