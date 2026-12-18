"""서버 시뮬레이션이 사람별 궤적을 남기고, 그 궤적(예측)과 동선 스캔(실측)을 같은
기준으로 견주는지 본다."""
from types import SimpleNamespace

import numpy as np

import floor_insight
from simulation import run_simulation
from test_app import CAL, DESIGN, _done_track, _save_design, client  # noqa: F401 — client는 fixture


def _layout():
    return SimpleNamespace(entrance_x=0.0, entrance_y=5.0, exit_x=20.0, exit_y=5.0)


def _booth(id_, x, y, w=3.0, h=2.0):
    return SimpleNamespace(id=id_, name=f"부스{id_}", x=x, y=y, w=w, h=h, stay_type="관람형")


def test_simulation_records_paths_inside_the_venue():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6)]
    r = run_simulation(None, _layout(), booths, visitor_count=40, seed=3, track_limit=25)

    tr = r["tracks"]
    assert tr["every_s"] == 2.0
    assert len(tr["agents"]) == 25                      # 앞에서부터 track_limit명만
    for path in tr["agents"]:
        assert len(path) >= 2
        ts = [p[0] for p in path]
        assert ts == sorted(ts)
        assert all(-1.5 <= x <= 21.5 and 3.5 - 2 <= y <= 10.5 + 2 for _, x, y in path)
    first = tr["agents"][0][0]
    assert abs(first[1] - 0.0) <= 1.5 and abs(first[2] - 5.0) <= 1.5   # 입구 근처에서 시작


def test_recording_paths_does_not_change_the_simulation():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6)]
    a = run_simulation(None, _layout(), booths, visitor_count=60, seed=7, track_limit=0)
    b = run_simulation(None, _layout(), booths, visitor_count=60, seed=7, track_limit=60)
    assert a["booth_stats"] == b["booth_stats"]
    assert a["tracks"]["agents"] == []


ELEMS = [
    {"id": "a", "kind": "rack", "label": "앞 행거", "x": 4, "y": 5, "w": 1, "h": 1, "rot": 0},
    {"id": "b", "kind": "rack", "label": "가운데 행거", "x": 10, "y": 5, "w": 1, "h": 1, "rot": 0},
    {"id": "c", "kind": "table", "label": "안쪽 테이블", "x": 16, "y": 5, "w": 1, "h": 1, "rot": 0},
]


def test_reach_compare_ranks_and_scores():
    # 예측: 10명 모두 a 앞을 지나고, 6명은 b까지, 2명은 c까지 간다 (2초 간격 점 — 사이를 메워서 잰다)
    def walk(to_x):
        return [[t * 2.0, x, 5.0] for t, x in enumerate(np.arange(0.0, to_x + 2.6, 2.6))]
    sim = [walk(5)] * 4 + [walk(11)] * 4 + [walk(17)] * 2
    real = [{"id": "a", "share": 0.8}, {"id": "b", "share": 0.5}, {"id": "c", "share": 0.1}]

    out = floor_insight.compare_reach({"width": 20, "height": 10, "elements": ELEMS}, real, sim)

    rows = {r["id"]: r for r in out["rows"]}
    assert rows["a"]["predicted"] == 1.0 and rows["b"]["predicted"] == 0.6 and rows["c"]["predicted"] == 0.2
    assert [rows[k]["actual_rank"] for k in "abc"] == [1, 2, 3]
    assert [rows[k]["predicted_rank"] for k in "abc"] == [1, 2, 3]
    assert out["spearman"] == 1.0
    assert out["top_hit"] == {"k": 3, "hit": 3}
    assert out["sim_paths"] == 10


def test_reach_compare_flags_disagreement():
    sim = [[[0, 0.0, 5.0], [2, 2.6, 5.0], [4, 5.2, 5.0]]] * 5        # 모두 a 앞만 지난다
    real = [{"id": "a", "share": 0.05}, {"id": "b", "share": 0.4}, {"id": "c", "share": 0.6}]
    out = floor_insight.compare_reach({"width": 20, "height": 10, "elements": ELEMS}, real, sim)
    assert out["spearman"] < 0
    worst = out["rows"][0]                                             # 차이가 큰 순서
    assert worst["id"] == "a" and worst["gap"] > 0                      # 예측이 실측보다 많다


def test_api_simrun_tracks_and_track_compare(client, monkeypatch):  # noqa: F811
    path = [[f, 20 + f * 2, 30] for f in range(20)] + [[20 + k, 60, 30] for k in range(30)] + [[50 + f, 60 + f * 2, 30] for f in range(20)]
    tid = _done_track(client, monkeypatch, {"1": path, "2": path})   # 이 안에서 스레드는 바로 실행된다
    _save_design(client)

    run = client.post("/api/layouts/A/simruns", json={"visitor_count": 30}).get_json()
    tracks = client.get(f"/simruns/{run['simrun_id']}/tracks.json")
    assert tracks.status_code == 200
    assert len(tracks.get_json()["agents"]) == 30
    assert client.get("/simruns/999/tracks.json").status_code == 404

    assert client.post(f"/api/tracks/{tid}/compare", json={"simrun_id": run["simrun_id"]}).status_code == 409  # 맞추기 전
    client.put(f"/api/tracks/{tid}/calibration", json=CAL)
    r = client.post(f"/api/tracks/{tid}/compare", json={"simrun_id": run["simrun_id"]})
    assert r.status_code == 200
    body = r.get_json()
    assert body["slot"] == "A" and body["simrun_id"] == run["simrun_id"]
    assert body["rows"][0]["label"] == DESIGN["elements"][0]["label"]
    assert body["rows"][0]["actual"] == 1.0                             # 두 사람 다 체험존 앞을 지났다

    # 다른 배치안으로 돌린 시뮬레이션과는 견주지 않는다
    _save_design(client, slot="B")
    run_b = client.post("/api/layouts/B/simruns", json={"visitor_count": 10}).get_json()
    assert client.post(f"/api/tracks/{tid}/compare", json={"simrun_id": run_b["simrun_id"]}).status_code == 409
