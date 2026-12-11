"""영상 동선 → 도면 위 데이터 → 매대·상품 배치 추천.

동선 스캔(person_tracking_demo.py)이 내놓는 좌표는 영상 화면의 픽셀이다. 사용자가
영상 바닥과 도면에서 같은 지점 4곳을 찍으면(맞춤점) 그 대응으로 원근 변환
(호모그래피)을 구해 발 위치를 도면 좌표(m)로 옮긴다. 그 위에서

  - 바닥 칸(0.5m)마다 지나간 사람 수·머문 시간
  - 매대마다 앞을 지나간 비율(도달률)·멈춘 비율(정지율)·머문 시간
  - 매대 없이 붐비는 자리

를 재고, 매대 자리를 네 가지로 나눠 어떤 상품을 둘지 추천한다. 규칙 기반이고
매출 데이터는 쓰지 않는다 — 화면에도 그렇게 밝힌다.

좌표 규칙은 SpacePilot 편집기(static/spacepilot/js/geometry.js)와 같다: 단위 m,
원점은 공간 좌상단, x 오른쪽, y 아래, 요소 x/y는 중심, rot는 시계방향 각도(도).
"""

import math

import numpy as np

CELL = 0.5          # 바닥 칸 크기(m)
NEAR = 0.8          # 매대 둘레 이 거리 안이면 "매대 앞"
SLOW = 0.3          # 이보다 느리면(m/s) 멈춰서 보는 중
STOP_MIN = 2.0      # 매대 앞에서 이만큼(초) 이상 멈추면 "멈춘 사람"
MARGIN = 0.6        # 도면 밖으로 이만큼까지는 맞춤 오차로 보고 안쪽으로 붙인다
DOOR_CLEAR = 1.5    # 빈 자리 추천에서 문 앞 이 거리는 뺀다 (통로라서)
HOTSPOT_GAP = 2.0   # 빈 자리 추천끼리 최소 간격(m)
HOTSPOT_CLEAR = 1.5  # 빈 자리 추천: 둘레 이만큼(m)이 비어 있어야 한다 — 매대(≈1m)를 두고도 양옆에 통로가 남게.
                     # 이게 없으면 주 통로 한가운데(사람이 많이 지나가서 붐비는 자리)를 추천한다
MAX_PATHS = 150     # 화면에 그릴 동선 수 상한

DISPLAY_KINDS = {"counter", "experience", "photo", "rack", "table", "shelf"}
DOOR_KINDS = {"entrance", "exit"}

ZONES = {
    "golden": {"label": "골든 존", "role": "hero"},
    "pass": {"label": "통과 동선", "role": "impulse"},
    "destination": {"label": "목적지 존", "role": "experience"},
    "dead": {"label": "사각지대", "role": "destination"},
}
ROLES = {
    "hero": "주력·신상품",
    "impulse": "충동구매·프로모션",
    "experience": "체험·고관여 상품",
    "destination": "목적 구매 상품",
}


class CalibrationError(ValueError):
    pass


def homography(src, dst):
    """4쌍의 점으로 원근 변환 행렬(3×3)을 구한다. 점이 한 줄에 놓이는 등 변환이
    정해지지 않으면 CalibrationError."""
    src, dst = np.asarray(src, float), np.asarray(dst, float)
    if src.shape != (4, 2) or dst.shape != (4, 2):
        raise CalibrationError("영상과 도면에서 각각 4개 지점을 찍어야 합니다.")
    for pts, where in ((src, "영상"), (dst, "도면")):
        # 어떤 세 점도 거의 한 줄이면 안 된다
        for i in range(4):
            a, b, c = (pts[j] for j in range(4) if j != i)
            (ux, uy), (vx, vy) = b - a, c - a
            if abs(ux * vy - uy * vx) < 1e-3 * max(1.0, np.ptp(pts) ** 2):
                raise CalibrationError(f"{where}에서 찍은 점 중 세 개가 거의 한 줄에 있어요. 서로 떨어진 네 곳을 찍어 주세요.")
    A = []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    _, _, vt = np.linalg.svd(np.asarray(A))
    H = vt[-1].reshape(3, 3)
    if abs(H[2, 2]) < 1e-12:
        raise CalibrationError("맞춤점으로 변환을 구하지 못했어요. 점을 다시 찍어 주세요.")
    return H / H[2, 2]


def project(H, pts):
    pts = np.asarray(pts, float)
    h = np.c_[pts, np.ones(len(pts))] @ H.T
    with np.errstate(divide="ignore", invalid="ignore"):
        out = h[:, :2] / h[:, 2:3]
    return out


def rect_dist(p, e):
    """점에서 회전된 직사각형(요소 e)까지 거리. 안쪽이면 0."""
    a = math.radians(e.get("rot") or 0)
    dx, dy = p[0] - e["x"], p[1] - e["y"]
    lx, ly = dx * math.cos(a) + dy * math.sin(a), -dx * math.sin(a) + dy * math.cos(a)
    return math.hypot(max(abs(lx) - e["w"] / 2, 0), max(abs(ly) - e["h"] / 2, 0))


def near_mask(pts, e, pad):
    """회전된 직사각형(요소 e) 둘레 pad 안에 든 점들."""
    a = math.radians(e.get("rot") or 0)
    c, s = math.cos(a), math.sin(a)
    dx, dy = pts[:, 0] - e["x"], pts[:, 1] - e["y"]
    lx, ly = dx * c + dy * s, -dx * s + dy * c
    return (np.abs(lx) <= e["w"] / 2 + pad) & (np.abs(ly) <= e["h"] / 2 + pad)


def _floor_tracks(H, tracks, fps, W, D):
    """트랙들을 도면으로 옮긴다. 반환: ([(점들 (n,2), 샘플마다 걸린 시간 (n,), 멈춤 여부 (n,))], 버린 점 비율)"""
    out, kept, dropped = [], 0, 0
    for pts in tracks:
        arr = np.asarray(pts, float)
        if len(arr) < 3:
            continue
        frames, q = arr[:, 0], project(H, arr[:, 1:3])
        ok = np.isfinite(q).all(1) & (q[:, 0] >= -MARGIN) & (q[:, 0] <= W + MARGIN) & (q[:, 1] >= -MARGIN) & (q[:, 1] <= D + MARGIN)
        kept += int(ok.sum())
        dropped += int((~ok).sum())
        if ok.sum() < 3:
            continue
        frames, q = frames[ok], q[ok]
        q[:, 0] = q[:, 0].clip(0, W)
        q[:, 1] = q[:, 1].clip(0, D)
        dt = np.diff(frames, prepend=frames[0] - 1) / fps
        dt = dt.clip(1 / fps, 1.0)                      # 잠깐 끊긴 구간이 시간을 부풀리지 않게
        step = np.r_[0.0, np.linalg.norm(np.diff(q, axis=0), axis=1)]
        speed = step / dt
        speed[0] = speed[1] if len(speed) > 1 else 0.0
        out.append((q, dt, speed < SLOW))
    total = kept + dropped
    return out, (dropped / total if total else 0.0)


def analyze(tracks_json, design, image_points, floor_points, products=(), camera_moved=False):
    """tracks_json: 동선 스캔의 tracks.json, design: 편집기 배치안({width,height,elements}).
    반환: 화면이 그대로 그리는 dict."""
    W, D = float(design["width"]), float(design["height"])
    H = homography(image_points, floor_points)
    fps = float(tracks_json.get("fps") or 10.0)
    staff = {str(s) for s in tracks_json.get("staff", [])}
    raw = [pts for tid, pts in tracks_json.get("tracks", {}).items() if tid not in staff]
    ft, outside = _floor_tracks(H, raw, fps, W, D)

    cols, rows = max(1, math.ceil(W / CELL)), max(1, math.ceil(D / CELL))
    visits = np.zeros((rows, cols), int)
    dwell = np.zeros((rows, cols))
    for q, dt, slow in ft:
        ci = np.minimum((q[:, 0] / CELL).astype(int), cols - 1)
        ri = np.minimum((q[:, 1] / CELL).astype(int), rows - 1)
        for r, c in set(zip(ri.tolist(), ci.tolist())):
            visits[r, c] += 1
        np.add.at(dwell, (ri[slow], ci[slow]), dt[slow])

    elements = design.get("elements", [])
    shown = [e for e in elements if e.get("kind") in DISPLAY_KINDS]
    n = len(ft)
    stats = []
    for e in shown:
        reach, stops, times = 0, 0, []
        for q, dt, slow in ft:
            m = near_mask(q, e, NEAR)
            if not m.any():
                continue
            reach += 1
            t = float(dt[m & slow].sum())
            if t >= STOP_MIN:
                stops += 1
                times.append(t)
        stats.append({
            "id": e["id"], "label": e.get("label", ""), "kind": e["kind"], "x": e["x"], "y": e["y"],
            "reach": reach, "share": round(reach / n, 3) if n else 0.0,
            "stop_rate": round(stops / reach, 3) if reach else 0.0,
            "stoppers": stops, "dwell_avg": round(float(np.mean(times)), 1) if times else 0.0,
        })

    _classify(stats)
    _assign_products(stats, products)
    hotspots = _hotspots(visits, elements, cols, rows, W, D)

    warnings = []
    if camera_moved:
        warnings.append("카메라가 움직인 영상이라 도면 위 위치가 맞지 않을 수 있어요.")
    if outside > 0.3:
        warnings.append(f"동선 점의 {round(outside * 100)}%가 도면 밖으로 나갔어요. 맞춤점을 다시 찍어 보세요.")
    if n < 10:
        warnings.append(f"도면에 올라온 동선이 {n}개뿐이라 추천이 흔들릴 수 있어요. 더 긴 영상을 올려 보세요.")
    if len(stats) < 2:
        warnings.append("매대가 두 개 이상 있어야 서로 비교해 자리를 나눌 수 있어요. 배치 편집에서 매대를 놓아 주세요.")

    step = 3
    paths = [[[round(float(x), 2), round(float(y), 2)] for x, y in q[::step]] for q, _, _ in ft[:MAX_PATHS]]
    return {
        "floor": {"width": W, "height": D, "cell": CELL},
        "grid": {"cols": cols, "rows": rows, "visits": visits.tolist(), "dwell": np.round(dwell, 1).tolist(),
                 "max_visits": int(visits.max()), "max_dwell": round(float(dwell.max()), 1)},
        "tracks_total": len(raw), "tracks_used": n, "outside_ratio": round(outside, 3),
        "elements": stats, "hotspots": hotspots, "paths": paths, "warnings": warnings,
        "params": {"near_m": NEAR, "stop_s": STOP_MIN, "slow_mps": SLOW},
        "roles": ROLES, "zones": {k: v["label"] for k, v in ZONES.items()},
    }


def _classify(stats):
    """매대 자리를 도달률·정지율의 평균 기준으로 네 가지로 나눈다 — 이 매장 안에서의 상대 비교.
    (중앙값은 매대가 서너 개뿐일 때 가운데 매대를 늘 "높음"으로 잡아서 평균을 쓴다.)"""
    if not stats:
        return
    share_mid = float(np.mean([s["share"] for s in stats]))
    stop_mid = float(np.mean([s["stop_rate"] for s in stats]))
    for s in stats:
        hi_reach = s["share"] >= share_mid and s["reach"] > 0
        hi_stop = s["stop_rate"] >= stop_mid and s["stoppers"] > 0
        zone = "golden" if hi_reach and hi_stop else "pass" if hi_reach else "destination" if hi_stop else "dead"
        pct, stop = round(s["share"] * 100), round(s["stop_rate"] * 100)
        s["zone"], s["zone_label"] = zone, ZONES[zone]["label"]
        s["role"] = ZONES[zone]["role"]
        s["role_label"] = ROLES[s["role"]]
        s["reason"] = {
            "golden": f"손님의 {pct}%가 이 앞을 지났고, 그중 {stop}%가 멈춰 봤어요. 가장 잘 보이고 오래 보는 자리라 주력 상품을 두세요.",
            "pass": f"손님의 {pct}%가 지나가지만 멈춘 사람은 {stop}%뿐이에요. 할인·한정처럼 한눈에 들어오는 상품으로 발길을 잡으세요.",
            "destination": f"지나간 손님은 {pct}%로 적지만, 온 사람은 평균 {s['dwell_avg']}초 머물렀어요. 설명이 필요한 체험 상품에 맞아요.",
            "dead": f"지나간 손님 {pct}%, 멈춘 비율 {stop}%로 둘 다 낮아요. 손님이 일부러 찾는 인기 상품을 두어 안쪽까지 끌어들이거나, 매대를 통로 쪽으로 옮겨 보세요.",
        }[zone]
        s["products"] = []


def _assign_products(stats, products):
    """상품을 성격에 맞는 자리에 나눠 놓는다. 같은 성격의 자리가 없으면 그 성격에 가장 가까운 자리로."""
    if not stats:
        return
    score = {
        "hero": lambda s: s["share"] * (0.5 + s["stop_rate"]),
        "impulse": lambda s: s["share"],
        "experience": lambda s: s["dwell_avg"] * (0.5 + s["stop_rate"]),
        "destination": lambda s: -s["share"],
    }
    for p in products or ():
        name, role = str(p.get("name", "")).strip()[:60], p.get("role")
        if not name or role not in ROLES:
            continue
        pool = [s for s in stats if s["role"] == role] or stats
        best = max(pool, key=lambda s: (-len(s["products"]), score[role](s)))
        best["products"].append(name)


def _hotspots(visits, elements, cols, rows, W, D):
    """매대가 없는데 손님이 많이 지나간 칸 — 매대를 하나 더 둘 만한 자리. 둘레가 넉넉히 빈 곳만."""
    nz = visits[visits > 0]
    if not len(nz):
        return []
    floor = max(2, int(np.percentile(nz, 75)))
    occupied = [e for e in elements if e.get("kind") not in DOOR_KINDS]
    doors = [e for e in elements if e.get("kind") in DOOR_KINDS]
    cands = []
    for r in range(rows):
        for c in range(cols):
            v = int(visits[r, c])
            if v < floor:
                continue
            p = np.array([[(c + 0.5) * CELL, (r + 0.5) * CELL]])
            if any(near_mask(p, e, NEAR)[0] for e in occupied) or any(near_mask(p, e, DOOR_CLEAR)[0] for e in doors):
                continue
            x, y = p[0]
            room = min([x, W - x, y, D - y] + [rect_dist((x, y), e) for e in occupied])
            if room < HOTSPOT_CLEAR:
                continue
            cands.append((v, float(p[0, 0]), float(p[0, 1])))
    picked = []
    for v, x, y in sorted(cands, reverse=True):
        if all(math.hypot(x - px, y - py) >= HOTSPOT_GAP for _, px, py in picked):
            picked.append((v, x, y))
        if len(picked) == 3:
            break
    return [{"x": round(x, 2), "y": round(y, 2), "visits": v,
             "reason": f"매대가 없는데 손님 {v}명이 지나간 자리예요. 둘레가 {HOTSPOT_CLEAR}m 넘게 비어 있어 매대를 하나 더 둬도 통로가 남아요."}
            for v, x, y in picked]


# ── 실측 vs 예측 ─────────────────────────────────────────────────────────
# 서버 시뮬레이션이 남긴 사람별 궤적(예측)에 동선 스캔과 똑같은 잣대(매대 둘레 NEAR m 안을
# 지나간 사람 비율)를 대어 매대마다 견준다. 실측 동선은 영상 속 짧은 조각이라 절대 비율이
# 낮게 나오므로, 차이는 "매대들 사이의 몫"(합이 1이 되게 나눈 값)과 순위로 본다.
COMPARE_STEP = 0.25   # 2초 간격 궤적 점 사이를 이만큼(m) 간격으로 메워서 잰다 — 안 메우면 매대를 건너뛴다


def _dense(path, step=COMPARE_STEP):
    pts = np.asarray([[p[1], p[2]] for p in path], float)
    if len(pts) < 2:
        return pts
    out = [pts[:1]]
    for a, b in zip(pts[:-1], pts[1:]):
        n = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        out.append(a + (b - a) * (np.arange(1, n + 1)[:, None] / n))
    return np.vstack(out)


def _ranks(values):
    """큰 값이 1등. 같은 값은 평균 순위(스피어만용)와 공동 순위(화면용)를 같이 낸다."""
    order = sorted(range(len(values)), key=lambda i: -values[i])
    avg, top = [0.0] * len(values), [0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for k in range(i, j + 1):
            avg[order[k]] = (i + j) / 2 + 1
            top[order[k]] = i + 1
        i = j + 1
    return avg, top


def compare_reach(design, real_elements, sim_paths, near=NEAR):
    """design: 편집기 배치안, real_elements: analyze()의 elements(id·share), sim_paths: [[t, x, y], ...] 목록.
    반환: {"rows": 차이가 큰 순서, "spearman": 순위 상관(-1~1, 못 재면 None), "top_hit": {"k", "hit"}, "sim_paths"}"""
    shown = [e for e in design.get("elements", []) if e.get("kind") in DISPLAY_KINDS]
    actual = {e["id"]: float(e.get("share", 0.0)) for e in real_elements}
    dense = [_dense(p) for p in sim_paths if len(p) >= 2]
    n = len(dense)
    rows = []
    for e in shown:
        hit = sum(1 for q in dense if near_mask(q, e, near).any())
        rows.append({"id": e["id"], "label": e.get("label", ""), "kind": e["kind"],
                     "actual": round(actual.get(e["id"], 0.0), 3), "predicted": round(hit / n, 3) if n else 0.0})
    if not rows:
        return {"rows": [], "spearman": None, "top_hit": {"k": 0, "hit": 0}, "sim_paths": n}

    for key in ("actual", "predicted"):
        total = sum(r[key] for r in rows)
        for r in rows:
            r[f"{key}_norm"] = round(r[key] / total, 3) if total else 0.0
        avg, top = _ranks([r[key] for r in rows])
        for r, a, t in zip(rows, avg, top):
            r[f"_{key}_avg"], r[f"{key}_rank"] = a, t
    for r in rows:
        r["gap"] = round(r["predicted_norm"] - r["actual_norm"], 3)

    spearman = None
    if len(rows) >= 2:
        xa = np.array([r["_actual_avg"] for r in rows])
        xp = np.array([r["_predicted_avg"] for r in rows])
        if xa.std() > 0 and xp.std() > 0:
            spearman = round(float(np.corrcoef(xa, xp)[0, 1]), 2)
    k = min(3, len(rows))
    top_a = {r["id"] for r in sorted(rows, key=lambda r: r["_actual_avg"])[:k]}
    top_p = {r["id"] for r in sorted(rows, key=lambda r: r["_predicted_avg"])[:k]}
    for r in rows:
        del r["_actual_avg"], r["_predicted_avg"]
    rows.sort(key=lambda r: -abs(r["gap"]))
    return {"rows": rows, "spearman": spearman, "top_hit": {"k": k, "hit": len(top_a & top_p)}, "sim_paths": n}
