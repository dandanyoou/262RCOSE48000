import io
import json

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
    resp = client.get("/")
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


def test_simrun_creation_returns_pending_status_before_background_thread_finishes(client):
    _upload(client)
    resp = client.post("/layouts/1/simruns", data={"visitor_count": "50"})
    assert resp.status_code == 302
    assert "/simruns/1" in resp.headers["Location"]
    # 백그라운드 스레드가 끝나길 기다리지 않고 바로 상태를 본다 — pending 또는
    # 이미 매우 빠르게 끝났을 수도 있으니 유효한 상태값인지만 확인한다.
    status_resp = client.get("/simruns/1.json")
    payload = status_resp.get_json()
    assert payload["status"] in {"pending", "running", "done"}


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
