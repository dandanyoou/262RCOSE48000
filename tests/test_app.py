import io
import json
import os
import types

import pytest

import app as app_module


@pytest.fixture
def client(tmp_path):
    # create_app()으로 완전히 새 Flask 앱 + 새 SQLAlchemy 엔진을 만든다.
    # 전역 app.config를 바꿔치기하는 방식은 쓰지 않는다 — Flask-SQLAlchemy가
    # 엔진을 앱당 한 번만 캐싱해서, 나중에 config를 바꿔도 이미 만들어진
    # "진짜 파일 DB" 엔진을 계속 쓴다. 그 상태에서 테스트가 drop_all()을
    # 부르면 실제 로컬 개발 DB가 통째로 날아간다 — 실제로 이 세션에서 한
    # 번 일어났던 사고라 이 방식으로 바꿨다.
    # instance_path도 임시 폴더로 — 업로드 영상·추적 결과가 실제 instance/에 섞이지 않게.
    test_app = app_module.create_app(database_uri="sqlite:///:memory:", instance_path=str(tmp_path))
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
    resp = client.get("/venues")
    assert resp.status_code == 200


def test_root_redirects_to_spacepilot_design(client):
    resp = client.get("/")
    assert resp.status_code == 302
    assert resp.headers["Location"].endswith("/static/spacepilot/index.html")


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


DESIGN = {"id": "A", "name": "A안 · 현재 배치", "venueName": "테스트 팝업", "width": 20, "height": 10,
          "elements": [{"id": "e1", "kind": "experience", "label": "체험존", "x": 6.5, "y": 3, "w": 3, "h": 2, "rot": 0}]}


def _save_design(client, slot="A", **backend_overrides):
    backend = dict(SIMPLE_LAYOUT, **backend_overrides)
    return client.put(f"/api/layouts/{slot}", json={"design": DESIGN, "backend": backend})


def test_api_layouts_empty_then_saved(client):
    assert client.get("/api/layouts").get_json() == {"layouts": {}}
    resp = _save_design(client)
    assert resp.status_code == 200
    body = resp.get_json()
    assert body["slot"] == "A" and body["version"] == 1
    layouts = client.get("/api/layouts").get_json()["layouts"]
    assert layouts["A"]["design"]["elements"][0]["label"] == "체험존"


def test_api_save_updates_same_row_and_replaces_booths(client):
    _save_design(client)
    two_booths = SIMPLE_LAYOUT["booths"] + [{"name": "부스2", "x": 12, "y": 2, "w": 2, "h": 2, "stay_type": "판매형"}]
    body = _save_design(client, booths=two_booths).get_json()
    assert body["version"] == 2
    assert body["server_id"] == 1
    page = client.get("/layouts/1")
    assert "부스2" in page.get_data(as_text=True)


def test_api_save_rejects_bad_payload(client):
    assert client.put("/api/layouts/A", json={"design": DESIGN}).status_code == 400
    assert client.put("/api/layouts/A", json={"design": DESIGN, "backend": {"nope": 1}}).status_code == 400
    assert client.put("/api/layouts/Z", json={"design": DESIGN, "backend": SIMPLE_LAYOUT}).status_code == 404


def test_api_simrun_runs_backend_simulation(client):
    _save_design(client)
    resp = client.post("/api/layouts/A/simruns", json={"visitor_count": 30})
    assert resp.status_code == 202
    body = resp.get_json()
    assert body["status_url"].endswith(f"/simruns/{body['simrun_id']}.json")


def test_api_simrun_without_layout_is_404(client):
    assert client.post("/api/layouts/B/simruns", json={}).status_code == 404


def test_api_floor_image_upload_and_remove(client):
    _save_design(client)
    resp = client.post("/api/layouts/A/floor-image", data={"image": (io.BytesIO(b"fakepng"), "plan.png")},
                       content_type="multipart/form-data")
    assert resp.status_code == 200
    url = resp.get_json()["floor_image_url"]
    assert url.endswith("plan.png")
    saved = os.path.join(app_module.app.static_folder, "uploads", url.rsplit("/", 1)[-1])
    os.remove(saved)  # 테스트가 실제 static/uploads에 남긴 파일 정리
    bad = client.post("/api/layouts/A/floor-image", data={"image": (io.BytesIO(b"x"), "plan.gif")},
                      content_type="multipart/form-data")
    assert bad.status_code == 400
    assert client.delete("/api/layouts/A/floor-image").get_json()["floor_image_url"] is None


def test_api_scans_lists_sessions(client):
    assert client.get("/api/scans").get_json() == {"scans": []}


# ── 동선 스캔 (/api/tracks) ──────────────────────────────────────────────

def test_api_track_rejects_missing_or_non_video(client):
    assert client.post("/api/tracks", data={}, content_type="multipart/form-data").status_code == 400
    bad = client.post("/api/tracks", data={"video": (io.BytesIO(b"x"), "notes.txt")}, content_type="multipart/form-data")
    assert bad.status_code == 400
    assert client.get("/api/tracks/999").status_code == 404


def test_api_track_runs_tracker_and_serves_results(client, monkeypatch, tmp_path):
    """업로드 → 추적 → 결과 조회까지. 실제 YOLO는 돌리지 않고 추적기만 가짜로 바꾼다."""
    seen = {}

    def fake_run(video_path, out_dir, staff_color=None, on_progress=None):
        seen.update(video=video_path, out=out_dir, staff=staff_color)
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "tracked.mp4").write_bytes(b"mp4")
        (out_dir / "paths.jpg").write_bytes(b"jpg")
        (out_dir / "summary.json").write_text("{}")   # FILES에 없는 파일은 내주지 않는다
        on_progress("detect", 0.5)
        return {"paths": 3, "camera_moved": False}

    class InlineThread:   # 스레드 대신 그 자리에서 실행 — 응답을 받았을 때 이미 끝나 있게
        def __init__(self, target, args, daemon=None):
            self.run = lambda: target(*args)

        def start(self):
            self.run()

    monkeypatch.setattr(app_module.track_runner, "run_tracking", fake_run)
    monkeypatch.setattr(app_module.threading, "Thread", InlineThread)
    resp = client.post("/api/tracks", data={"video": (io.BytesIO(b"fake"), "store.mp4"), "name": "매장",
                                            "staff_color": "blue"}, content_type="multipart/form-data")
    assert resp.status_code == 202
    body = client.get(resp.get_json()["status_url"]).get_json()
    assert body["status"] == "done" and body["name"] == "매장" and body["staff_color"] == "blue"
    assert body["summary"] == {"paths": 3, "camera_moved": False}
    assert set(body["files"]) == {"tracked.mp4", "paths.jpg"}
    assert client.get(body["files"]["paths.jpg"]).data == b"jpg"
    assert client.get(f"/api/tracks/{body['id']}/files/summary.json").status_code == 404
    assert seen["staff"] == "blue"
    assert tmp_path in seen["out"].parents and tmp_path in seen["video"].parents   # 실제 instance/를 쓰지 않는다

    # 결과 폴더가 사라져도 조회는 깨지지 않고 요약만 준다
    for f in seen["out"].iterdir():
        f.unlink()
    seen["out"].rmdir()
    gone = client.get(resp.get_json()["status_url"])
    assert gone.status_code == 200 and gone.get_json()["files"] == {} and gone.get_json()["summary"]["paths"] == 3


def test_api_track_failure_is_reported(client, monkeypatch):
    def boom(video_path, out_dir, staff_color=None, on_progress=None):
        raise RuntimeError("추적 실패: 영상을 열 수 없습니다")

    class InlineThread:
        def __init__(self, target, args, daemon=None):
            self.run = lambda: target(*args)

        def start(self):
            self.run()

    monkeypatch.setattr(app_module.track_runner, "run_tracking", boom)
    monkeypatch.setattr(app_module.threading, "Thread", InlineThread)
    resp = client.post("/api/tracks", data={"video": (io.BytesIO(b"fake"), "store.mov")}, content_type="multipart/form-data")
    body = client.get(resp.get_json()["status_url"]).get_json()
    assert body["status"] == "failed" and "영상을 열 수 없습니다" in body["error"] and body["files"] == {}


def _done_track(client, monkeypatch, tracks):
    """가짜 추적기로 분석 하나를 끝내 두고 그 id를 돌려준다."""
    def fake_run(video_path, out_dir, staff_color=None, on_progress=None):
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "tracks.json").write_text(json.dumps({"fps": 10, "staff": [], "tracks": tracks}))
        (out_dir / "bg.jpg").write_bytes(b"jpg")
        return {"paths": len(tracks), "camera_moved": False}

    class InlineThread:
        def __init__(self, target, args, daemon=None):
            self.run = lambda: target(*args)

        def start(self):
            self.run()

    monkeypatch.setattr(app_module.track_runner, "run_tracking", fake_run)
    monkeypatch.setattr(app_module.threading, "Thread", InlineThread)
    resp = client.post("/api/tracks", data={"video": (io.BytesIO(b"fake"), "store.mp4")}, content_type="multipart/form-data")
    return resp.get_json()["track_id"]


CAL = {"slot": "A", "image_points": [[0, 0], [200, 0], [200, 100], [0, 100]],
       "floor_points": [[0, 0], [20, 0], [20, 10], [0, 10]]}


def test_track_calibration_and_insight(client, monkeypatch):
    # 영상 좌표 10px = 도면 1m. 한 사람이 체험존(6.5, 3) 앞을 지나며 3초 멈춘다.
    path = [[f, 20 + f * 2, 30] for f in range(20)] + [[20 + k, 60, 30] for k in range(30)] + [[50 + f, 60 + f * 2, 30] for f in range(20)]
    tid = _done_track(client, monkeypatch, {"1": path, "2": path})
    assert "bg.jpg" in client.get(f"/api/tracks/{tid}").get_json()["files"]

    assert client.post(f"/api/tracks/{tid}/insight", json={}).status_code == 409        # 맞추기 전
    bad = dict(CAL, image_points=[[0, 0], [1, 1], [2, 2], [3, 3]])
    assert client.put(f"/api/tracks/{tid}/calibration", json=bad).status_code == 400    # 일직선
    assert client.put(f"/api/tracks/{tid}/calibration", json=dict(CAL, image_points=[[0, 0]])).status_code == 400
    assert client.put(f"/api/tracks/{tid}/calibration", json=dict(CAL, slot="Z")).status_code == 404
    saved = client.put(f"/api/tracks/{tid}/calibration", json=CAL)
    assert saved.status_code == 200 and saved.get_json()["calibration"]["slot"] == "A"

    assert client.post(f"/api/tracks/{tid}/insight", json={}).status_code == 404        # A안 배치가 없다
    _save_design(client)
    r = client.post(f"/api/tracks/{tid}/insight", json={"products": [{"name": "향수 시향", "role": "experience"}]})
    assert r.status_code == 200
    body = r.get_json()
    assert body["tracks_used"] == 2 and body["slot"] == "A" and body["floor"]["width"] == 20
    zone = body["elements"][0]
    assert zone["label"] == "체험존" and zone["reach"] == 2 and zone["stoppers"] == 2
    assert zone["products"] == ["향수 시향"]
    assert [t["id"] for t in client.get("/api/tracks").get_json()["tracks"]] == [tid]


def test_api_save_rejects_stale_window(client):
    """오래전에 연 창(base_version이 옛날)이 저장하면 거절하고 지금 배치안을 돌려준다."""
    v1 = _save_design(client).get_json()["version"]
    ok = client.put("/api/layouts/A", json={"design": DESIGN, "backend": SIMPLE_LAYOUT, "base_version": v1})
    assert ok.status_code == 200 and ok.get_json()["version"] == v1 + 1
    stale = client.put("/api/layouts/A", json={"design": DESIGN, "backend": SIMPLE_LAYOUT, "base_version": v1})
    assert stale.status_code == 409 and stale.get_json()["layout"]["version"] == v1 + 1
    assert _save_design(client).status_code == 200   # base_version 없이 보내는 예전 클라이언트는 그대로



# Regression: ISSUE-005 — 두 창이 같은 base_version으로 동시에 저장하면 둘 다 통과해 한쪽 배치가 사라졌다
# Found by /qa on 2026-12-09
# Report: .gstack/qa-reports/qa-report-127-0-0-1-2026-12-09.md
def test_api_save_concurrent_windows_only_one_wins(tmp_path, monkeypatch):
    import threading
    import sqlalchemy as sa

    test_app = app_module.create_app(database_uri=f"sqlite:///{tmp_path / 'race.db'}", instance_path=str(tmp_path))
    with test_app.test_client() as c:
        v1 = c.put("/api/layouts/A", json={"design": DESIGN, "backend": SIMPLE_LAYOUT}).get_json()["version"]

    # 두 요청이 모두 버전을 읽고 확인을 통과한 뒤, 버전을 올리는 순간에 만나게 한다
    gate = threading.Barrier(2, timeout=5)
    real_execute = app_module.db.session.execute

    def execute(stmt, *a, **kw):
        if isinstance(stmt, sa.Update):
            gate.wait()
        return real_execute(stmt, *a, **kw)

    monkeypatch.setattr(app_module.db.session, "execute", execute)
    codes = []

    def save(label):
        design = dict(DESIGN, name=label)
        with test_app.test_client() as c:
            codes.append(c.put("/api/layouts/A", json={"design": design, "backend": SIMPLE_LAYOUT, "base_version": v1}).status_code)

    threads = [threading.Thread(target=save, args=(f"창 {i}",)) for i in (1, 2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert sorted(codes) == [200, 409]
    with test_app.test_client() as c:
        assert c.get("/api/layouts").get_json()["layouts"]["A"]["version"] == v1 + 1


def test_demo_layouts_serve_only_known_samples(client):
    a = client.get("/api/demo/layouts/video-a")
    b = client.get("/api/demo/layouts/video-b")
    assert a.status_code == 200 and b.status_code == 200
    assert a.get_json()["name"].startswith("A안")
    assert b.get_json()["name"].startswith("B안")
    assert len(b.get_json()["elements"]) == 28
    assert client.get("/api/demo/layouts/..%2Fapp.py").status_code == 404
    assert client.get("/api/demo/layouts/mall_video_store.design.json").status_code == 404
