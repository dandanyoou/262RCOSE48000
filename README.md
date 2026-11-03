# 어딧 (Eodit) — 행사 부스 배치 혼잡 사전 시뮬레이션

행사장 배치도를 올리면 가상 방문객이 공간을 돌아다니며 혼잡 구간과 체류시간을
계산하고, 배치안 두 개를 오픈 전에 나란히 비교해주는 서비스의 PoC 버전입니다.

설계 배경과 결정 사항은 `/office-hours`, `/plan-eng-review`로 정리한 설계
문서를 참고하세요 (팀 채널에 공유 예정). 여기서는 당장 돌려보는 방법만 다룹니다.

## 시작하기

```bash
git clone https://github.com/dandanyoou/rodo.git
cd rodo
python3 -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python3 app.py
```

브라우저에서 http://127.0.0.1:5050 접속. 관리자 기능(배치도·스캔 업로드,
핀 추가)을 쓰려면 `/signup`에서 매장 계정을 하나 만드세요 — 둘러보기(뷰어)
페이지는 로그인 없이도 보입니다.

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
- PDF 리포트, 현장 실측 데이터(FieldLog/Accuracy) 자동 수집은 PoC 1차
  범위 밖 — `TODOS.md` 참고.
- 열려 있는 질문은 설계 문서의 `## Open Questions`에 있음.

## 배포 전 체크리스트

관리자 로그인(매장별 계정, Flask-Login)이 들어가 있어서 기본적인 권한
분리는 됩니다 — 뷰어는 로그인 없이 결과만 보고, 업로드·핀 추가 같은
쓰기 작업만 로그인으로 막습니다. 다만 **"PoC를 실제로 외부에 띄워도
되는 상태"**가 되려면 아래를 추가로 해야 합니다:

- **`SECRET_KEY` 환경변수를 반드시 설정하세요.** 안 하면 코드에 박힌
  개발용 기본값이 쓰여서(`SECRET_KEY` 없을 때 터미널에 경고가 뜹니다)
  세션 쿠키를 위조당할 수 있습니다. `python3 -c "import secrets; print(secrets.token_hex(32))"`
  로 하나 생성해서 배포 플랫폼 환경변수로 넣으세요.
- **HTTPS 뒤에 배포하면 `RODO_HTTPS=1`도 같이 설정하세요** — 세션
  쿠키가 HTTPS에서만 오가게 됩니다(평문 HTTP로 새는 것 방지).
- **CSRF 보호가 없습니다.** 지금 폼들은 CSRF 토큰 없이 그냥 POST합니다
  — Flask-WTF 같은 걸로 토큰을 추가하기 전까지는, 로그인한 관리자가
  악성 사이트를 열어두면 의도치 않은 업로드/삭제가 될 수 있습니다.
- **로그인/가입에 속도 제한이 없습니다.** 무차별 대입 공격 방어용으로
  Flask-Limiter 같은 걸 `/login`, `/signup`에 붙이는 걸 권장합니다.
- 비밀번호는 `werkzeug.security`로 해시해서 저장하지만, 비밀번호
  재설정("비밀번호 찾기") 흐름은 아직 없습니다 — 이메일 발송 인프라가
  없어서 당장은 범위 밖입니다.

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
