"""1층 공통 행동 엔진 — 데이터 없이 돌아가는 최소 Social-Force-lite 구현.

Mesa 같은 외부 ABM 라이브러리 대신 순수 Python으로 구현했다 (design doc Open
Question: "1층 행동 엔진을 Mesa 라이브러리로 쓸지 자체 구현할지"는 아직 열려
있음 — 이 구현은 그 질문에 대한 "자체 구현" 답을 1차로 시도해본 것이다).
그리드 기반 밀도 근사로 O(N) per step을 유지해 5000 에이전트도 순수 Python
에서 감당 가능한 속도를 낸다 (NFR-10: 부스 50개/방문자 5천명 기준 5분 이내
[estimated] — 큰 입력에서는 여전히 벤치마크 필요).
"""

import heapq
import math
import random
from collections import defaultdict

CELL_SIZE = 1.0  # meters
BASE_SPEED = 1.3  # m/s, 평균 보행 속도
DENSITY_K = 2.5  # 밀도에 따른 속도 저하 계수
BOOTH_ZONE_MARGIN = 1.0  # 부스 경계에서 혼잡도를 셀 때 여유 거리
NAV_CELL = 0.5  # 길찾기 격자(m) — 부스 사이 통로(보통 0.9m 이상)가 막히지 않을 만큼 잘게
NAV_PAD = 0.2  # 부스 경계에서 이만큼은 몸이 닿아 못 지나간다고 본다
APPROACH = 0.8  # 부스 둘레 이 거리 안에 들면 "도착" — 부스 안이 아니라 앞에 서서 본다
EXIT_REACH = 1.5  # 출구 점에서 이 거리 안이면 나간 것 — 문은 폭이 있다. 점 하나로 두면 그 칸에 몰려 꽉 막힌다
MIN_CROWD_SPEED = 0.2  # m/s — 아무리 붐벼도 조금씩은 밀려 나간다 (밀도 감속만 있으면 출구 앞이 영영 멈춘다)
QUEUE_DENSITY_THRESHOLD = 15.0  # FR-13 포기 확률이 생기는 밀도 기준치.
# 주의: 이 값은 "실제 사람 밀도 명/㎡"가 아니라 이 모델이 셀(1m×1m) 단위로
# 재는 밀도 스케일에 맞춘 값이다 — 입장 파도·점 좌표 양자화 때문에 모델 내
# 밀도가 실제 인파 밀도보다 몇 배 높게 잡힌다. 실제 밀도 기준(3명/㎡)을 그대로
# 썼다가 거의 모든 방문에서 포기하는 버그가 났었다.
QUEUE_ABANDON_SLOPE = 0.04  # 임계치를 넘은 정도에 따른 포기 확률 증가율

TRACK_EVERY_S = 2.0   # 사람별 궤적을 남기는 간격(초)
TRACK_LIMIT = 300     # 궤적을 남기는 사람 수 상한 — 5000명을 다 남기면 응답이 수십 MB가 된다

STAY_TYPE_BASE_SECONDS = {
    "관람형": 20,
    "체험형": 90,
    "판매형": 60,
}


def _cell_key(x, y):
    return (int(x // CELL_SIZE), int(y // CELL_SIZE))


def _rect_dist(px, py, booth):
    dx = max(booth.x - px, 0.0, px - (booth.x + booth.w))
    dy = max(booth.y - py, 0.0, py - (booth.y + booth.h))
    return math.hypot(dx, dy)


class _Nav:
    """0.5m 격자 길찾기. 목표(부스 앞 둘레, 출구)마다 거리장을 한 번 구해 두고, 사람은 지금 칸에서
    거리가 줄어드는 이웃 칸으로 걷는다. 목표로 곧장 걷다가 사이에 낀 부스에 밀려나기만 하던
    예전 방식은 부스가 빽빽한 매장에서 대부분이 제자리에 갇혔다 (2026-12-11 QA)."""

    def __init__(self, venue, layout, booths):
        xs = [layout.entrance_x, layout.exit_x] + [b.x + b.w for b in booths]
        ys = [layout.entrance_y, layout.exit_y] + [b.y + b.h for b in booths]
        W = venue.width if venue is not None else max(xs) + 1.0
        H = venue.height if venue is not None else max(ys) + 1.0
        self.gw, self.gh = max(1, math.ceil(W / NAV_CELL)), max(1, math.ceil(H / NAV_CELL))
        self.blocked = set()
        for b in booths:
            for cx in range(max(0, int((b.x - NAV_PAD) // NAV_CELL)), min(self.gw, int((b.x + b.w + NAV_PAD) // NAV_CELL) + 1)):
                for cy in range(max(0, int((b.y - NAV_PAD) // NAV_CELL)), min(self.gh, int((b.y + b.h + NAV_PAD) // NAV_CELL) + 1)):
                    px, py = self.center((cx, cy))
                    if _rect_dist(px, py, b) < NAV_PAD:
                        self.blocked.add((cx, cy))
        self.fields = {}

    def cell(self, x, y):
        return (min(self.gw - 1, max(0, int(x // NAV_CELL))), min(self.gh - 1, max(0, int(y // NAV_CELL))))

    def center(self, c):
        return ((c[0] + 0.5) * NAV_CELL, (c[1] + 0.5) * NAV_CELL)

    def _free(self):
        return ((cx, cy) for cx in range(self.gw) for cy in range(self.gh) if (cx, cy) not in self.blocked)

    def _neighbors(self, c):
        x, y = c
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                if not dx and not dy:
                    continue
                n = (x + dx, y + dy)
                if not (0 <= n[0] < self.gw and 0 <= n[1] < self.gh) or n in self.blocked:
                    continue
                if dx and dy and ((x + dx, y) in self.blocked or (x, y + dy) in self.blocked):
                    continue  # 부스 모서리를 대각선으로 파고들지 않게
                yield n, (1.4142 if dx and dy else 1.0)

    def field(self, booth):
        """booth가 None이면 출구. 갈 수 없으면 None."""
        key = "exit" if booth is None else booth.id
        if key in self.fields:
            return self.fields[key]
        if booth is None:
            ex = (self._exit[0], self._exit[1])
            goals = [c for c in self._free() if math.dist(self.center(c), ex) <= EXIT_REACH]
            if not goals:
                goals = sorted(self._free(), key=lambda c: math.dist(self.center(c), ex))[:1]
        else:
            goals = [c for c in self._free() if _rect_dist(*self.center(c), booth) <= APPROACH]
            if not goals:  # 사방이 막힌 부스 — 조금 더 떨어진 자리에서라도 본다
                goals = [c for c in self._free() if _rect_dist(*self.center(c), booth) <= APPROACH + 1.0]
        dist = {}
        heap = [(0.0, g) for g in goals]
        for g in goals:
            dist[g] = 0.0
        heapq.heapify(heap)
        while heap:
            d, c = heapq.heappop(heap)
            if d > dist.get(c, math.inf):
                continue
            for n, w in self._neighbors(c):
                nd = d + w
                if nd < dist.get(n, math.inf):
                    dist[n] = nd
                    heapq.heappush(heap, (nd, n))
        if not dist:
            self.fields[key] = None
            return None
        # 칸마다 다음에 밟을 칸을 미리 정해 둔다 — 걸을 때마다 이웃을 다시 뒤지지 않게
        nxt = {}
        for c, d in dist.items():
            if d > 0:
                best = min(self._neighbors(c), key=lambda nw: dist.get(nw[0], math.inf))[0]
                if dist.get(best, math.inf) < d:
                    nxt[c] = best
        self.fields[key] = (dist, nxt)
        return self.fields[key]

    def arrived(self, a, fld):
        return fld[0].get(self.cell(a.x, a.y)) == 0.0

    def move(self, a, fld, budget):
        """거리장을 따라 budget(m)만큼 걷는다. 칸 중심을 차례로 밟는다."""
        dist_map, nxt_map = fld
        for _ in range(6):
            if budget <= 1e-6:
                return
            c = self.cell(a.x, a.y)
            d = dist_map.get(c, math.inf)
            if d == 0.0:
                return
            if d == math.inf:  # 부스 안이나 갈 수 없는 칸(입구 지터 등) — 가장 가까운 길 칸으로 빠져나온다
                near = [(math.dist((a.x, a.y), self.center(n)), n) for n in
                        ((c[0] + i, c[1] + j) for i in range(-3, 4) for j in range(-3, 4)) if n in dist_map]
                if not near:
                    return
                nxt = min(near)[1]
            else:
                nxt = nxt_map.get(c)
                if nxt is None:
                    return
            tx, ty = self.center(nxt)
            dx, dy = tx - a.x, ty - a.y
            dist = math.hypot(dx, dy)
            if dist < 1e-6:
                continue
            step = min(budget, dist)
            a.x += dx / dist * step
            a.y += dy / dist * step
            budget -= step


def _booths_in_zone(booth, x, y):
    return (
        booth.x - BOOTH_ZONE_MARGIN <= x <= booth.x + booth.w + BOOTH_ZONE_MARGIN
        and booth.y - BOOTH_ZONE_MARGIN <= y <= booth.y + booth.h + BOOTH_ZONE_MARGIN
    )


class Agent:
    __slots__ = ("x", "y", "targets", "target_idx", "dwell_left", "in_booth", "visited", "done", "path")

    def __init__(self, x, y, targets):
        self.x = x
        self.y = y
        self.targets = targets  # list of (booth_or_None, goal_x, goal_y, stay_seconds)
        self.target_idx = 0
        self.dwell_left = 0.0
        self.in_booth = None
        self.visited = set()
        self.done = False
        self.path = None  # 궤적을 남기는 사람만 [[t, x, y], ...]

    def current_goal(self):
        if self.target_idx >= len(self.targets):
            return None
        return self.targets[self.target_idx]


def _pick_route(booths, entrance, exit_pt, rng):
    """부스 2~4개를 무작위로 골라 입구->부스들->출구 순서의 목표 리스트를 만든다."""
    k = min(len(booths), rng.randint(2, 4))
    chosen = rng.sample(booths, k) if booths else []
    targets = []
    for b in chosen:
        cx, cy = b.x + b.w / 2, b.y + b.h / 2
        stay = STAY_TYPE_BASE_SECONDS.get(b.stay_type, 30) * rng.uniform(0.7, 1.3)
        targets.append((b, cx, cy, stay))
    targets.append((None, exit_pt[0], exit_pt[1], 0))
    return targets


def run_simulation(venue, layout, booths, visitor_count, seed=None, dt=1.0, max_seconds=1800,
                   track_every=TRACK_EVERY_S, track_limit=TRACK_LIMIT):
    """venue/layout은 치수와 입/출구를, booths는 Booth 행 목록을 받는다.

    반환값: dict(booth_stats, bottleneck_ranking, overall_congestion_score, heatmap_cells, cell_size, tracks)
    tracks는 먼저 들어온 track_limit명의 위치를 track_every초마다 남긴 것 — 실측 동선과 같은
    기준(매대 앞을 지나간 비율 등)으로 견주는 데 쓴다. 기록은 난수를 쓰지 않아 결과를 바꾸지 않는다.
    """
    rng = random.Random(seed)
    entrance = (layout.entrance_x, layout.entrance_y)
    exit_pt = (layout.exit_x, layout.exit_y)

    agents = []
    arrival_wave = max(1, visitor_count // 60)  # 입장은 ~60틱에 걸쳐 분산 (입구 몰림 완화)
    pending = list(range(visitor_count))

    booth_dwell_totals = defaultdict(float)
    booth_visit_counts = defaultdict(int)
    cell_max_density = defaultdict(float)
    nav = _Nav(venue, layout, booths)
    nav._exit = exit_pt
    paths = []
    record_steps = max(1, round(track_every / dt))

    t = 0.0
    steps = 0
    max_steps = int(max_seconds / dt)
    while (pending or agents) and steps < max_steps:
        # 새 방문객 입장 (파도형 입장 분포, dev spec FR-10)
        for _ in range(min(arrival_wave, len(pending))):
            pending.pop()
            targets = _pick_route(booths, entrance, exit_pt, rng)
            # 입구 한 점에 전원이 겹쳐 밀도가 비현실적으로 치솟지 않도록 약간의
            # 지터를 준다 (실제 입구는 폭이 있는 문/통로이지 좌표 하나가 아니다).
            jx = entrance[0] + rng.uniform(-1.0, 1.0)
            jy = entrance[1] + rng.uniform(-1.0, 1.0)
            agent = Agent(jx, jy, targets)
            if len(paths) < track_limit:
                agent.path = [[round(t, 1), round(jx, 1), round(jy, 1)]]
                paths.append(agent.path)
            agents.append(agent)

        # 그리드 밀도 계산 (O(N) per step)
        cell_counts = defaultdict(int)
        for a in agents:
            cell_counts[_cell_key(a.x, a.y)] += 1
        cell_area = CELL_SIZE * CELL_SIZE
        for key, cnt in cell_counts.items():
            density = cnt / cell_area
            if density > cell_max_density[key]:
                cell_max_density[key] = density

        next_agents = []
        for a in agents:
            goal = a.current_goal()
            if goal is None:
                continue  # 퇴장 완료
            booth, gx, gy, stay = goal

            if a.dwell_left > 0:
                a.dwell_left -= dt
                if a.dwell_left <= 0 and booth is not None:
                    booth_dwell_totals[booth.id] += stay
                    booth_visit_counts[booth.id] += 1
                    a.target_idx += 1
                next_agents.append(a)
                continue

            fld = nav.field(booth)
            if fld is None:  # 갈 길이 없는 목표 — 건너뛴다
                a.target_idx += 1
                if a.current_goal() is not None:
                    next_agents.append(a)
                continue
            if nav.arrived(a, fld):
                if booth is not None and booth.id not in a.visited:
                    # FR-13: 대기열이 길면 우회/포기. 부스 바로 앞 밀집도가
                    # 기준을 넘으면 일정 확률로 포기하고 다음 목표로 넘어간다.
                    local_density = cell_counts[_cell_key(a.x, a.y)] / cell_area
                    abandon_p = min(0.9, max(0.0, (local_density - QUEUE_DENSITY_THRESHOLD) * QUEUE_ABANDON_SLOPE))
                    if abandon_p > 0 and rng.random() < abandon_p:
                        a.target_idx += 1
                        goal = a.current_goal()
                        if goal is None:
                            continue  # 퇴장
                        next_agents.append(a)
                        continue
                    a.visited.add(booth.id)
                    a.dwell_left = stay
                    next_agents.append(a)
                    continue
                a.target_idx += 1
                goal = a.current_goal()
                if goal is None:
                    continue  # 퇴장
                next_agents.append(a)
                continue

            density_here = cell_counts[_cell_key(a.x, a.y)] / cell_area
            speed = max(MIN_CROWD_SPEED, BASE_SPEED / (1.0 + DENSITY_K * density_here))
            nav.move(a, fld, speed * dt)
            next_agents.append(a)

        alive = {id(a) for a in next_agents}
        gone = [a for a in agents if a.path is not None and id(a) not in alive]
        agents = next_agents
        t += dt
        steps += 1
        for a in gone:   # 나가는 순간도 남긴다 (출구까지 이어지게)
            a.path.append([round(t, 1), round(a.x, 1), round(a.y, 1)])
        if steps % record_steps == 0:
            for a in agents:
                if a.path is not None:
                    a.path.append([round(t, 1), round(a.x, 1), round(a.y, 1)])

    # 부스별 통계
    booth_stats = {}
    for b in booths:
        visits = booth_visit_counts.get(b.id, 0)
        total_dwell = booth_dwell_totals.get(b.id, 0.0)
        booth_stats[b.id] = {
            "name": b.name,
            "avg_dwell_s": round(total_dwell / visits, 1) if visits else 0.0,
            "visit_ratio": round(visits / visitor_count, 3) if visitor_count else 0.0,
        }

    # 부스 구역(margin 포함) 안의 셀 중 최대 밀도를 부스의 혼잡도로 집계
    bottleneck_ranking = []
    for b in booths:
        max_density = 0.0
        for (cx, cy), density in cell_max_density.items():
            wx, wy = (cx + 0.5) * CELL_SIZE, (cy + 0.5) * CELL_SIZE
            if _booths_in_zone(b, wx, wy) and density > max_density:
                max_density = density
        bottleneck_ranking.append({"booth_id": b.id, "name": b.name, "congestion_score": round(max_density, 3)})

    # 부스 구역 밖(복도)의 전역 최대 밀도도 "일반 구역" 항목으로 추가
    corridor_max = 0.0
    for (cx, cy), density in cell_max_density.items():
        wx, wy = (cx + 0.5) * CELL_SIZE, (cy + 0.5) * CELL_SIZE
        if not any(_booths_in_zone(b, wx, wy) for b in booths) and density > corridor_max:
            corridor_max = density
    bottleneck_ranking.append({"booth_id": None, "name": "복도/일반 구역", "congestion_score": round(corridor_max, 3)})

    bottleneck_ranking.sort(key=lambda r: r["congestion_score"], reverse=True)
    overall_congestion_score = round(sum(r["congestion_score"] for r in bottleneck_ranking[:3]), 3)

    # 캔버스 히트맵용 원본 셀 데이터 (정규화는 프론트에서 — 레이아웃마다 최대
    # 밀도가 다르므로 비교 화면에서는 두 배치안 공통 스케일로 맞춰야 한다).
    heatmap_cells = [
        {"x": round((cx + 0.5) * CELL_SIZE, 2), "y": round((cy + 0.5) * CELL_SIZE, 2), "density": round(density, 3)}
        for (cx, cy), density in cell_max_density.items()
        if density > 0
    ]

    return {
        "booth_stats": booth_stats,
        "bottleneck_ranking": bottleneck_ranking,
        "overall_congestion_score": overall_congestion_score,
        "heatmap_cells": heatmap_cells,
        "cell_size": CELL_SIZE,
        "tracks": {"every_s": float(track_every), "agents": paths},
    }
