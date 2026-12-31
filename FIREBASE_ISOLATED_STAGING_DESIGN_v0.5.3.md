# CULTURE BINGO | 신규 격리 Firebase 스테이징 설계 및 비용 검토
**2027-01-01 KST / 설계 검토용 / 미승인·미배포.** 사용자 선택은 신규 격리 환경의 설계·비용 검토에 한정한다. 실제 프로젝트 생성, 결제 연결, API 사용, 자원 배치, 계정 초대, 실제 참가자 또는 개인정보 처리는 수행하지 않았다.

## 1. 결론

컬처 빙고의 소규모 교육장 리허설에는 기존 React+Node 서버 구조를 유지하고 신규 테스트 전용 Google Cloud/Firebase 프로젝트 안에 Cloud Run과 Firestore Standard 기본 DB를 두는 방안이 적합하다. 기존 앱의 개발판 또는 미승인 v4 콘텐츠를 실제 운영판으로 승격하지 않는다.

- 우선 **계정 기반 접근 제한이 허용된 경우 Cloud Run에 직접 IAP(Identity-Aware Proxy)를 적용**하는 경량 방식 검토. 프록시는 승인된 계정만 통과시키는 Google 인증 게이트다. 일반 공개 또는 익명 인터넷 접근이 아니다. 승인된 계정 사전 로그인 단계가 추가되므로 QR 직후 로그인 화면이 나올 수 있다. 이는 물리적 사설망 제한을 대체하지 않으며 보안 담당자 승인 필요.
- 조직 정책이 사설망을 요구한다면 승인된 기존 시험망에서 VPN/Interconnect·사설 DNS와 내부 HTTPS 접근 경계를 사용한다. 내부 ALB 등 별도 고정 비용이 발생한다. 별도 승인된 기존 연결이 없다면 개인 휴대전화가 QR에서 사설 URL로 연결될 것으로 가정하지 않는다.
- **중요한 데이터 위치:** Firestore와 Cloud Run은 서울 리전을 사용할 수 있지만 Firebase Authentication은 미국 데이터센터에서만 처리된다. 익명 사용자 UID·IP 등 기술 식별자는 개인정보 정책상 검토 대상이다. 미국 처리 또는 IAP 계정 인증이 조직 정책상 허용되지 않는다면 실제 Firebase Auth 방안은 중단하고 조직 승인된 인증 대안 또는 오프라인 에뮬레이터를 검토한다. 현 앱의 요구를 임의 변경하지 않는다.

## 2. 구성 권고 (실제 값이 아닌 제안)

|항목|제안|승인 전 확인|
|---|---|---|
|프로젝트|신규, 식별 규칙 nsc-edu-006-stg-*|소유자·테스트 전용·기존 서비스/결제 분리, 실제 ID 미정|
|Firestore|Standard, (default) 1 DB, asia-northeast3(서울)|DB 위치는 최초에 확정하고 선택 후 변경 어려움; 데이터/백업·로그 위치 별도 검토|
|Cloud Run|서울, request-based, 1 vCPU / 512 MiB, min 0, max 1, concurrency 10|초기 보수적 제한; 상한 일시 초과 가능, 실측/비용 승인 후만 조정|
|접근 통제|승인된 개별 계정/그룹 IAP, 또는 승인된 사설 HTTPS 게이트|IAP 직접 방식은 공용 네트워크 주소가 존재할 수 있지만 지정된 신원만 허용. 공용 접근·무인증 fallback 금지. 물리 주소/기기 테스트 필요|
|서버 신원|별도 서비스 계정, ADC(코드에 키 파일 없음)|서버용 DB 권한 최소화, 직접 호출 우회 차단, 강사/참가자 분리. 브라우저가 DB 직접 접근하지 않음|
|콘텐츠|공개 가능한 가상 학습팩만, 승인된 hash·판본 고정|공식 원문·권리·전문가 승인 별도. v4 미승인 파일 활성화 금지|
|보존|종료 후 접근 즉시 차단, 4h 접근 만료 상한·원시 1일·익명 집계 7일은 제안|책임자 승인, 실제 TTL/하위 문서 삭제·백업·로그 정책 검증 후 적용. 개인 기록 보존 금지|
|초기 수용 규모|실제 동의 자원봉사자 5~10명 (8명 권장), 강사·프로젝터 각 1, 5라운드·20분·월 1회|G0~G2 완료 및 테스트 승인 후만 실기기 연결. 30/100명은 후속 별도 단계|

### 데이터 흐름

교육생 기기 → QR HTTPS → IAP 인증/사설망 접근 게이트 → Cloud Run 앱 인증·세션/역할 검증 → Firestore 서울 (서버 전용). 강사/프로젝터도 동일 경계 통과. 공개 QR 스크린샷·실제 UID/계정·토큰·원시 답안 로그 금지. Firebase 인증 신원과 IAP 신원이 다르면 별도로 결합/검증해야 한다. Firebase ID token 자체를 Cloud Run IAM 토큰으로 간주하지 않는다. IAP 기본 OAuth는 조직 계정 기준으로 쓰며 외부 계정/조직 없음에는 별도 OAuth 구성과 승인이 필요하다.

교육생의 익명성은 앱 내 표시·집계 수준의 익명화이지 인프라 모든 기술 식별자가 없다는 뜻이 아니다. 승인 상태는 서명권자 확인 및 독립 신뢰 자료에 연결하고 폐기·세대 역행을 실제 공유 저장소의 트랜잭션으로 검증하는 관리형 어댑터가 필요하다. 기존 합성 SQLite 프로토타입만으로 분산 신뢰나 전체 DB 복구 역행을 막을 수 없다.

## 3. 사용량 계산 (실제 청구 아님)

수업 20분 × 60 / 조회간격 2초 = 화면당 최대 600회 조회. 강사/프로젝터 2 화면 포함. 실제 네트워크 검증은 없음.

|시나리오|화면|상태 HTTP 조회|UI 응답·패스 최대|Firestore 읽기 설계 여유치¹|Cloud Run 요청 가정²|
|---|---:|---:|---:|---:|---:|
|8명 첫 수업|10|6,000|40|62,000|8,000|
|10명 상한|12|7,200|50|74,000|10,000|

¹ 현 개발 코드 `firestore-repository.mjs:getPublicState`: 세션/콘텐츠/참가자 3 point get, 라운드/COUNT 또는 확정집계 2개, 참가자 영수증 1개 + 공유 만료 precheck(세션/라운드 최대 2개). 타이밍·권한·인덱스·빈 쿼리·재시도와 마감 트랜잭션에 따라 달라짐. 보수적 계획값 = 상태조회×10 + 기타 2,000. 실제 청구 측정·엄격한 상한이 아니다. 1개 작은 수업에서도 일 50,000 무료 읽기 초과 가능. 쓰기/일반삭제 각 1,000 미만, TTL 삭제 1,000 미만은 임시 요량값이며 실측 전 확정 불가.
² 정적 로딩/제출/기타 요청 및 여유 포함한 계획 가정. 20분 동안 계속 활성인 단일 인스턴스를 가정하고 시작/정리 10분을 더하여 vCPU 1,800초 및 RAM 900 GiB초로 예시 계산. 실제 concurrency, cold start 및 인스턴스 초과에 따라 달라짐.
 
### 무료 할당량과 변동비 정리
- Firestore Standard 기본 DB 무료 사용량: 하루 읽기 50,000 / 쓰기 20,000 / 일반 삭제 20,000, 저장 1 GiB, 월 outbound 10 GiB. TTL 삭제/PITR/백업/복원은 별도 유료. 태평양 자정 기준 일일 리셋.
- Cloud Run request-based 무료 사용량은 미국 중부 기준 월 CPU 180,000 vCPU초, RAM 360,000 GiB초, 요청 200만을 환산한 크레딧. 계정 내 다른 프로젝트와 공유되고 서울은 Tier 2. 무료 할당량 잔여 여부는 확인하지 않았으며, Spark에서 Cloud Run은 이용 불가하므로 Blaze 결제 계정 연결 필요.
- 일반 Firebase Authentication은 대부분의 방식이 무료이며 anonymous/일반 계정 로그인 소규모만 검토한다. 계정당/네트워크당 제한은 별도, 전화번호 SMS·Identity Platform 전환은 이번 제안에서 하지 않는다.
- IAP의 기본 Google Cloud 호스팅 보호는 추가 가격 없이 사용 가능하며 직접 Cloud Run 연동은 별도 ALB 없어도 가능. 사용자 계정, 고급 접근 수준·기기 기반 제어 같은 유료 기능, 로그/이미지 저장소·빌드·네트워크는 별도 확인.

공식 가격표에서 서울 선택값은 동적으로 제공되어 이번 검색에서는 지역별 정확한 초과 단가를 확인하지 못했다. 기본으로 표시된 Iowa 요율과 2배 민감도를 **예시** 계산에 사용한다. 아래는 서울의 실제 견적이 아니다.

### 보수적 핵심 서비스 변동비 예시 (무료 할당량 0으로 가정)

최초 한 달의 10,000개 HTTP, 80,000 DB 읽기, 쓰기 1,000, 삭제 1,000(TTL 삭제 포함 가정), 1시간 1 vCPU/0.5GiB 연속 활성, 저장 0.01GiB-month를 가정. Iowa 요율보다 2배 높은 단가로 민감도 검토한 것이며 상한·지역 요율·배포 비용 견적이 아니다.

|항목|Iowa 기본 가격 기준 ×2 적용|예시 USD|
|---|---:|---:|
|Cloud Run CPU|3,600 × 0.000024 × 2|0.1728|
|Cloud Run 메모리|1,800 × 0.0000025 × 2|0.0090|
|Cloud Run 요청|10,000 / 1,000,000 × 0.40 × 2|0.0080|
|Firestore 읽기|80,000 / 100,000 × 0.03 × 2|0.0480|
|Firestore 쓰기|1,000 / 100,000 × 0.09 × 2|0.0018|
|Firestore 삭제|1,000 / 100,000 × 0.01 × 2|0.0002|
|Firestore 저장|0.01 × 0.15 × 2|0.0030|
|합계|일회성 소규모 핵심 변동비 가정|**0.2428**|

환율 **1달러=1,400원이라는 단순 계획 가정**(실시간 환율·청구 통화 아님)으로 약 340원. 무료 사용량이 남으면 이보다 작을 수 있다. 로그/Artifact Registry 이미지/Cloud Build/인증 추가 기능·네트워크·유료 보안 옵션·세금 등을 제외했다. 실제 리전별 SKU, 결제 계정 제한과 세금 확인 후 별도 예산 결정을 한다.

### 네트워크 교통비가 아니라 고정비가 중요

- **직접 IAP 경량안:** 기본 IAP 및 Cloud Run 자체 HTTPS 주소를 사용하면 별도 ALB/VPN 신규 고정비가 없는 경로를 검토할 수 있다. 승인된 계정만 로그인하므로 사설망 요건과 동등하지 않다. 조직 정책에서 이 경로 허용 여부 미확인.
- **내부 ALB + VPN 사설 경계안:** 공식 문서 기본 표시 Iowa 예시로 내부 ALB 최소 3 proxies × USD 0.025/시간 × 720시간 = **USD 54/30일**; HA VPN 2개 터널 × USD 0.05/시간 × 720 = **USD 72/30일**. 합계 **USD 126/30일**(약 176,400원 계획 환산), 전송·기타 서비스·세금 별도. 이는 서울 가격 또는 최종 견적이 아니다. 실제 Seoul SKU, 기존 승인된 연결 공유 가능 여부, DNS/TLS 방식 및 인프라 유지시간을 확인해야 한다. 1일만 활성하는 기준 예시 USD 4.20(구성/정리 별도 승인 필요).
- 사설망이 의무라면 저렴한 직접 IAP를 대안으로 강행하지 않는다. 승인된 내부망이 안 되면 에뮬레이터로만 계속 검증한다.

### 비용 통제 권고
직접 IAP 방식(별도 유료 고정망 없음) 적합 판정 시 **프로젝트 월 예산 10,000원**(50·80·100% 도달 알림) / **Cloud Run 단독 월 5,000원 spend cap** 가능 여부 확인을 제안한다. 실제 가격 및 통화로 입력해야 하며 관리 권한과 사용자의 비용 승인이 필요하다. 예약/약정·최소 인스턴스 상시 운영 금지, 1개 신규 프로젝트·1개 DB·1개 서비스·월 1회 소규모 검증, 미사용 정지 및 비용 확인. 5,000원 도달 알림 시 신규 세션 차단·담당자 확인; 8,000원 도달 시 확대와 불필요한 실행 중단, 10,000원 초과 우려 시 별도 재승인.

공식 Cloud Billing에는 alerts-only와 별도 Cloud Run spend cap 기능이 있다. 일반 알림은 자동 차단이 아니고, 새 spend cap은 단일 지원 서비스/단일 프로젝트에만 적용되어 Firestore 등 및 고정비를 차단하지 않는다. 지연·진행 중 요청 과금, 월초 재설정이 있어 총액 절대 상한이 아니다. Reseller 계정 등 지원 조건 확인. 비용 초과를 막기 위해 자동 결제 비활성화/프로젝트 삭제를 하는 설계는 채택하지 않음. 실제 삭제는 별도 승인 및 데이터 보존/권리 책임자 검토가 필요하다.

## 4. 구현 및 승인 순서

1. 설계 승인: **IAP 승인 계정 방식이 가능한지 또는 물리 사설망이 필수인지**, Firebase Auth 미국 처리 허용 여부, 공식 콘텐츠 검토 책임자 확인. 실계정 정보·토큰·결제 정보는 공개 저장소 금지.
2. 실제 결제 전: 전용 프로젝트 소유/신원 및 비용 담당자, 실제 허용 HTTPS 주소, 가격 계산기/계정 요율, 승인된 월 한도. 새로운 자원 생성은 이 승인 뒤에만.
3. 개발: 별도 명시적 관리형 런타임 시작 전 검사(프로젝트, 신원, 서버only Firestore, 승인된 콘텐츠와 현재 상태, 유효 HTTPS), 앱 인증/역할, 독립 신뢰 ledger 및 보존/로그/차단 시험. 로컬/프리뷰로부터 자동 전환 금지.
4. 스테이징: 비승인 접속·역할 권한·프로젝트/토큰 불일치·권한 취소 거부 확인, 승인 자료 원본/검증, 로그 비식별, 과금/상태 관측, 환경 접근 폐기 검토. 사용자와 담당자가 준비 상황을 확인.
5. 5~10명 5라운드 최초 파일럿: 실제 기기/QR/입장/복구/접수 p95 ≤2초 등 기존 체크시트로 검증, 교육생 동의와 자발적 참여. 실제 승인 부족 또는 시험 실패 시 확대 금지. 30명/100명 및 운영 전환 별도 승인.

**지금 필요한 결정은 실제 생성 승인이 아니라 경계 방식과 개인정보 처리에 대한 확인이다.** 직접 IAP 검토가 승인되면 별도 결제 연결 없이 구성/코드 설계를 계속할 수 있다. 공식 인증 또는 실제 네트워크 정책은 아직 확인하지 않았다.

## 5. 최신 공식 참고 자료 (2026-12-31 UTC / 2027-01-01 KST 조회)

- [Firebase 요금제 Spark/Blaze](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)
- [Firebase 가격 및 인증](https://firebase.google.com/pricing) · [인증 제한](https://firebase.google.com/docs/auth/limits) · [Firebase 데이터 위치와 개인정보](https://firebase.google.com/support/privacy)
- [Firestore 가격](https://cloud.google.com/firestore/pricing) · [Firebase Firestore 과금](https://firebase.google.com/docs/firestore/pricing) · [DB 위치](https://firebase.google.com/docs/firestore/locations) · [TTL 및 삭제 동작](https://firebase.google.com/docs/firestore/ttl)
- [Cloud Run 가격](https://cloud.google.com/run/pricing) · [서울 리전](https://docs.cloud.google.com/run/docs/locations) · [인스턴스 상한](https://docs.cloud.google.com/run/docs/configuring/max-instances) · [결제 설정](https://docs.cloud.google.com/run/docs/configuring/billing-settings)
- [Cloud Run 직접 IAP](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run) · [IAP 기능별 가격](https://cloud.google.com/iap/pricing) · [내부 네트워크](https://docs.cloud.google.com/run/docs/securing/private-networking) · [유입 경계](https://docs.cloud.google.com/run/docs/securing/ingress)
- [내부 로드밸런서 요율](https://cloud.google.com/load-balancing/pricing) · [Cloud VPN 요율](https://cloud.google.com/network-connectivity/pricing) · [실제 가격 계산기](https://cloud.google.com/products/calculator)
- [예산 알림](https://docs.cloud.google.com/billing/docs/how-to/budgets) · [Cloud Billing Spend Cap](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps) · [로컬 Firebase 에뮬레이터](https://firebase.google.com/docs/emulator-suite/connect_firestore)

진척도 기준은 기존 P0 90.9%, P1 66.7% 유지. 이 문서는 실제 프로젝트 등록, 정책 승인, 구성 결정, 전문가 승인, 스테이징 증빙을 변경하지 않는다.
