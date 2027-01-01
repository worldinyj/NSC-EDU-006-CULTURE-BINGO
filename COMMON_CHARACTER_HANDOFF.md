# NSC PLAY 공통 캐릭터 및 세계관 적용 (CULTURE BINGO)

사용자 확정 참조 이미지: 노란 안전모(흰 방패), 민트/청록 반사조끼, 크림색 수달형 클레이 캐릭터, 갈색 꼬리·발·코, 둥근 귀·분홍 볼·수염, 부드러운 3D 재질, 코랄·노랑·청록 블록, 콘, 새싹. 캐릭터 이름은 미확정이므로 UI에서 지정하지 않는다. 파일 ID용 슬러그는 nsc-play-safety-otter이다. 빙고 고유 3×3 구조와 민트/라임 UI의 기능색은 그대로 유지한다.

| 자산 | 화면 | 출처 |
|---|---|---|
| welcome | 교육생 입장, 강사 시작, 프로젝터 대기 | 확정 원본 1 |
| thinking | 상황 판단 대기 | 확정 원본 2 |
| explain | 해설 공개 후 | 확정 원본 3 |
| celebrate | 모두의 수업 완료 | 확정 원본 4 |
| reflection | 실천 다짐, 강사 종료 | 확정 원본 5 |
| encouraging | 접수 확인 중, 재연결/세션 종료 | 원본을 참조해 생성한 새로운 중립적 응원 포즈 |
| world-props | 넓은 강사 교실 설정 화면 | 확정 원본 6 |

## 구현
- 5개 기존 포즈와 소품을 원본에서 비파괴 추출, 384×384 투명 WebP로 최적화. 원본의 디자인을 다시 생성하지 않는다.
- 추가 응원 포즈만 원본 참조 이미지 생성으로 제작하고 동일 얼굴, 안전모, 조끼, 색상과 실루엣을 시각 대조함. 정답·채점·접수 성공과 연관 없음.
- 크림·민트·골드 분위기의 부드러운 배경, 소품은 넓은 강사 설정 헤더에 별도 인라인 배치, 780px 이하 숨김. QR, 타이머, 문항, 제출 버튼과 독립. 모바일 제한시간 진행 시 장식 숨김.
- 매니페스트의 masterAssetSha256은 실제 사용자 참조 파일의 해시, 개별 SHA-256은 최적화된 파일의 해시. 원본 사용자 파일 및 개인 대화 링크는 공개 저장소에 넣지 않는다. 웹 서비스에 개별 고정 이미지 7개만 허용.
- `node tools/verify-common-character.mjs`는 무결성·포맷 검사이며 인간의 시각 미감 평가를 대신하지 않는다. 이전 브랜치는 되돌리기 기준으로 보존한다. 다른 게임 저장소를 수정하지 않는다.
- 기존 샘플 팩, 실제 IAP/Firestore 구축, 실기기 파일럿, 운영 배포는 별도 조건이다.

## 추가 포즈 생성 지시문
Identity-preserving single pose extension: exact common mascot; cream otter-like clay figure, round ears, brown tail and paws, brown whisker marks, peach cheeks, yellow hard hat with white shield, teal reflective vest and squat proportions. Calm closed-mouth smile, raised supportive palm, other arm holding coral/teal toy blocks, tiny yellow heart. Neutral encouragement, no correctness cue, score, logo, text, or confetti. Isolated transparent background, entire mascot with clear margin. Built-in image generation, using the supplied reference image.
