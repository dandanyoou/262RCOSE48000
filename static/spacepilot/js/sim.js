// 브라우저 데모용 방문자 시뮬레이션. 백엔드 simulation.py(그리드 밀도 + 장애물
// 반발력)를 대신하는 게 아니라, 백엔드가 아직 내보내지 않는 "사람별 궤적"이
// 화면에서 어떻게 보일지 확인하려는 용도다. 실제 연동 시 이 모듈 대신
// GET /sim-runs/{id}/tracks 응답(track.schema.json)을 같은 결과 구조로 바꿔 넣는다.
//
// 모델: 0.5m 격자 위에서 구역별 거리장(Dijkstra)을 따라 내려가며 이동하고,
// 1m 칸의 밀도가 높을수록 느려진다. 구역마다 동시 이용 인원이 있어서 넘치면
// 줄을 서고, 유형별 인내 시간을 넘기면 포기하고 다음 구역으로 간다.

import { DOOR_KINDS, ZONE_KINDS, distToRect, pointInRect, wallOf } from "./geometry.js";
import { PERSONAS } from "./data.js";

export const CELL = 0.5; // 이동 격자 (m)
export const HEAT = 1; // 밀도 집계 칸 (m) — 명/㎡로 바로 읽힌다
export const REC = 2; // 기록 간격 (초)
const DT = 1;
const OBSTACLE_PAD = 0.25;
const RING = 0.85;
const DENSITY_SLOW = 0.45;
const MAX_DENSITY = 4; // 명/㎡ — 이 이상은 물리적으로 서 있기 어렵다

export const STATE = { walk: 0, queue: 1, dwell: 2, exit: 3 };

// 혼잡 단계 — 색만으로 구분하지 않도록 이름과 아이콘을 함께 쓴다.
export const LEVELS = [
  { key: "low", label: "여유", max: 0.75, icon: "level-1" },
  { key: "mid", label: "보통", max: 1.5, icon: "level-2" },
  { key: "high", label: "혼잡", max: 2.5, icon: "level-3" },
  { key: "very", label: "매우 혼잡", max: Infinity, icon: "level-4" },
];
export const levelOf = (density) => LEVELS.find((l) => density < l.max);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ZONE_BASE = {
  counter: { dwell: 80, cap: (e) => Math.max(2, Math.round(Math.max(e.w, e.h) * 1.4)) },
  experience: { dwell: 200, cap: (e) => Math.max(2, Math.round((e.w * e.h) / 1.2)) },
  photo: { dwell: 50, cap: () => 3 },
  rack: { dwell: 90, cap: (e) => Math.max(2, Math.round(Math.max(e.w, e.h) * 1.6)) },   // 앞뒤 양면에서 고른다
  table: { dwell: 70, cap: (e) => Math.max(2, Math.round((e.w + e.h) * 1.2)) },         // 사방에서 둘러본다
  shelf: { dwell: 60, cap: (e) => Math.max(1, Math.round(Math.max(e.w, e.h) * 0.9)) },  // 앞쪽 한 면만
};

class Heap {
  constructor() { this.a = []; }
  push(i, d) {
    const a = this.a;
    a.push([i, d]);
    let k = a.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (a[p][1] <= a[k][1]) break;
      [a[p], a[k]] = [a[k], a[p]];
      k = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < a.length && a[l][1] < a[m][1]) m = l;
        if (r < a.length && a[r][1] < a[m][1]) m = r;
        if (m === k) break;
        [a[m], a[k]] = [a[k], a[m]];
        k = m;
      }
    }
    return top;
  }
  get size() { return this.a.length; }
}

const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

// 이동 가능 격자와 구역별 거리장. 편집기의 "통로 막힘" 경고도 이걸로 판단한다.
export function buildNav(layout) {
  const { width: W, height: H } = layout;
  const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
  const walk = new Uint8Array(gw * gh);
  const obstacles = layout.elements.filter((e) => !DOOR_KINDS.has(e.kind));
  const center = (i) => [((i % gw) + 0.5) * CELL, (Math.floor(i / gw) + 0.5) * CELL];
  for (let i = 0; i < gw * gh; i++) {
    const [cx, cy] = center(i);
    if (cx < OBSTACLE_PAD || cy < OBSTACLE_PAD || cx > W - OBSTACLE_PAD || cy > H - OBSTACLE_PAD) continue;
    walk[i] = obstacles.some((e) => pointInRect(cx, cy, e, OBSTACLE_PAD)) ? 0 : 1;
  }
  const idx = (x, y) => {
    const cx = Math.min(gw - 1, Math.max(0, Math.floor(x / CELL)));
    const cy = Math.min(gh - 1, Math.max(0, Math.floor(y / CELL)));
    return cy * gw + cx;
  };

  function field(sources) {
    const f = new Float64Array(gw * gh).fill(Infinity);
    const heap = new Heap();
    for (const s of sources) { f[s] = 0; heap.push(s, 0); }
    while (heap.size) {
      const [i, d] = heap.pop();
      if (d > f[i]) continue;
      const x = i % gw, y = (i - x) / gw;
      for (const [dx, dy, c] of NB) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const j = ny * gw + nx;
        if (!walk[j]) continue;
        if (dx && dy && (!walk[y * gw + nx] || !walk[ny * gw + x])) continue; // 모서리 가로지르기 금지
        const nd = d + c;
        if (nd < f[j]) { f[j] = nd; heap.push(j, nd); }
      }
    }
    return f;
  }

  const ringCells = (e, r) => {
    const out = [];
    for (let i = 0; i < gw * gh; i++) {
      if (!walk[i]) continue;
      const [cx, cy] = center(i);
      if (distToRect(cx, cy, e) <= r) out.push(i);
    }
    return out;
  };

  const ent = layout.elements.find((e) => e.kind === "entrance");
  const ex = layout.elements.find((e) => e.kind === "exit");
  const problems = [];
  let spawn = null, spawnIdx = -1;
  if (!ent) problems.push({ type: "missing", kind: "entrance", text: "입구가 없어요. 왼쪽 목록에서 입구를 추가해 주세요." });
  else {
    const { normal } = wallOf(ent, W, H);
    spawn = [ent.x + normal[0] * 0.8, ent.y + normal[1] * 0.8];
    spawnIdx = idx(spawn[0], spawn[1]);
    if (!walk[spawnIdx]) {
      // 입구 바로 안쪽이 막혀 있으면 가장 가까운 이동 가능 칸에서 시작
      const near = ringCells(ent, 1.6);
      if (near.length) { spawnIdx = near[0]; spawn = center(spawnIdx); } else problems.push({ type: "blocked", id: ent.id, at: [ent.x, ent.y], text: "입구 안쪽이 막혀 있어 방문자가 들어올 수 없어요." });
    }
  }
  const exitCells = ex ? ringCells(ex, 1.1) : [];
  if (!ex) problems.push({ type: "missing", kind: "exit", text: "출구가 없어요. 왼쪽 목록에서 출구를 추가해 주세요." });
  const exitField = exitCells.length ? field(exitCells) : null;
  if (ex && spawnIdx >= 0 && walk[spawnIdx] && (!exitField || !isFinite(exitField[spawnIdx]))) {
    problems.push({ type: "blocked", id: ex.id, at: [ex.x, ex.y], text: "입구에서 출구까지 이어지는 통로가 없어요." });
  }

  const zones = [];
  for (const e of layout.elements.filter((z) => ZONE_KINDS.has(z.kind))) {
    const cells = ringCells(e, RING);
    const f = cells.length ? field(cells) : null;
    const reachable = !!f && spawnIdx >= 0 && isFinite(f[spawnIdx]);
    if (!reachable && spawnIdx >= 0 && walk[spawnIdx]) {
      problems.push({ type: "blocked", id: e.id, at: [e.x, e.y], text: `${e.label}에 다가갈 통로가 없어요.` });
    }
    zones.push({ el: e, cells, field: f, reachable, cap: ZONE_BASE[e.kind].cap(e), dwell: ZONE_BASE[e.kind].dwell });
  }
  return { W, H, gw, gh, walk, idx, center, spawn, spawnIdx, exitField, exitCells, zones, problems, entrance: ent, exit: ex };
}

function arrivalTimes(n, windowSec, mode, rng) {
  // 역누적분포로 입장 시각을 뽑는다. rush: 처음 25% 구간에 절반, ramp: 선형 증가.
  const out = [];
  for (let i = 0; i < n; i++) {
    const u = (i + rng()) / n;
    let t;
    if (mode === "rush") t = u < 0.5 ? (u / 0.5) * 0.25 : 0.25 + ((u - 0.5) / 0.5) * 0.75;
    else if (mode === "ramp") t = Math.sqrt(u);
    else t = u;
    out.push(t * windowSec);
  }
  return out.sort((a, b) => a - b);
}

function pickPlan(nav, persona, rng) {
  const pool = nav.zones.map((z, i) => ({ i, w: z.reachable ? (persona.prefer[z.el.kind] || 0.5) * (0.6 + rng() * 0.8) : 0 })).filter((z) => z.w > 0);
  const [lo, hi] = persona.stops;
  const k = Math.min(pool.length, lo + Math.floor(rng() * (hi - lo + 1)));
  const chosen = [];
  for (let n = 0; n < k; n++) {
    const total = pool.reduce((s, z) => s + z.w, 0);
    let r = rng() * total;
    const j = pool.findIndex((z) => (r -= z.w) <= 0);
    chosen.push(pool.splice(j < 0 ? pool.length - 1 : j, 1)[0].i);
  }
  // 가까운 순서로 돌아본다 (입구 기준 최근접 이웃)
  const plan = [];
  let from = nav.spawnIdx;
  while (chosen.length) {
    chosen.sort((a, b) => nav.zones[a].field[from] - nav.zones[b].field[from]);
    const next = chosen.shift();
    plan.push(next);
    const cells = nav.zones[next].cells;
    from = cells[Math.floor(rng() * cells.length)];
  }
  // 계산대는 들렀다면 마지막에
  const payIdx = nav.zones.findIndex((z) => z.el.label === "계산대");
  if (payIdx >= 0 && plan.includes(payIdx)) { plan.splice(plan.indexOf(payIdx), 1); plan.push(payIdx); }
  return plan;
}

// 결과 구조는 플레이어(seller.js)와 비교 화면이 같이 쓴다. onProgress가 있으면
// 일정 간격으로 이벤트 루프에 양보해 진행 표시가 갱신되게 한다.
export async function simulate(layout, settings, { seed = 11, onProgress } = {}) {
  const nav = buildNav(layout);
  const rng = mulberry32(seed);
  const duration = settings.durationMin * 60;
  const frames = Math.floor(duration / REC) + 1;
  const hw = Math.ceil(nav.W / HEAT), hh = Math.ceil(nav.H / HEAT);
  const heat = new Uint8Array(frames * hw * hh);
  const inside = new Uint16Array(frames);
  const outside = new Uint16Array(frames);
  const Z = nav.zones.length;
  const zoneSeries = nav.zones.map(() => ({
    occ: new Uint16Array(frames), queue: new Uint16Array(frames), visits: new Uint16Array(frames),
    dwell: new Float32Array(frames), abandon: new Uint16Array(frames),
  }));

  if (!nav.spawn || !nav.exitField || nav.problems.some((p) => p.type === "missing" || (p.type === "blocked" && (p.id === nav.entrance?.id || p.id === nav.exit?.id)))) {
    return { ok: false, problems: nav.problems, layoutId: layout.id };
  }

  const mixTotal = Object.values(settings.mix).reduce((s, v) => s + v, 0) || 1;
  const personaKeys = Object.keys(PERSONAS);
  const times = arrivalTimes(settings.visitors, duration * 0.8, settings.arrival, rng);
  const pending = times.map((t) => {
    let r = rng() * mixTotal, key = personaKeys[0];
    for (const k of personaKeys) { if ((r -= settings.mix[k] || 0) <= 0) { key = k; break; } }
    return { t, persona: key };
  });

  const agents = [];
  const active = [];
  const occ = new Int16Array(Z);
  const visitsTotal = new Uint32Array(Z), dwellTotal = new Float64Array(Z), abandonTotal = new Uint32Array(Z);
  const visitorsPerZone = nav.zones.map(() => new Set());
  const heatNow = new Uint16Array(hw * hh);
  const hIdx = (x, y) => Math.min(hh - 1, Math.max(0, Math.floor(y / HEAT))) * hw + Math.min(hw - 1, Math.max(0, Math.floor(x / HEAT)));

  // 한 칸(1㎡)에 MAX_DENSITY명 이상이면 그 칸으로 들어가지 않고 기다린다 —
  // 실제로는 사람이 겹쳐 설 수 없으니 밀도가 무한정 오르지 않게 막는 장치.
  const moveTo = (a, x, y) => {
    const h0 = hIdx(a.x, a.y), h1 = hIdx(x, y);
    if (h0 !== h1) { heatNow[h0]--; heatNow[h1]++; }
    a.x = x; a.y = y;
  };
  const stepToward = (a, f) => {
    let budget = a.speed / (1 + DENSITY_SLOW * Math.max(0, heatNow[hIdx(a.x, a.y)] - 1)) * DT;
    for (let it = 0; it < 4 && budget > 1e-3; it++) {
      const i = nav.idx(a.x, a.y);
      if (f[i] === 0) return true;
      const x = i % nav.gw, y = (i - x) / nav.gw;
      let best = -1, bv = f[i];
      for (const [dx, dy] of NB) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= nav.gw || ny >= nav.gh) continue;
        const j = ny * nav.gw + nx;
        if (f[j] < bv) { bv = f[j]; best = j; }
      }
      if (best < 0) return f[i] === 0 || !isFinite(f[i]);
      const [tx0, ty0] = nav.center(best);
      const tx = tx0 + a.ox, ty = ty0 + a.oy;
      if (hIdx(tx, ty) !== hIdx(a.x, a.y) && heatNow[hIdx(tx, ty)] >= MAX_DENSITY && rng() > 0.25) break; // 가끔은 비집고 지나간다 (교착 방지)
      const d = Math.hypot(tx - a.x, ty - a.y);
      if (d <= budget) { moveTo(a, tx, ty); budget -= d; } else { moveTo(a, a.x + ((tx - a.x) / d) * budget, a.y + ((ty - a.y) / d) * budget); budget = 0; }
    }
    return f[nav.idx(a.x, a.y)] === 0;
  };
  const drift = (a, spot, v) => {
    const dx = spot[0] - a.x, dy = spot[1] - a.y, d = Math.hypot(dx, dy);
    if (d > 0.05) { const k = Math.min(1, v / d); moveTo(a, a.x + dx * k, a.y + dy * k); }
  };
  // 줄은 구역 앞에서 바깥쪽으로 늘어선다 — 대기 순번이 뒤일수록 거리장 값이 큰 칸에 선다.
  const queueSpot = (zone, rank) => {
    const lo = 0.9 + rank * 0.4, hi = lo + 1.2;
    const cand = [];
    for (let j = 0; j < zone.field.length; j++) if (nav.walk[j] && zone.field[j] >= lo && zone.field[j] < hi) cand.push(j);
    if (!cand.length) return null;
    const [cx, cy] = nav.center(cand[Math.floor(rng() * cand.length)]);
    return [cx + (rng() - 0.5) * 0.3, cy + (rng() - 0.5) * 0.3];
  };
  const qLive = new Int16Array(Z);

  let next = 0;
  const steps = duration / DT;
  for (let s = 0; s <= steps; s++) {
    const t = s * DT;
    heatNow.fill(0);
    for (const a of active) heatNow[hIdx(a.x, a.y)]++;
    // 입구 안쪽이 꽉 차 있으면 밖에서 기다린다 — 이 인원이 "입장 대기"로 집계된다
    let admitted = 0;
    while (next < pending.length && pending[next].t <= t && heatNow[hIdx(nav.spawn[0], nav.spawn[1])] < MAX_DENSITY && admitted < 3) {
      admitted++;
      const { persona } = pending[next++];
      const P = PERSONAS[persona];
      const a = {
        id: agents.length, persona, P,
        x: nav.spawn[0] + (rng() - 0.5) * 1.6, y: nav.spawn[1] + (rng() - 0.5) * 0.4,
        ox: (rng() - 0.5) * 0.3, oy: (rng() - 0.5) * 0.3,
        speed: P.speed * (0.85 + rng() * 0.3),
        plan: pickPlan(nav, P, rng), step: 0, state: STATE.walk, timer: 0, waited: 0, zone: -1,
        spawnFrame: Math.ceil(t / REC), endFrame: -1, track: [], states: [],
      };
      agents.push(a);
      active.push(a);
      heatNow[hIdx(a.x, a.y)]++;
    }
    let waitingOutside = 0;
    for (let k = next; k < pending.length && pending[k].t <= t; k++) waitingOutside++;

    for (const a of active) {
      if (a.state === STATE.dwell) {
        a.timer -= DT;
        if (a.dwellSpot) drift(a, a.dwellSpot, 0.5); // 체류 중에는 구역 앞에서 천천히 자리를 잡는다
        if (a.timer <= 0) {
          occ[a.zone]--; visitsTotal[a.zone]++; dwellTotal[a.zone] += a.dwellLen; visitorsPerZone[a.zone].add(a.id);
          a.step++; a.state = STATE.walk; a.zone = -1; a.dwellSpot = null;
        }
        continue;
      }
      if (a.state === STATE.queue) {
        const z = a.plan[a.step];
        a.waited += DT;
        if (a.queueSpot) drift(a, a.queueSpot, 0.7);
        if (occ[z] < nav.zones[z].cap) {
          qLive[z]--; a.state = STATE.walk; a.queueSpot = null; // 자리가 나면 다시 다가가서 이용
        } else if (a.waited > a.P.patience) {
          qLive[z]--; abandonTotal[z]++; a.step++; a.state = STATE.walk; a.waited = 0; a.queueSpot = null;
        }
        continue;
      }
      if (a.step < a.plan.length) {
        const z = a.plan[a.step];
        const zone = nav.zones[z];
        if (stepToward(a, zone.field)) {
          if (occ[z] < zone.cap) {
            occ[z]++; a.zone = z; a.state = STATE.dwell; a.waited = 0;
            a.dwellLen = zone.dwell * a.P.dwell * (0.6 + rng() * 0.8);
            a.timer = a.dwellLen;
            // 이용 자리는 구역 둘레 중 덜 붐비는 곳으로 — 한 칸에 몰려 서지 않게
            let c = zone.cells[Math.floor(rng() * zone.cells.length)];
            for (let k = 0; k < 4; k++) {
              const alt = zone.cells[Math.floor(rng() * zone.cells.length)];
              const [ax, ay] = nav.center(alt), [bx, by] = nav.center(c);
              if (heatNow[hIdx(ax, ay)] < heatNow[hIdx(bx, by)]) c = alt;
            }
            const [cx, cy] = nav.center(c);
            a.dwellSpot = [cx + (rng() - 0.5) * 0.3, cy + (rng() - 0.5) * 0.3];
            heatNow[hIdx(cx, cy)]++; // 자리를 맡아 둔다 (같은 스텝의 다음 사람이 피하도록)
          } else {
            a.state = STATE.queue;
            a.queueSpot = queueSpot(zone, qLive[z]);
            qLive[z]++;
          }
        }
      } else {
        a.state = STATE.exit;
        if (stepToward(a, nav.exitField)) a.done = true;
      }
    }

    if (s % REC === 0) {
      const f = s / REC;
      let count = 0;
      for (const a of active) {
        if (a.done) continue;
        a.track.push(a.x, a.y);
        a.states.push(a.state);
        count++;
      }
      inside[f] = count;
      outside[f] = waitingOutside;
      heat.set(heatNow.map((v) => Math.min(255, v)), f * hw * hh);
      const queues = new Uint16Array(Z);
      for (const a of active) if (a.state === STATE.queue && !a.done) queues[a.plan[a.step]]++;
      for (let z = 0; z < Z; z++) {
        zoneSeries[z].occ[f] = occ[z];
        zoneSeries[z].queue[f] = queues[z];
        zoneSeries[z].visits[f] = visitsTotal[z];
        zoneSeries[z].dwell[f] = dwellTotal[z];
        zoneSeries[z].abandon[f] = abandonTotal[z];
      }
    }

    for (let k = active.length - 1; k >= 0; k--) {
      const a = active[k];
      if (a.done) { a.endFrame = Math.floor(s / REC); active.splice(k, 1); }
    }
    if (onProgress && s % 600 === 0) {
      onProgress(s / steps);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  for (const a of active) a.endFrame = frames - 1;

  const tracks = agents.map((a) => ({ persona: a.persona, spawnFrame: a.spawnFrame, track: Float32Array.from(a.track), states: Uint8Array.from(a.states) }));
  const result = {
    ok: true, layoutId: layout.id, settings: structuredClone(settings), duration, frames, rec: REC,
    heat: { w: hw, h: hh, cell: HEAT, data: heat },
    inside, outside, agents: tracks,
    zones: nav.zones.map((z, i) => ({ id: z.el.id, label: z.el.label, kind: z.el.kind, x: z.el.x, y: z.el.y, cap: z.cap, reachable: z.reachable, ...zoneSeries[i], uniqueVisitors: visitorsPerZone[i].size })),
    problems: nav.problems,
    entrance: nav.entrance ? [nav.entrance.x, nav.entrance.y] : null,
  };
  result.summary = summarize(result);
  onProgress?.(1);
  return result;
}

export function heatAt(result, f) {
  const n = result.heat.w * result.heat.h;
  return result.heat.data.subarray(f * n, (f + 1) * n);
}

function summarize(r) {
  const { w, h } = r.heat;
  let peakInside = 0, peakInsideFrame = 0;
  r.inside.forEach((v, f) => { if (v > peakInside) { peakInside = v; peakInsideFrame = f; } });
  let peak = { density: 0, frame: 0, x: 0, y: 0 };
  // 입구 주변 혼잡은 칸 하나의 순간값이 아니라 입구 반경 3m 칸들의 평균 밀도로 본다 (튀는 값 완화)
  const entCells = [];
  for (let i = 0; i < w * h; i++) {
    const x = (i % w) + 0.5, y = Math.floor(i / w) + 0.5;
    if (r.entrance && Math.hypot(x - r.entrance[0], y - r.entrance[1]) <= 3) entCells.push(i);
  }
  let entrancePeak = 0, entrancePeakFrame = 0;
  for (let f = 0; f < r.frames; f++) {
    const hm = heatAt(r, f);
    for (let i = 0; i < hm.length; i++) {
      const v = hm[i];
      if (v > peak.density) peak = { density: v, frame: f, x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 };
    }
    if (entCells.length) {
      let sum = 0;
      for (const i of entCells) sum += hm[i];
      const mean = sum / entCells.length;
      if (mean > entrancePeak) { entrancePeak = mean; entrancePeakFrame = f; }
    }
  }
  const stays = r.agents.filter((a) => a.track.length > 2).map((a) => (a.track.length / 2) * r.rec);
  const avgStay = stays.length ? stays.reduce((s, v) => s + v, 0) / stays.length : 0;
  const last = r.frames - 1;
  const total = r.agents.length || 1;
  const zones = r.zones.map((z) => {
    let peakQueue = 0, peakQueueFrame = 0;
    z.queue.forEach((v, f) => { if (v > peakQueue) { peakQueue = v; peakQueueFrame = f; } });
    const visits = z.visits[last];
    return { id: z.id, label: z.label, kind: z.kind, visits, visitRatio: z.uniqueVisitors / total, avgDwell: visits ? z.dwell[last] / visits : 0, abandons: z.abandon[last], peakQueue, peakQueueFrame };
  });
  const totalAbandon = zones.reduce((s, z) => s + z.abandons, 0);
  let peakOutside = 0, peakOutsideFrame = 0;
  r.outside.forEach((v, f) => { if (v > peakOutside) { peakOutside = v; peakOutsideFrame = f; } });
  return { visitors: r.agents.length, peakInside, peakInsideFrame, peak, entrancePeak, entrancePeakFrame, avgStay, zones, totalAbandon, peakOutside, peakOutsideFrame, w, h };
}
