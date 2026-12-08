import numpy as np
import pytest

import floor_insight as fi

# 10×8m 매장. 영상은 원근이 걸려 있다고 치고, 도면 네 모서리가 영상의 이 네 점에 찍혔다.
IMG = [[100, 60], [540, 60], [620, 420], [20, 420]]
FLR = [[0, 0], [10, 0], [10, 8], [0, 8]]
H_INV = fi.homography(FLR, IMG)   # 도면 → 영상: 시험용 동선을 영상 좌표로 만들 때 쓴다
DESIGN = {"width": 10, "height": 8, "elements": [
    {"id": "door", "kind": "entrance", "label": "입구", "x": 5, "y": 7.75, "w": 2, "h": 0.5},
    {"id": "front", "kind": "counter", "label": "앞 매대", "x": 5, "y": 5, "w": 2, "h": 1},
    {"id": "back", "kind": "rack", "label": "안쪽 행거", "x": 2, "y": 1.5, "w": 2, "h": 0.6},
    {"id": "side", "kind": "table", "label": "옆 테이블", "x": 8.5, "y": 2, "w": 1.2, "h": 1.2},
]}


def walk(points, fps=10, stops=None):
    """도면 위 경유점을 사람 걸음(1m/s)으로 잇고, stops={경유점 번호: 멈춘 초}를 넣어 영상 좌표 트랙으로."""
    out, f = [], 0
    for i, (a, b) in enumerate(zip(points, points[1:])):
        a, b = np.array(a, float), np.array(b, float)
        n = max(1, int(np.linalg.norm(b - a) * fps))
        for k in range(n):
            p = a + (b - a) * k / n
            out.append((f, *fi.project(H_INV, [p])[0]))
            f += 1
        for _ in range(int((stops or {}).get(i + 1, 0) * fps)):
            out.append((f, *fi.project(H_INV, [b])[0]))
            f += 1
    return [[fr, round(x, 2), round(y, 2)] for fr, x, y in out]


def tracks_json(tracks, staff=()):
    return {"fps": 10, "staff": list(staff), "tracks": {str(i + 1): t for i, t in enumerate(tracks)}}


def test_homography_round_trip_and_degenerate_points():
    H = fi.homography(IMG, FLR)
    assert np.abs(fi.project(H, IMG) - np.array(FLR)).max() < 1e-6
    with pytest.raises(fi.CalibrationError):
        fi.homography([[0, 0], [1, 1], [2, 2], [5, 0]], FLR)
    with pytest.raises(fi.CalibrationError):
        fi.homography(IMG[:3], FLR[:3])


def test_zones_follow_traffic_and_stops():
    # 모두 앞 매대 앞을 지나지만 한 명만 멈춘다. 안쪽 행거는 두 명만 가서 오래 본다. 옆 테이블은 아무도 안 간다.
    tracks = []
    for i in range(8):
        tracks.append(walk([[5, 7.5], [5, 6.2], [6.5, 6.2], [9, 5]], stops={2: 4 if i == 0 else 0}))
    for _ in range(2):
        tracks.append(walk([[5, 7.5], [2, 2.6], [2, 2.6], [5, 7.5]], stops={2: 8}))
    r = fi.analyze(tracks_json(tracks), DESIGN, IMG, FLR,
                   products=[{"name": "신상 니트", "role": "hero"}, {"name": "한정 키링", "role": "impulse"},
                             {"name": "시착 서비스", "role": "experience"}, {"name": "", "role": "hero"}])
    by = {s["id"]: s for s in r["elements"]}
    assert set(by) == {"front", "back", "side"}          # 문은 추천 대상이 아니다
    assert by["front"]["share"] == 1.0 and by["front"]["stoppers"] == 1
    assert by["back"]["reach"] == 2 and by["back"]["stop_rate"] == 1.0 and by["back"]["dwell_avg"] >= 8
    assert by["side"]["reach"] == 0
    assert by["front"]["zone"] == "pass"                 # 다 지나가지만 거의 안 멈춘다
    assert by["back"]["zone"] == "destination"           # 적게 오지만 온 사람은 오래 본다
    assert by["side"]["zone"] == "dead"
    assert "한정 키링" in by["front"]["products"] and "시착 서비스" in by["back"]["products"]
    assert sum(len(s["products"]) for s in r["elements"]) == 3   # 이름 없는 상품은 버린다
    assert r["tracks_used"] == 10 and r["outside_ratio"] == 0.0
    assert r["grid"]["cols"] == 20 and r["grid"]["rows"] == 16 and r["grid"]["max_visits"] > 0


def test_staff_excluded_and_bad_calibration_warns():
    tracks = [walk([[5, 7.5], [5, 5.8], [9, 5]]) for _ in range(3)]
    r = fi.analyze(tracks_json(tracks, staff=[1, 2]), DESIGN, IMG, FLR)
    assert r["tracks_total"] == 1 and r["tracks_used"] == 1
    assert any("동선이 1개뿐" in w for w in r["warnings"])
    # 맞춤점을 엉뚱하게 찍으면 동선이 도면 밖으로 나가고 경고가 뜬다
    shifted = [[x + 900, y] for x, y in IMG]
    r2 = fi.analyze(tracks_json(tracks), DESIGN, shifted, FLR)
    assert r2["tracks_used"] == 0 and any("도면 밖" in w for w in r2["warnings"])


def test_hotspot_finds_busy_open_floor_and_skips_door_and_aisles():
    # 모두 매대 없는 넓은 바닥 (7.5, 4) 근처를 지나간다
    tracks = [walk([[5, 7.6], [7.5, 5.5], [7.5, 3.5], [6.5, 2.5]]) for _ in range(6)]
    r = fi.analyze(tracks_json(tracks), DESIGN, IMG, FLR)
    assert r["hotspots"], r
    for h in r["hotspots"]:
        assert h["visits"] >= 2
        assert np.hypot(h["x"] - 5, h["y"] - 7.75) > 1.4      # 문 앞 통로는 추천하지 않는다
        for e in DESIGN["elements"][1:]:                       # 둘레가 비어 있어야 한다
            assert fi.rect_dist((h["x"], h["y"]), e) >= fi.HOTSPOT_CLEAR


def test_hotspot_skips_busy_narrow_aisle():
    # 두 매대 사이 1.4m 통로로만 지나간다 — 붐벼도 매대를 더 두면 통로가 막혀서 추천하지 않는다
    design = {"width": 10, "height": 8, "elements": [
        {"id": "l", "kind": "counter", "label": "왼쪽", "x": 3.8, "y": 4, "w": 1, "h": 6},
        {"id": "r", "kind": "counter", "label": "오른쪽", "x": 6.2, "y": 4, "w": 1, "h": 6}]}
    tracks = [walk([[5, 7.8], [5, 0.2]]) for _ in range(6)]
    assert fi.analyze(tracks_json(tracks), design, IMG, FLR)["hotspots"] == []


def test_busy_spot_where_people_stop_is_golden():
    # 모두 지나가고 대부분 멈추는 매대 = 골든 존, 주력 상품이 간다
    tracks = [walk([[5, 7.5], [5, 6.2], [9, 5]], stops={1: 3 if i < 6 else 0}) for i in range(8)]
    tracks += [walk([[5, 7.5], [2, 2.6], [5, 7.5]])]
    r = fi.analyze(tracks_json(tracks), DESIGN, IMG, FLR, products=[{"name": "신상 니트", "role": "hero"}])
    front = next(s for s in r["elements"] if s["id"] == "front")
    assert front["zone"] == "golden" and front["products"] == ["신상 니트"]
