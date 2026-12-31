# CULTURE BINGO | 콘텐츠 반입, 검토, 발행·버전 관리 v0.4.3-dev
2026-12-31 KST. 개발 전용. 10원칙·40속성 사용자 제공 모델 유지. 실제 전문 검토, 공식 판본/이용 권한 확인 및 운영 승인 별도.

## 권장 파일 관리 방식
- **MD**: 보고서 분석, 원문 근거, 사람의 교육적 판단과 토론 질문. 사람 검토용.
- **JSON**: 앱이 읽는 단일 구조화 원본. 사건 분석과 게임 팩은 별개; 안전문화 행동 중심의 가상 상황을 작성한다.
- `content-bundle.json`: 모델, 행동 지침, 기존 팩 버전의 카탈로그. 기존 5팩은 모두 draft. 신규 원본 JSON을 독립 파일로 만들고, CLI가 기존 카탈로그를 변경하지 않은 새 후보 파일을 생성한다.
- 개발 미리보기는 명시적으로 최신 **초안** 판본을 사용하며 기존 세션의 팩 스냅샷은 고정. 팩 목록 표시 버전과 요청 packVersion 불일치 시 409로 세션 생성 거부.
- 발행 가능한 버전은 카탈로그와 분리된 승인 이벤트를 신뢰 키로 검증하여 결정. AI 출력에서 status를 published/approved로 바꾸거나 review 객체를 써 넣는 것은 거부한다. 운영 모드는 이 단계에서 활성화하지 않는다.
- 보고서 원문 PDF와 실제 내부 파일, 개인정보, 작업 상세 절차, 계통/설비의 구체적 취약점은 공개 저장소나 게임 데이터에 넣지 않는다. 교육용 가상 상황·관리/조직 행동 및 공개 출처 메타데이터만 관리한다. 공적 보고서 OPIS 파생 예제라도 전문가 검토 필수.

## 플레이북 (개발자/검토자)
기존 체크아웃에서 실행. 실제 운영용 비밀키나 승인 로그는 별도의 승인된 접근제어 저장소로 관리한다.

```bash
# 1. 기본 카탈로그 검증 (5팩 모두 draft)
node content-review.mjs validate

# 2. 새 JSON 팩을 별도 후보 카탈로그에 추가 (기존 파일 보존, 동일 파일 덮어쓰기 금지)
node content-review.mjs stage content-bundle.json candidate.json staged-bundle.json

# 3. 선택적 개발용 후보 미리보기 (실제 배포 금지)
CONTENT_BUNDLE_PATH=./staged-bundle.json PREVIEW_DEMO_MODE=1 LOCAL_DEMO=1 npm run dev

# 4. 안전문화 전문가가 원본·근거·가상 교육 상황을 확인한 뒤 검토 요청 작성
node content-review.mjs request staged-bundle.json BINGO-DEMO-001 2 review reviewer-key-id '공개자료와 교육 내용 확인' review-request.json

# 5. 검토자 본인이 자신의 별도 Ed25519 개인키로 승인 의사 서명
node content-review.mjs sign review-request.json /secure/reviewer-private.pem review-event.json

# 6. 발행 책임자도 검토 기록을 확인하고 별도 역할 키로 발행 요청 서명
node content-review.mjs request staged-bundle.json BINGO-DEMO-001 2 publish publisher-key-id '교육 발행 검토 완료' publish-request.json
node content-review.mjs sign publish-request.json /secure/publisher-private.pem publish-event.json

# 7. 승인된 저장소에서 관리하는 events.json 배열과 trust.json 배열을 검증
node content-review.mjs verify staged-bundle.json events.json trust.json
```

위 ID/판본/키는 예시이며 실제 승인 키를 생성하거나 서명하지 않았다. `trust.json` 구조는 `[{ "keyId": "...", "role": "reviewer", "publicKeyPem": "-----BEGIN PUBLIC KEY-----..." }, { "keyId": "...", "role": "publisher", "publicKeyPem": "..." }]`. 실제 키는 조직의 승인된 관리 주체가 준비해야 한다. 같은 키 재사용, 역할 불일치, 잘못된 서명, 내용/모델 변경, 발행 전 검토 누락, 상태 역전은 거부. 검토와 발행에 서로 다른 신뢰 키 필요. 철회는 `retire` 이벤트; 최신 발행 판본을 철회해도 과거 판본이 묵시적으로 재활성화되지 않는다. 실제 운영 게시를 통한 공개/배포는 이 코드가 수행하지 않는다.

### 출처 메타데이터
`sourceType`이 `opis_derived` 또는 `mixed`이면 적어도 해당 가상 상황에 `opisSources`를 포함. `eventId, documentTitle, documentType (incident_report/rating_committee/other_public), pageRef, url` 필수. 공개 HTTPS 호스트를 명시적으로 `CONTENT_PUBLIC_SOURCE_HOSTS` 설정으로 허용해야 하며, 허용목록이 없는 경우 출처 필드 반입 거부. URL은 메타데이터로만 검증하고 자동 다운로드·접속하지 않는다. 문서의 공개 여부, 페이지 정확성, 승인된 내용인지 여부는 사람이 확인한다.

## 승인·보안 경계
- Canonical JSON(객체 키 정렬, 배열 순서 보존) SHA-256이 팩의 전체 내용 및 10원칙·40속성 모델/행동 지침 전체에 함께 묶인다. 변경 시 이전 서명 재사용 불가. 중복 version은 거부; 동일 원본의 재입력은 무해; 신규 판본은 다음 정수.
- 검토 이벤트 JSON에는 판본, 해시, 역할 키 ID, 시각·노트, Ed25519 서명만 기록. 개인정보나 비밀키를 넣지 않는다. 승인된 키의 등록/폐기와 실제 신뢰는 운영 권한 정책이 필요.
- 이 오프라인 검증기는 신뢰 키 파일 및 전체 로그가 외부 승인 관리자가 제공한 완전한 기록이라는 전제. 누락되거나 과거로 되감긴 로그를 자체적으로 탐지할 수 없으므로 실제 운영 전에는 서버 권한·불변 감사 로그·키 교체/철회·백업 정책을 별도 검증해야 한다.
- 도구가 서명 확인을 통과해도 교육 내용이 자동으로 올바르다는 뜻이 아니다. 최종 내용 승인과 운영 배포는 별도 판단이다.

## AI에 전달할 복사용 콘텐츠 입력 프롬프트

> 당신은 원자력안전문화 교육 콘텐츠 설계자입니다. 내가 제공한 공개 OPIS 보고서와 교육용 사건 분석 MD, 사용자 제공 한국수력원자력 안전문화 모델 10원칙·40속성 및 직급별 행동지침만 기준으로, 안전문화 행동 학습용 빙고 팩 JSON을 생성하세요. 새 사건이나 원문에 없는 인과관계를 사실로 만들어 내지 마세요. 실제 사건 사실·해석·교육용 가상 상황을 구분하고, 설비 조작·취약점 등 구체적인 운영 세부사항, 개인정보, 내부 자료는 포함하지 마세요. 가상 상황은 현장 소통, 의문 제기, 책임, 학습, 개선 등 비기술적 행동에 초점을 맞추세요. 기존 content-bundle.json의 JSON 필드 구조를 유지하고 packId는 안전한 고유 ID, version은 해당 ID의 다음 정수, status는 draft, review는 null, 개별 reviewStatus도 모두 draft로 두세요. 9개 타일과 5~12개 가상 라운드, acceptedTileIds, 설명, sourceRefs, 의미에 맞는 실제 속성/행동 ID를 포함하고 모든 타일이 적어도 한 라운드에서 학습될 수 있도록 구성하세요. OPIS에서 파생하는 경우 공개 문서의 eventId/documentTitle/documentType/pageRef/url을 별도 opisSources에 기록하고 허용된 공개 HTTPS URL만 사용하세요. 공식 자료 접근이 없는 경우 출처를 추측하지 말고 검토 보류로 표시하세요. 모델 또는 행동지침 자체를 수정하지 마세요. JSON 파일만 생성하고 검토/발행을 자동 승인하지 마세요. 동시에 MD 검토 노트에는 출처·근거·학습목표·모호한 판단·토론 질문을 명시하세요. 콘텐츠는 개별 사람이나 부서의 안전문화 성과 평가 자료가 아닙니다.

## 검사 결과
- 원래 5팩 draft 정상, 신규 version 2 가상 테스트, 중복/변조/판본 건너뛰기/악성 형식·누락 출처 거부. 가상 Ed25519 테스트 키의 검토·별도 발행·철회 및 변조/미승인/불신 키 거부.
- 실제 local HTTP 세션 재시작에서 기존 세션 v1 유지, 새 v2 세션, 오래된 v1 요청 409 및 공개 팩 목록 정답 미포함. Firestore repository 대역에서 동일 계약. CLI 포함 7/7 통과. 별도 빈 demo-nsc-edu-006-content-fixture의 실제 Firestore 에뮬레이터 추가 시험에서 8/8 통과(이전 세션 v1 저장/새 세션 v2, 판본 오류 409, 비공개 내용 스냅샷 검증). Inner Node exit 0; Firebase CLI 종료 중 별도 오류 code 2. 실제 운영 인가·실제 콘텐츠 승인 미실시.
