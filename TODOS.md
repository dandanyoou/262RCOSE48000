# TODOS

## Tiled JSON 파싱 에러 처리 보강
**Why:** malformed export가 들어오면 사용자가 보는 명확한 에러가 필요 (현재 `tiled_import.py`의 `LayoutImportError`로 일부 커버되지만 Tiled 포맷의 더 다양한 변형은 아직 안 테스트됨).
**Pros/Cons:** 구현은 작지만(에러 메시지 다양화), 실제 Tiled export 샘플 없이는 커버리지를 확신할 수 없음.
**Context:** Dependencies의 "Mesa(또는 자체 Social Force 구현)와 Tiled 맵 에디터 포맷 호환성 확인"과 연결. 실제 교내 PoC에서 쓸 Tiled 파일을 받으면 다시 테스트.
**Depends on:** 실제 Tiled export 샘플 확보.

## 인증/권한
**Why:** 지금은 팀이 직접 운영하는 PoC 단계라 없어도 되지만, 2차(유료 계약) 단계에서 고객 데이터 격리가 필요.
**Pros/Cons:** PoC 단계엔 불필요한 복잡도. 나중에 추가하면 라우트마다 손대야 함.
**Context:** Distribution Plan — "초기엔 팀이 직접 PoC 현장에 들어가 운영". 유료 계약 시작 시점에 다시 볼 것.
**Depends on:** 첫 유료 계약.

## SegmentWeight 재계산 트리거
**Why:** FieldLog/Accuracy 실측 데이터가 쌓였을 때 SegmentWeight를 언제/어떻게 갱신할지 설계에 없음.
**Pros/Cons:** PoC 1차는 FieldLog/Accuracy 자체가 수동(D1)이라 지금 당장 필요 없음.
**Context:** Success Criteria — "PoC 실측 로그로 2층 세그먼트 가중치 1차 버전 생성"은 수동 분석(노트북)으로 간다.
**Depends on:** 첫 PoC 실측 데이터.

## SQLite 동시 쓰기
**Why:** 백그라운드 스레드(D3)로 SimRun을 여러 개 동시 실행하면 SQLite 쓰기 잠금이 걸릴 수 있음.
**Pros/Cons:** PoC 규모(동시 사용자 적음)에선 문제 없을 가능성이 높음. 지금 Postgres로 옮기는 건 과한 엔지니어링.
**Context:** Architecture 섹션 — "고객·동시 요청이 늘어나면 이 구조를 다시 봐야 한다".
**Depends on:** 동시 사용자/요청 증가 신호.

## NFR-10 풀스케일 성능 벤치마크
**Why:** 부스 8개 기준으로는 공간 그리드 최적화 후 1500명 6초로 확인했지만, 실제 NFR-10 목표(부스 50개/방문자 5천명/5분 이내)는 아직 그 스케일로 돌려본 적이 없음.
**Pros/Cons:** 지금 당장 큰 리스크로 보이진 않지만(추정상 200초 내외), 실측 전까지는 확신할 수 없음. 50개 부스를 넣은 샘플 배치도 하나 만드는 비용이 듦.
**Context:** Open Questions의 "1층 행동 엔진을 Mesa 라이브러리로 쓸지 자체 구현할지"와 직결 — 이 벤치마크 결과가 그 판단의 근거가 됨.
**Depends on:** 부스 50개 규모 샘플 배치도 (교내 PoC 전에 한 번 해보는 게 안전).

## 가격/수익 모델
**Why:** "의무라서 산다"는 구매 레버가 핵심 전략인데 고객이 실제로 얼마를 낼지 가설이 없음 (office-hours spec review R3-1).
**Pros/Cons:** 지금 당장 제품 자체엔 영향 없지만, 첫 유료 계약 전에는 반드시 필요.
**Context:** The Assignment(주최 부서 담당자와 대화)에서 가격 의향을 함께 물어보는 게 효율적.
**Depends on:** The Assignment 완료.
