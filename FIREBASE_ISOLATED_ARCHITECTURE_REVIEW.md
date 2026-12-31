# CULTURE BINGO | 격리 Firebase·Cloud Run 스테이징 아키텍처 검토

공식 Google 문서 조회일: **2026-12-31 UTC / 2027-01-01 KST**. 설계 제안이며 실제 서비스를 생성·기동·연결하지 않았다. 비용, 기관망, 데이터 처리, 권한 및 실제 교육생 참여는 미승인이다. 현재 합성 런타임을 실제 공개 서버로 승격하지 않는다.

## 1. 먼저 확인된 주요 사실

- Cloud Firestore regional location 및 Cloud Run은 서울 `asia-northeast3`를 제공한다. 두 서비스를 같은 리전에 둘 후보가 현실적이다. [Firestore 위치](https://firebase.google.com/docs/firestore/locations) · [Cloud Run 위치](https://docs.cloud.google.com/run/docs/locations)
- **Firebase Authentication은 미국 데이터센터에서만 운영된다고 공식 Firebase 개인정보 문서에 명시되어 있다.** 서울 Firestore와 Cloud Run만 선택해도 인증 및 모든 관련 정보의 국내 처리가 보장되지 않는다. 익명 로그인도 장치/계정 관련 식별값 및 IP·사용자 에이전트 처리 가능성이 있으므로 기관 개인정보/국외 처리 검토를 먼저 한다. [Firebase privacy](https://firebase.google.com/support/privacy)
- Cloud Run의 접근 권한(IAM)과 인입망 설정(ingress)은 별개이다. IAM으로 인증을 요구하는 서비스는 단지 Firebase ID token 또는 QR 코드만 가지고 Cloud Run IAM을 통과한다고 가정할 수 없다. [Cloud Run 인증 개요](https://docs.cloud.google.com/run/docs/authenticating/overview) · [Ingress](https://docs.cloud.google.com/run/docs/securing/ingress)
- IAP는 HTTPS 앱 앞에서 사용자의 신원을 인증해 승인 대상만 통과시킨다. 기본 관리 OAuth는 조직 내부 사용자를 대상으로 하며, 조직 밖 사용자는 별도 OAuth 구성·승인이 필요하다. [Cloud Run IAP](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run) · [IAP Google 관리 OAuth](https://docs.cloud.google.com/iap/docs/managed-oauth-client)

## 2. 첫 소규모 파일럿 권고안 (미승인)

**추천 조건:** 기관이 인터넷에서 주소는 도달 가능하되 인증된 승인 사용자만 접속하는 환경과 해당 인증데이터 처리 범위를 허용할 때, 직접 IAP를 사용하는 Cloud Run으로 5–10명 자원자 파일럿을 준비한다. 허용되지 않으면 사설망 안으로 제한하거나 계속 로컬 검증한다.

| 구성 | 제안 |
|---|---|
| 조직·계정 | 운영/개인 프로젝트/다른 교육 앱과 분리된 조직 관리 전용 staging 프로젝트. 프로젝트 ID·결제 계정·소유자 미정/미승인. |
| 데이터 | 서울 Firestore Native mode, 게임용 별도 database 또는 전용 project. 실제 원전 내부자료·실명·사번·인사성과·운전조건은 저장하지 않음. 가상 콘텐츠 1개만 우선 전문가 검토. |
| 앱 | 서울 Cloud Run, 사전 제안 max 1 instance / concurrency 10 / 최대 10명 / 2초 polling / 20분 / 월 1회. 실제 용량과 비용상한 아님. 승인된 이미지와 기존 QA 게이트로만 별도 관리형 어댑터 개발. |
| 접근 | Cloud Run 직접 IAP 활성화, IAM Invoker 체크 유지. 승인 그룹(강사·자원자)만 IAP access role 부여, IAP 서비스 에이전트만 앱 invoke 허용; allUsers·allAuthenticatedUsers 권한 및 public unauthenticated mode 금지. |
| 앱 내부 인증 | IAP 서명 JWT의 issuer/audience/signature/expiry 및 신원 확인, 앱 내 참가·강사 역할·세션 소유권은 서버에서 별도 검사한다. 강사 역할은 별도 allowlist로 제한. 일반 신원 헤더는 신뢰하지 않으며 토큰·메일/UID를 로그/교육 결과에 보존하지 않는다. |
| 게스트 진입 | QR은 인증된 HTTPS 경로의 회차 안내자일 뿐 접근 권한이 아님. iOS/Android에서 카메라→Safari/Chrome→승인 로그인→서버가 발급한 세션 범위 참여 증표→가상 게임. 로그인 시간·쿠키/토큰·네트워크 오류를 실기기로 검증한다. |
| 클라이언트 DB | Firestore Security Rules deny-all. 브라우저는 서버를 통해 본인 접수/판만 읽고, 정답/비공개/개인 응답 분포에 직접 접근 불가. |
| 운영 상태 | 초기에는 실제 운영 승인·서명·권리·삭제·배포 없음. 기존 승인되지 않은 v1/v3/v4 draft는 actual staging approved-only loader에 넣지 않음. |

IAP가 로그인한 실제 사용자 신원을 앱에 전달할 수는 있지만, Firebase 익명 로그인과 자동으로 연동되거나 동일한 토큰이 두 경계를 통과한다는 뜻이 아니다. IAP만 이용하고 앱에서 짧은 수명의 별도 세션 가명을 발급하는 방식이 초기 파일럿에서 더 단순할 수 있다(개발 필요). 기존 Firebase Auth 방식을 고수한다면 미국 데이터 처리 승인 후에만, IAP 신원과 별개로 서버가 Firebase ID 토큰의 서명·프로젝트 audience·issuer·만료/철회 여부를 검증하고 역할/세션 바인딩을 시행한다. 브라우저 로그인 쿠키·Authorization 헤더와 IAP의 실제 호환성을 시험하지 않고 중첩 인증을 배포하지 않는다.

근거: [서명 IAP 헤더 검증](https://docs.cloud.google.com/iap/docs/signed-headers-howto) · [Firebase 익명 로그인](https://firebase.google.com/docs/auth/web/anonymous-auth) · [Firebase ID 토큰 검증](https://firebase.google.com/docs/auth/admin/verify-id-tokens) · [Firestore rules](https://firebase.google.com/docs/firestore/security/get-started).

## 3. 네트워크 선택 및 모바일 접근

| 선택 | 실제 경로와 제한 | 기관 승인·의존성 |
|---|---|---|
| A. 직접 IAP (권고 조건부) | Cloud Run 직접 IAP로 기본 run.app까지 인증 적용. 인터넷에서 URL 자체가 해석/도달될 수 있는 대신 개인별 허가 필요, 비인가 요청은 차단. 주소 공개 가능성과 익명 공개는 다름. 승인된 로그인 없는 단말은 사용 불가. | 조직의 OAuth/Workspace 또는 동등 신원 정책, 기관망의 HTTPS·인증 endpoint 접근, 개인정보 보호와 US Auth 검토. 공개적으로 도달 가능한 주소 자체가 금지라면 부적합. |
| B. 사설망+IAP | 승인된 교육망/관리 모바일 → 기관 VPN/Interconnect → VPC의 regional internal HTTPS Application Load Balancer(서울) 및 serverless NEG → Cloud Run internal ingress. TLS·private DNS. IAP는 내부 LB 또는 서비스 중 **하나**에만 적용하고, LB를 보안경계로 선택하면 직접 run.app 주소 우회 차단/비활성화를 검증한다. IAM도 계속 요구. | 실제 망 소유자, 조직 VPC·라우팅·DNS·TLS/단말 신뢰, mobile VPN/MDM 정책, 허용된 인증 서버 도달성, LB·VPN 비용과 망 승인 필수. 내부 주소는 일반 셀룰러/개인 휴대폰에서 자동 도달하지 않는다. |
| C. 익명처럼 보이는 QR 앱 이용 | IAP 승인 로그인이 필요 없는 UX가 필수라면 승인된 조직 인증 게이트웨이/관리된 단말 인증·내부망 조합을 별도 설계하고 Gateway SA만 Cloud Run INVOKER로 허용. 실제 인증 없는 공개 익명 게이트웨이를 만들지 않음. 참가 증표는 앱 내부 세션 권한으로만 사용. | 조직 SSO/망/게이트웨이의 실제 제공 여부, 로그인 UX/실기기 검증 및 권한 승인. IAP 우회 요구라면 해당 보안경계 제거 대신 검증된 대체 인증 필요. |
| D. 로컬 개발 | 격리 개발 장비 또는 승인된 사설 LAN 가상 리허설. 현재 자체 로컬/프리뷰/에뮬레이터 서버를 실제 외부 서비스에 그대로 공개하지 않음. | 실제 클라우드/예산/기관망/물리 파일럿 승인 없으면 이 단계 유지. |

B의 지역 internal ALB/serverless NEG 지원은 공식 구성 문서에 있다. 기관에서 해당 VPC에 접근하려면 실제 사설망 연결 및 모바일의 DNS/라우팅이 필요하다. IAP의 LB 적용과 서비스 직접 적용은 동시에 하지 않으며, LB에 적용한 경우 서비스 기본 주소 접근이 별도 통제되지 않으면 우회가 가능하다. 구성은 승인 전 생성하지 않는다.

근거: [내부 ALB + Cloud Run](https://docs.cloud.google.com/load-balancing/docs/l7-internal/setting-up-l7-internal-serverless) · [내부 ALB 개요(온프레미스 VPN/Interconnect)](https://docs.cloud.google.com/load-balancing/docs/l7-internal) · [Cloud Run private networking](https://docs.cloud.google.com/run/docs/securing/private-networking) · [IAP 설정](https://docs.cloud.google.com/iap/docs/enabling-cloud-run).

## 4. IAM과 최소 권한

| 역할 | 권한 설계 제안 |
|---|---|
| 배포 담당 | 앱 실행 SA와 분리. 승인 이미지/릴리스에 제한된 Cloud Run 배포 역할 및 지정 SA에 한한 serviceAccountUser(ActAs) 검토. 운영·결제·광범위 Editor/Owner 자동 부여 금지. |
| IAP 서비스 에이전트 | 특정 Cloud Run 서비스 invoke에 한정. 인간 사용자는 IAP 서비스 접근 역할을 부여받고 직접 invoker 권한을 추가하지 않음. 서비스 에이전트 역할을 일반 계정에 부여하지 않음. |
| 게임 런타임 SA | user-managed service account를 Cloud Run에 attach, ADC 사용(별도 JSON 키 파일·환경변수에 자격증명 없음). 게임 DB에 필요한 read/create/update 및 transaction 권한만 custom role 검토. `roles/datastore.user`는 넓은 읽기/쓰기 권한이므로 우선 최소 권한 검토. 삭제/복원/인덱스/IAM 변경 권한은 별도 역할과 승인. |
| 승인 상태 관리/권위 상태 writer | 런타임과 분리된 관리 주체 및 제어 DB. 최신 세대·서명 잇기만 허용하는 별도 제한된 관리 API. 런타임은 제어 DB 읽기만 허용하고 접근 거부/신뢰 상실 시 즉시 fail-closed. |
| 보존·감사·복구 책임자 | 조회/정리 계획과 실제 물리 삭제·백업·복원 권한은 분리. 개발용 합성 retention 증명 결과를 실제 삭제 승인으로 사용하지 않음. |

서버 라이브러리는 Firestore Rules를 우회하므로 deny-all 규칙만으로 서버 보호를 보장하지 않는다. IAM이 컬렉션별 정확한 업무 데이터 영역을 자동 분리한다고 가정하지 말고 실제 DB/프로젝트 단위 분리와 app-side 검증을 사용한다. 데이터베이스 접근 IAM Conditions 및 필요 권한을 조직 정책·정확한 API와 실측 테스트로 확인한다. 제어 DB와 게임 DB의 역할을 같은 SA에 넘겨주지 않는다. IAM 변경 자체의 전파 지연을 즉시 승인 철회 방식으로 대신하지 않는다.

근거: [Cloud Run service identity](https://docs.cloud.google.com/run/docs/securing/service-identity) · [attached SA와 ADC](https://docs.cloud.google.com/docs/authentication/set-up-adc-attached-service-account) · [Firestore IAM](https://docs.cloud.google.com/firestore/native/docs/security/iam) · [DB 단위 IAM Conditions](https://docs.cloud.google.com/firestore/native/docs/manage-databases) · [Rules 한계](https://firebase.google.com/docs/firestore/security/get-started).

## 5. 관리형 Firestore의 지속적 세대 신뢰 설계

공식 문서에 따르면 Firestore 서버 읽기는 강한 일관성을 지원하고 트랜잭션은 commit time 기준의 직렬화/격리를 제공한다. 이속에서 단일 권위 head 문서에 대해 compare-and-set(CAS)을 구현할 수 있다는 것은 **설계 추론**이다. DB 자체가 서명권자, 실제 교육 승인, 전체 복원 롤백을 자동 판단하는 것은 아니다.

권고 모델:

- 제어 영역에서 별도의 권위 서비스가 binding(릴리스 pin·증빙 pin·팩 선택·권위키), generation, issuedAt/expiry, status(valid/revoked), 이전 head hash 및 snapshot hash를 서명한다. 서명권자와 후보 제공자가 동일할 수 없으며 키·권한·시각·최신 권위 로그는 조직 확인 필요.
- Firestore 서버 트랜잭션 내에서 최신 head를 읽고 이전 hash, 증가 generation, 단조 issuedAt, 만료·철회 및 binding을 비교한다. 일치할 때에만 append-only entry + head를 atomically 갱신한다. Firestore 트랜잭션은 충돌 시 callback을 재시도할 수 있으므로 callback 안에서 외부 side effects/새 서명/게임 조작을 실행하지 않는다. 실패 또는 불확실한 결과는 기록 재확인 전 접근 차단.
- 런타임은 캐시·과거 read_time으로 승인하지 말고 권위 최신 상태를 확인하며, 현재 인메모리 세션의 exact pin과 일치하지 않으면 기존 세션을 종료/차단. 철회→새 valid로 자동 복원 금지. 동일 generation 처리와 서명키 회수·시간 역행을 검증.
- 다중 런타임에게 같은 권위 head를 제공하더라도, 게임 DB의 개별 제출과 외부 제어 DB의 철회 사이 race(TOCTOU)는 별도다. 별도 DB/프로젝트에 대해 단일 Firestore 트랜잭션이 양쪽을 원자적으로 갱신한다고 약속하지 않는다. 권위 확인·게임 제출의 fence/epoch 조건, 즉시 중단 요구사항과 허용되는 최대 revocation window, 경쟁 시험을 먼저 설계한다. 엄격한 단일 transaction 원자성이 필요하면 동작 경계를 구조적으로 다시 설계하고 권한 분리를 재검토할 것.
- Firestore 백업을 새 DB로 복원할 수 있고 과거 시점 데이터를 복구할 수 있다. 따라서 DB의 local monotonic count나 hash chain은 통째로 과거 권위 상태로 복원될 때 충분하지 않다. 독립적이고 운영자/복원으로 함께 롤백되지 않는 durable trust anchor와 승인된 복원·전환 절차가 필요하다. 권위 서비스 신뢰 자체가 독립적으로 확인되지 않으면 스테이징·운영은 차단.
- 서버 인스턴스마다 재시작·동시 CAS·권위-게임 DB 불일치·철회 중 요청·접속 장애·백업 복원 시나리오를 합성에서 먼저 검증하고, 실제 관리형 환경에서는 별도 승인 후 synthetic-only 실측. 운영 서비스는 이러한 검증과 신뢰 경계 승인 없이는 기동하지 않는다.

근거: [Firestore 강한 읽기 일관성](https://docs.cloud.google.com/firestore/native/docs/understand-reads-writes-scale) · [트랜잭션 직렬화](https://firebase.google.com/docs/firestore/transaction-data-contention) · [트랜잭션 retries](https://firebase.google.com/docs/firestore/manage-data/transactions) · [백업 복원](https://docs.cloud.google.com/firestore/native/docs/backups) · [PITR](https://docs.cloud.google.com/firestore/native/docs/pitr).

## 6. 기관 의사결정과 비운영 GO 조건

1. 사용자 및 보안 책임자: 인터넷에서 주소는 도달 가능한 인증 전용 IAP를 허용하는지, 아니면 사설망만 허용하는지. IAP 계정/SSO를 자원자에게 제공할 수 있는가. 개인 기기·셀룰러·단말 인증 허용 범위.
2. 개인정보 책임자: Firebase Auth 미국 처리 및 관련 서비스 정보 위치·보존을 실제 기관 규정으로 검토. 불허 시 Firebase Auth를 사용하지 않는 조직 승인 IdP/세션 모델을 별도 설계. IAP도 데이터 위치·식별정보 처리의 별도 승인 필요.
3. 서비스·망 책임자: 전용 프로젝트 및 서울 리전/HTTPS 오리진, 접근망·인증 경계, IAM 및 저장/로그/철회·복원 경계를 결정. 실제 ID/주소/계정·권한은 아직 미정.
4. 비용 책임자/사용자: 승인 예산과 경보/중단 절차를 먼저 결정. 지금 비용·요금 추정/결제·프로젝트 생성 없음. 12뷰어×600 wave=7200 상태 HTTP 조회/회는 기존 제안의 산정 예시일 뿐 실제 과금/부하 성능 아님.
5. 콘텐츠·릴리스 책임자: 공식 판본/출처·권한/전문가 검토 및 독립 pins·최신 권위 로그·권위키 관리. 승인된 정확한 콘텐츠만 로드하는 관리형 런타임을 별도 개발한다. 현재 개발 합성 모듈 성공은 승인 증거 아님.
6. 승인 범위 내 실제 접근 테스트: iPhone/Android 각각 카메라 QR과 코드 fallback→로그인→권한·세션 검증, 휴대폰 쿠키/앱 브라우저 차이, Wi-Fi/셀룰러 정책 및 재접속, 외부/비승인/만료/권한 철회 경로 차단. private-only면 셀룰러에서 자동 공개 fallback 금지, 필요할 경우 승인된 VPN만. 5–10명 동의한 가상 시나리오 첫 실기 단계 이후에만 후속 규모 검토.

**판정: 지금은 설계 검토 GO, 실제 클라우드/결제/기관망/교육생/운영 배포 NO-GO.** 기관 정책과 실제 권한·네트워크·비용·인증·권위 저장소가 확인되기 전 어떤 설정도 적용하지 않는다.
