// 배치 요소 기하 계산 — 편집기(충돌·통로 경고)와 시뮬레이션(이동 가능 격자)이
// 같은 함수를 쓴다. 좌표 규칙: 단위 m, 원점은 공간 좌상단, x는 오른쪽, y는
// 아래(도면을 위에서 본 방향). 요소의 x/y는 "중심점", rot은 도면에서 본
// 시계방향 각도(도). 기존 백엔드 단순 스키마는 x/y가 좌상단 모서리라서
// toBackendLayout()에서 변환한다.

const DEG = Math.PI / 180;

export function toLocal(px, py, e) {
  const dx = px - e.x, dy = py - e.y;
  const c = Math.cos((e.rot || 0) * DEG), s = Math.sin((e.rot || 0) * DEG);
  return [dx * c + dy * s, -dx * s + dy * c];
}

export function corners(e, pad = 0) {
  const hw = e.w / 2 + pad, hh = e.h / 2 + pad;
  const c = Math.cos((e.rot || 0) * DEG), s = Math.sin((e.rot || 0) * DEG);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx, ly]) => [e.x + lx * c - ly * s, e.y + lx * s + ly * c]);
}

export function pointInRect(px, py, e, pad = 0) {
  const [lx, ly] = toLocal(px, py, e);
  return Math.abs(lx) <= e.w / 2 + pad && Math.abs(ly) <= e.h / 2 + pad;
}

export function distToRect(px, py, e) {
  const [lx, ly] = toLocal(px, py, e);
  const qx = Math.max(Math.abs(lx) - e.w / 2, 0);
  const qy = Math.max(Math.abs(ly) - e.h / 2, 0);
  return Math.hypot(qx, qy);
}

export function bounds(e) {
  const cs = corners(e);
  const xs = cs.map((p) => p[0]), ys = cs.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

function segDist(p, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)));
  const cx = a[0] + vx * t, cy = a[1] + vy * t;
  return [Math.hypot(p[0] - cx, p[1] - cy), [cx, cy]];
}

function projOverlap(ca, cb, ax) {
  const pa = ca.map((p) => p[0] * ax[0] + p[1] * ax[1]);
  const pb = cb.map((p) => p[0] * ax[0] + p[1] * ax[1]);
  return Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
}

// 회전된 두 사각형이 겹치는지 (분리축 정리). 겹치는 깊이가 1cm 미만이면 맞닿은 것으로 본다.
export function rectsOverlap(a, b) {
  const ca = corners(a), cb = corners(b);
  const axes = [];
  for (const cs of [ca, cb]) {
    for (let i = 0; i < 2; i++) {
      const dx = cs[i + 1][0] - cs[i][0], dy = cs[i + 1][1] - cs[i][1];
      const len = Math.hypot(dx, dy) || 1;
      axes.push([-dy / len, dx / len]);
    }
  }
  return axes.every((ax) => projOverlap(ca, cb, ax) > 0.01);
}

// 두 사각형 사이 최소 거리와, 그 간격의 중간점(경고 표시 위치).
export function rectGap(a, b) {
  const ca = corners(a), cb = corners(b);
  let best = [Infinity, null, null];
  for (const [P, Q] of [[ca, cb], [cb, ca]]) {
    for (const p of P) {
      for (let i = 0; i < 4; i++) {
        const [d, c] = segDist(p, Q[i], Q[(i + 1) % 4]);
        if (d < best[0]) best = [d, p, c];
      }
    }
  }
  const [d, p, c] = best;
  return { dist: d, mid: p ? [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2] : [a.x, a.y] };
}

// 입구/출구가 붙어 있는 벽과, 공간 안쪽을 향하는 법선.
export function wallOf(e, W, H) {
  const d = { left: e.x, right: W - e.x, top: e.y, bottom: H - e.y };
  const side = Object.entries(d).sort((p, q) => p[1] - q[1])[0][0];
  const normal = { left: [1, 0], right: [-1, 0], top: [0, 1], bottom: [0, -1] }[side];
  return { side, dist: d[side], normal };
}

export const DOOR_KINDS = new Set(["entrance", "exit"]);
export const ZONE_KINDS = new Set(["counter", "experience", "photo", "rack", "table", "shelf"]);

// 기존 Flask 백엔드(/layouts/upload) 단순 스키마로 변환. 회전은 백엔드가
// 아직 지원하지 않아 축 정렬 외접 사각형으로 근사한다.
export function toBackendLayout(layout) {
  const stay = { counter: "판매형", experience: "체험형", photo: "체험형", fixture: "관람형", rack: "판매형", table: "판매형", shelf: "판매형" };
  const ent = layout.elements.find((e) => e.kind === "entrance");
  const ex = layout.elements.find((e) => e.kind === "exit");
  return {
    venue: { name: layout.venueName, width: layout.width, height: layout.height },
    entrance: ent ? { x: ent.x, y: ent.y } : { x: 0, y: layout.height / 2 },
    exit: ex ? { x: ex.x, y: ex.y } : { x: layout.width, y: layout.height / 2 },
    booths: layout.elements
      .filter((e) => ZONE_KINDS.has(e.kind))
      .map((e) => {
        const b = bounds(e);
        return {
          name: e.label,
          x: +b.minX.toFixed(2),
          y: +b.minY.toFixed(2),
          w: +(b.maxX - b.minX).toFixed(2),
          h: +(b.maxY - b.minY).toFixed(2),
          stay_type: stay[e.kind],
        };
      }),
  };
}
