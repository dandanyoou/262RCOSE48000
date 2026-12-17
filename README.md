# 어딧 (AUDIT) — 성수 팝업스토어 공간 시뮬레이션·가이드

**배포 사이트:** https://spacepilot-seongsu.vercel.app

구매자는 성수 팝업스토어들을 위에서 둘러보고 매장 안으로 걸어 들어가 볼 수 있고,
판매자는 매장 배치를 설계한 뒤 가상 방문객 시뮬레이션으로 혼잡 구간과 체류시간을
미리 확인하고 배치안 두 개를 오픈 전에 나란히 비교할 수 있습니다.
(배포 사이트는 시연 모드 프로토타입이며 데모 데이터로 동작합니다.)

이전 이름은 로도(SpacePilot)였고, 2026-12-16에 어딧으로 바꿨습니다.

## 시작하기

```bash
git clone https://github.com/dandanyoou/262RCOSE48000.git
cd 262RCOSE48000
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python3 app.py
```

브라우저에서 http://127.0.0.1:5050 접속.

## 테스트

```bash
pip install -r requirements-dev.txt
pytest
```

`tests/test_tiled_import.py`(배치도 파싱), `tests/test_simulation.py`(시뮬레이션
엔진 — 결정성, 장애물 회피, 배치안 간 결과 차이), `tests/test_app.py`(업로드·
시뮬레이션 실행·비교 라우트)를 커버합니다.

## 한번 돌려보기

1. `/layouts/upload`에서 `sample_layouts/layout_a_center_aisle.json` 업로드
2. 같은 방식으로 `layout_b_bunched_entrance.json`도 업로드 (배치안 비교용)
3. 각 배치안 페이지에서 "시뮬레이션 시작" (방문자 수 입력, 기본 500)
4. 완료되면 `/compare?a=<simrun id>&b=<simrun id>`로 두 배치안 비교

## 구조

| 파일 | 역할 |
| --- | --- |
| `app.py` | Flask 라우트 — 업로드, 시뮬레이션 실행(백그라운드 스레드), 비교 |
| `models.py` | 데이터 모델 (Venue/Layout/Booth/SimRun/SimResult/FieldLog/Accuracy/SegmentWeight) |
| `simulation.py` | 1층 공통 행동 엔진 (그리드 밀도 기반, Mesa 미사용) |
| `tiled_import.py` | Tiled 맵 JSON / 단순 커스텀 JSON → Digital Twin 변환 |
| `templates/` | 서버 렌더링 HTML |

## 지금 상태 / 하지 말아야 할 가정

- **시뮬레이션 정확도는 아직 검증 안 됨.** 실제 PoC 실측 전까지 숫자 자체를
  믿지 말 것 — 배치안 A vs B의 "상대적 비교"만 의미 있음.
- **실제 Tiled export로는 아직 테스트 안 함.** `sample_layouts/`의 단순
  커스텀 JSON으로만 검증됨.
- PDF 리포트, 현장 실측 데이터(FieldLog/Accuracy) 자동 수집, 인증/권한은
  PoC 1차 범위 밖 — `TODOS.md` 참고.
- 열려 있는 질문은 설계 문서의 `## Open Questions`에 있음.

## 작업 분담 (사업계획서 기준, 필요하면 재조정)

| 이름 | 영역 |
| --- | --- |
| 김단유 | 기획, 시뮬레이션 엔진(`simulation.py`), 백엔드(`app.py`, `models.py`) |
| 손영준 | 시장 조사, 주최사 접촉 (The Assignment), 발표 |
| 박보겸 | 배치 입력/레이아웃(`tiled_import.py`), 결과 화면·리포트(`templates/`) |

## 브랜치 규칙 (3인 팀, 가볍게)

- `main`은 항상 돌아가는 상태로 유지
- 기능 단위로 브랜치 따서 작업 → PR → 본인 아닌 팀원 1명이 가볍게 보고 머지
- 충돌 날 일이 적은 팀 규모라 매번 PR 강제는 아니고, `models.py`/`app.py`
  동시 수정만 미리 서로 얘기하고 들어가면 충분
