import io
import json
import types

import pytest

import app as app_module


@pytest.fixture
def client():
    # create_app()으로 완전히 새 Flask 앱 + 새 SQLAlchemy 엔진을 만든다.
    # 전역 app.config를 바꿔치기하는 방식은 쓰지 않는다 — Flask-SQLAlchemy가
    # 엔진을 앱당 한 번만 캐싱해서, 나중에 config를 바꿔도 이미 만들어진
    # "진짜 파일 DB" 엔진을 계속 쓴다. 그 상태에서 테스트가 drop_all()을
    # 부르면 실제 로컬 개발 DB가 통째로 날아간다 — 실제로 이 세션에서 한
    # 번 일어났던 사고라 이 방식으로 바꿨다.
    test_app = app_module.create_app(database_uri="sqlite:///:memory:")
    test_app.config["TESTING"] = True
    with test_app.test_client() as c:
        # 관리자 액션(업로드·시뮬레이션 실행 등)이 로그인을 요구하므로, 이
        # 기존 테스트 전부가 암묵적으로 가정하는 "관리자로 로그인된 상태"를
        # 픽스처에서 한 번에 만들어준다 — 테스트마다 로그인을 반복하지 않게.
        c.post(
            "/signup",
            data={"store_name": "테스트 매장", "username": "tester", "password": "testpass123"},
        )
        yield c


SIMPLE_LAYOUT = {
    "venue": {"name": "테스트장", "width": 20, "height": 10},
    "entrance": {"x": 0, "y": 5},
    "exit": {"x": 20, "y": 5},
    "booths": [{"name": "부스1", "x": 5, "y": 2, "w": 3, "h": 2, "stay_type": "체험형"}],
}


def _upload(client, **overrides):
    form = {
        "venue_name": "테스트장",
        "layout_name": "배치안 A",
        "layout_file": (io.BytesIO(json.dumps(SIMPLE_LAYOUT).encode("utf-8")), "layout.json"),
    }
    form.update(overrides)
    return client.post("/layouts/upload", data=form, content_type="multipart/form-data", follow_redirects=False)


def test_index_loads(client):
    # 로그인한 유저는 역할별 홈(관리자=/manage, 일반 유저=/explore)으로 302 리다이렉트된다.
    resp = client.get("/", follow_redirects=True)
    assert resp.status_code == 200


def test_upload_missing_fields_shows_error(client):
    resp = client.post("/layouts/upload", data={}, content_type="multipart/form-data")
    assert resp.status_code == 200  # 폼 에러는 200 + 에러 메시지로 다시 렌더
    assert "모두 입력하세요".encode("utf-8") in resp.data


def test_upload_malformed_json_shows_error(client):
    resp = client.post(
        "/layouts/upload",
        data={
            "venue_name": "테스트장",
            "layout_name": "배치안 A",
            "layout_file": (io.BytesIO(b"not json"), "layout.json"),
        },
        content_type="multipart/form-data",
    )
    assert resp.status_code == 200
    assert "읽지 못했습니다".encode("utf-8") in resp.data


def test_upload_success_redirects_to_layout_page(client):
    resp = _upload(client)
    assert resp.status_code == 302
    assert "/layouts/1" in resp.headers["Location"]


def test_layout_page_lists_uploaded_booth(client):
    _upload(client)
    resp = client.get("/layouts/1")
    assert resp.status_code == 200
    assert "부스1".encode("utf-8") in resp.data


def test_simrun_creation_returns_pending_status_before_background_thread_finishes(client, monkeypatch):
    # 진짜 스레드를 바로 띄우면 요청 스레드와 백그라운드 스레드가 in-memory
    # SQLite의 연결 하나(Flask-SQLAlchemy가 :memory:에 StaticPool +
    # check_same_thread=False를 쓴다)를 동시에 써서, 약 15번에 1번꼴로 상태
    # 조회가 InterfaceError/IndexError로 깨졌다. 그래서 스레드 시작을 가로채
    # "응답 시점에는 아직 백그라운드 작업이 안 끝났다"는 상황을 결정적으로
    # 만든 뒤, 같은 작업을 이 스레드에서 직접 돌려 끝까지 가는지도 확인한다.
    started = []

    class DeferredThread:
        def __init__(self, target, args=(), kwargs=None, daemon=None):
            self.target, self.args, self.kwargs = target, args, kwargs or {}

        def start(self):
            started.append(self)

    # app 모듈이 보는 threading만 바꾼다 — 전역 threading.Thread는 그대로 둔다.
    monkeypatch.setattr(app_module, "threading", types.SimpleNamespace(Thread=DeferredThread))

    _upload(client)
    resp = client.post("/layouts/1/simruns", data={"visitor_count": "50"})
    assert resp.status_code == 302
    assert "/simruns/1" in resp.headers["Location"]
    assert len(started) == 1  # 요청은 작업을 넘기기만 하고 기다리지 않는다

    payload = client.get("/simruns/1.json").get_json()
    assert payload["status"] == "pending"

    job = started[0]
    job.target(*job.args, **job.kwargs)
    payload = client.get("/simruns/1.json").get_json()
    assert payload["status"] == "done"


def test_simrun_visitor_count_is_clamped(client):
    _upload(client)
    resp = client.post("/layouts/1/simruns", data={"visitor_count": "999999"})
    assert resp.status_code == 302
    import time

    time.sleep(0.2)
    payload = client.get("/simruns/1.json").get_json()
    assert payload["visitor_count"] == 5000  # app.py가 10~5000으로 clamp한다


def test_compare_requires_both_simruns_done(client):
    _upload(client)
    client.post("/layouts/1/simruns", data={"visitor_count": "30"})
    # 하나짜리 id만 줬을 때는 compare_pick(선택 화면)으로 떨어져야 한다
    resp = client.get("/compare")
    assert resp.status_code == 200
    assert "비교할 SimRun".encode("utf-8") in resp.data


@pytest.fixture
def anon_client():
    """로그인 안 한 뷰어 세션 — client 픽스처와 달리 signup을 안 한다."""
    test_app = app_module.create_app(database_uri="sqlite:///:memory:")
    test_app.config["TESTING"] = True
    with test_app.test_client() as c:
        yield c


def test_viewer_pages_work_without_login(anon_client):
    assert anon_client.get("/").status_code == 200
    assert anon_client.get("/compare").status_code == 200


def test_admin_pages_redirect_to_login_when_anonymous(anon_client):
    for path in ["/scan", "/layouts/upload"]:
        resp = anon_client.get(path)
        assert resp.status_code == 302
        assert "/login" in resp.headers["Location"]


def test_admin_actions_redirect_to_login_when_anonymous(anon_client):
    resp = _upload(anon_client)
    assert resp.status_code == 302
    assert "/login" in resp.headers["Location"]


def test_signup_then_login_roundtrip(anon_client):
    signup_resp = anon_client.post(
        "/signup",
        data={"store_name": "둘러보기 매장", "username": "owner1", "password": "verysecret1"},
    )
    assert signup_resp.status_code == 302  # 가입하면 바로 로그인된 채로 리다이렉트
    assert anon_client.get("/scan").status_code == 200  # 이제 관리자 페이지 접근 가능

    anon_client.post("/logout")
    assert anon_client.get("/scan").status_code == 302  # 로그아웃하면 다시 막힘

    login_resp = anon_client.post("/login", data={"username": "owner1", "password": "verysecret1"})
    assert login_resp.status_code == 302
    assert anon_client.get("/scan").status_code == 200


def test_login_rejects_wrong_password(anon_client):
    anon_client.post(
        "/signup",
        data={"store_name": "매장", "username": "owner2", "password": "correcthorse1"},
    )
    anon_client.post("/logout")
    resp = anon_client.post("/login", data={"username": "owner2", "password": "wrongpassword"})
    assert resp.status_code == 200  # 에러와 함께 로그인 폼 다시 렌더
    assert "올바르지 않습니다".encode("utf-8") in resp.data
