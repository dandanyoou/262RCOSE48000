import math
from types import SimpleNamespace

from simulation import run_simulation


def _layout(entrance=(0.0, 5.0), exit_pt=(20.0, 5.0)):
    return SimpleNamespace(entrance_x=entrance[0], entrance_y=entrance[1], exit_x=exit_pt[0], exit_y=exit_pt[1])


def _booth(id_, x, y, w=3.0, h=2.0, stay_type="관람형", name=None):
    return SimpleNamespace(id=id_, name=name or f"부스{id_}", x=x, y=y, w=w, h=h, stay_type=stay_type)


def test_run_simulation_returns_expected_shape():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6)]
    r = run_simulation(None, _layout(), booths, visitor_count=50, seed=1)

    assert set(r.keys()) == {
        "booth_stats",
        "bottleneck_ranking",
        "overall_congestion_score",
        "heatmap_cells",
        "cell_size",
        "tracks",
    }
    assert set(r["booth_stats"].keys()) == {1, 2}
    for stats in r["booth_stats"].values():
        assert 0.0 <= stats["visit_ratio"] <= 1.0
        assert stats["avg_dwell_s"] >= 0.0


def test_bottleneck_ranking_sorted_descending():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6), _booth(3, 16, 2)]
    r = run_simulation(None, _layout(), booths, visitor_count=150, seed=3)
    scores = [row["congestion_score"] for row in r["bottleneck_ranking"]]
    assert scores == sorted(scores, reverse=True)


def test_bottleneck_ranking_includes_corridor_row():
    booths = [_booth(1, 5, 2)]
    r = run_simulation(None, _layout(), booths, visitor_count=50, seed=1)
    names = [row["name"] for row in r["bottleneck_ranking"]]
    assert "복도/일반 구역" in names
    # 복도 항목은 특정 부스에 속하지 않으므로 booth_id가 없어야 한다
    corridor_row = next(row for row in r["bottleneck_ranking"] if row["name"] == "복도/일반 구역")
    assert corridor_row["booth_id"] is None


def test_same_seed_is_deterministic():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6)]
    r1 = run_simulation(None, _layout(), booths, visitor_count=100, seed=42)
    r2 = run_simulation(None, _layout(), booths, visitor_count=100, seed=42)
    assert r1["overall_congestion_score"] == r2["overall_congestion_score"]
    assert r1["booth_stats"] == r2["booth_stats"]


def test_different_layouts_produce_different_results_same_seed():
    # 핵심 가치제안(배치안 비교)이 성립하려면, 같은 seed라도 배치가 다르면
    # 결과가 달라야 한다 — 안 그러면 "비교"가 의미 없어진다.
    booths_a = [_booth(1, 2, 2), _booth(2, 15, 7)]
    booths_b = [_booth(1, 8, 4), _booth(2, 9, 5)]
    ra = run_simulation(None, _layout(), booths_a, visitor_count=200, seed=7)
    rb = run_simulation(None, _layout(), booths_b, visitor_count=200, seed=7)
    assert ra["overall_congestion_score"] != rb["overall_congestion_score"]


def test_obstacle_avoidance_keeps_agents_mostly_out_of_non_target_booths():
    # 에이전트가 목표가 아닌 부스를 "뚫고" 지나가지 않는지 간접 확인:
    # 부스 영역 안의 셀 밀도가, 부스가 전혀 없을 때보다 비정상적으로
    # 높게(모든 에이전트가 겹쳐 지나가듯) 나오지 않아야 한다.
    # 직접 경로를 instrument하진 않지만, 반발력이 전혀 없다면 입구-출구
    # 직선 경로상에 있는 부스의 혼잡도가 극단적으로 치솟는다 — 그 신호를 본다.
    blocking_booth = _booth(1, 9, 4, w=2, h=2)  # 입구(0,5)->출구(20,5) 직선상에 걸치게 배치
    r = run_simulation(None, _layout(), [blocking_booth], visitor_count=300, seed=5)
    booth_score = next(row["congestion_score"] for row in r["bottleneck_ranking"] if row["booth_id"] == 1)
    corridor_score = next(row["congestion_score"] for row in r["bottleneck_ranking"] if row["booth_id"] is None)
    # 반발력이 작동하면 에이전트가 부스를 피해 돌아가므로, 부스 혼잡도가
    # 복도 혼잡도 대비 터무니없이 크지(예: 10배 이상) 않아야 한다.
    assert booth_score < corridor_score * 10


def test_visitor_count_scales_overall_congestion():
    booths = [_booth(1, 5, 2), _booth(2, 12, 6)]
    r_small = run_simulation(None, _layout(), booths, visitor_count=50, seed=9)
    r_large = run_simulation(None, _layout(), booths, visitor_count=500, seed=9)
    assert r_large["overall_congestion_score"] > r_small["overall_congestion_score"]


def test_heatmap_cells_have_positive_density_and_match_cell_size():
    booths = [_booth(1, 5, 2)]
    r = run_simulation(None, _layout(), booths, visitor_count=80, seed=2)
    assert r["cell_size"] > 0
    assert len(r["heatmap_cells"]) > 0
    for cell in r["heatmap_cells"]:
        assert cell["density"] > 0
        assert {"x", "y", "density"} <= set(cell.keys())


# Regression: 매대가 빽빽한 영상 매장(A안)에서 서버 시뮬레이션 방문자 300명 중 295명이
# 매대에 막혀 30분 상한까지 제자리에 있었다. 목표로 곧장 걷다가 사이의 매대에 밀려나기만
# 하고 돌아갈 길을 찾지 못했다. 실측 vs 예측 비교가 이 궤적을 쓰므로 결과가 무의미해졌다.
# Found by /qa on 2026-12-11
def test_agents_walk_around_a_wall_and_leave():
    wall = _booth(1, 8, 1, w=1, h=8)           # 입구와 안쪽 매대 사이를 거의 막는 긴 벽 매대 (위아래 1m만 열림)
    inner = _booth(2, 14, 4, w=2, h=2)
    r = run_simulation(None, _layout(), [wall, inner], visitor_count=40, seed=5, track_limit=40, max_seconds=1800)
    paths = r["tracks"]["agents"]
    left = [p for p in paths if p[-1][0] < 1790]
    assert len(left) >= 38, f"{40 - len(left)}명이 끝까지 못 나갔다"
    assert r["booth_stats"][2]["visit_ratio"] > 0.3            # 벽 너머 매대에도 실제로 간다
    for p in paths:                                             # 벽 매대를 뚫고 지나가지 않는다
        for _, x, y in p:
            assert not (8.15 < x < 8.85 and 1.15 < y < 8.85)
