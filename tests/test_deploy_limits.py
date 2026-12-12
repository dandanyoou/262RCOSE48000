"""공개 배포에서 필요한 제한: 업로드 크기, 추적 작업 동시 실행 수."""
import io
import threading

import app as app_module


def _client(tmp_path):
    # 파일 DB — sqlite:///:memory:는 연결 하나를 모든 스레드가 같이 써서, 백그라운드 작업과
    # 상태 조회가 겹치면 가끔 깨진다 (실제 서버도 파일 DB라 스레드마다 연결이 따로다).
    a = app_module.create_app(database_uri=f"sqlite:///{tmp_path / 'test.db'}", instance_path=str(tmp_path))
    a.config["TESTING"] = True
    return a, a.test_client()


def test_upload_over_limit_gets_a_json_413(tmp_path):
    a, c = _client(tmp_path)
    a.config["MAX_CONTENT_LENGTH"] = 1024
    r = c.post("/api/tracks", data={"video": (io.BytesIO(b"x" * 4096), "big.mp4")}, content_type="multipart/form-data")
    assert r.status_code == 413
    assert "너무 커요" in r.get_json()["error"]


def test_second_tracking_job_waits_for_the_first(tmp_path, monkeypatch):
    a, c = _client(tmp_path)
    started, release = threading.Event(), threading.Event()
    calls = []

    def fake_run(video, out, staff, on_progress):
        calls.append(video)
        started.set()
        release.wait(5)
        return {"tracks": 0}

    monkeypatch.setattr(app_module.track_runner, "run_tracking", fake_run)
    monkeypatch.setattr(app_module, "TRACK_SLOTS", threading.BoundedSemaphore(1))
    post = lambda: c.post("/api/tracks", data={"video": (io.BytesIO(b"v"), "a.mp4")}, content_type="multipart/form-data").get_json()["track_id"]
    first = post()
    assert started.wait(5)
    second = post()
    for _ in range(100):
        if c.get(f"/api/tracks/{second}").get_json()["stage"] == "queued":
            break
        threading.Event().wait(0.02)
    assert c.get(f"/api/tracks/{second}").get_json()["stage"] == "queued"
    assert len(calls) == 1
    release.set()
    for _ in range(250):
        if all(c.get(f"/api/tracks/{i}").get_json()["status"] == "done" for i in (first, second)):
            break
        threading.Event().wait(0.02)
    assert [c.get(f"/api/tracks/{i}").get_json()["status"] for i in (first, second)] == ["done", "done"]
    assert len(calls) == 2
