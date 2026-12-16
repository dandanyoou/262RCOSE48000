// 팝업 탐색 · 지도 — 실제 성수동 도로와 건물(OpenStreetMap 실측) 위에 팝업 핀을 올린 2D 지도.
// 바탕(도로·건물·길 이름)은 캔버스에, 핀과 이름표는 HTML 버튼으로 그린다.
// 길 이름과 핀 이름표는 서로 겹치면 뒤 순위를 숨기고, 가까이 붙은 핀은 하나로 묶어 숫자로 보여 준다.
// 좌표는 거리 걷기와 같은 미터 좌표(x=동쪽, z=남쪽)라서 핀 위치가 걷는 거리의 가게 문 위치와 같다.

import { MAPDATA } from "./mapdata.js";
import { h, icon } from "./ui.js";

const FONT = '"Pretendard Variable", Pretendard, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const DAY = { bg: "#f1ede6", block: "#e4ddd1", blockEdge: "#d8d0c3", road: "#ffffff", roadEdge: "#d9d2c6", major: "#fbeebc", majorEdge: "#e6cf86", foot: "#cfc7ba", text: "#6f695f", textMajor: "#4f4a42", halo: "rgba(255,255,255,0.92)", station: "#2f8f4e" };
const NIGHT = { bg: "#1d2134", block: "#2a2f49", blockEdge: "#343a58", road: "#3d4364", roadEdge: "#262b42", major: "#5a5670", majorEdge: "#2d3048", foot: "#3a405c", text: "#aab0cc", textMajor: "#d5d9ec", halo: "rgba(22,25,40,0.9)", station: "#5fc380" };
// 도로 종류별 실제 폭(미터)과 화면에서의 최소 굵기(px): 0 큰길, 1 중간 큰길, 2 2차로, 3 골목, 4 보행로
const WIDTH = [22, 16, 10, 6, 2], MINPX = [5, 4, 3, 1.6, 0.8];

const pairs = (flat) => { const out = []; for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]); return out; };
const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// popups: [{ id, name, color, x, z }] (x, z = 가게 문 위치)
export function buildRealMap(host, { popups, onSelect, onHover, onViewport, onDescend, nameOf, insets }) {
  const [BX0, BZ0, BX1, BZ1] = MAPDATA.box;
  const roads = MAPDATA.roads.map(([c, name, flat]) => {
    const pts = pairs(flat);
    let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { c, name, pts, len };
  });
  const blocks = MAPDATA.buildings.map((flat) => {
    const pts = pairs(flat);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    return { pts, x0, x1, z0, z1, color: null };
  });
  // 팝업이 들어 있는(또는 가장 가까운) 건물은 그 팝업 색으로 칠한다
  const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
  for (const p of popups) {
    let best = null, bd = 18;
    for (const b of blocks) {
      if (p.x < b.x0 - 18 || p.x > b.x1 + 18 || p.z < b.z0 - 18 || p.z > b.z1 + 18) continue;
      const d = inside(b.pts, p.x, p.z) ? 0 : Math.hypot((b.x0 + b.x1) / 2 - p.x, (b.z0 + b.z1) / 2 - p.z);
      if (d < bd) { bd = d; best = b; }
    }
    if (best && !best.color) { best.color = p.color; best.popupId = p.id; }
  }

  const canvas = h("canvas", { class: "rm-canvas", "aria-hidden": "true" });
  const pinLayer = h("div", { class: "rm-pins" });
  host.classList.add("rm");
  host.setAttribute("role", "group");
  host.setAttribute("aria-label", "성수동 팝업 지도");
  host.append(canvas, pinLayer);
  const g = canvas.getContext("2d");

  // 화면 상태: 가운데 좌표(미터)와 배율(px/미터)
  const view = { cx: 0, cz: 0, k: 1 };
  let W = 1, H = 1, dpr = 1, night = false, raf = 0;
  const pad = () => ({ top: 96, right: 24, bottom: 40, left: 24, ...(insets?.() || {}) });
  const fitTo = (x0, z0, x1, z1) => {
    const p = pad(), w = Math.max(60, W - p.left - p.right), hh = Math.max(60, H - p.top - p.bottom);
    const k = Math.min(w / Math.max(40, x1 - x0), hh / Math.max(40, z1 - z0));
    return { k, cx: (x0 + x1) / 2 - ((p.left - p.right) / 2) / k, cz: (z0 + z1) / 2 - ((p.top - p.bottom) / 2) / k };
  };
  const homeView = () => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of popups) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
    return fitTo(x0 - 60, z0 - 60, x1 + 60, z1 + 60);
  };
  const KMAX = 5;
  const kMin = () => Math.min(W / (BX1 - BX0), H / (BZ1 - BZ0)) * 0.95;
  const clamp = () => {
    view.k = Math.min(KMAX, Math.max(kMin(), view.k));
    // 시트나 단추에 덮인 만큼은 지도 바깥 여백까지 밀어 볼 수 있게 한다
    const p = pad(), mx = 40, mz = 40;
    view.cx = Math.min(BX1 - mx + p.right / view.k, Math.max(BX0 + mx - p.left / view.k, view.cx));
    view.cz = Math.min(BZ1 - mz + p.bottom / view.k, Math.max(BZ0 + mz - p.top / view.k, view.cz));
  };
  const sx = (x) => (x - view.cx) * view.k + W / 2, sy = (z) => (z - view.cz) * view.k + H / 2;
  const toWorld = (px, py) => [(px - W / 2) / view.k + view.cx, (py - H / 2) / view.k + view.cz];

  // ── 바탕 그리기 ──
  function path(pts) { g.beginPath(); for (let i = 0; i < pts.length; i++) { const x = sx(pts[i][0]), y = sy(pts[i][1]); if (i) g.lineTo(x, y); else g.moveTo(x, y); } }
  function draw() {
    raf = 0;
    const C = night ? NIGHT : DAY, k = view.k;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, W, H);
    const [wx0, wz0] = toWorld(0, 0), [wx1, wz1] = toWorld(W, H);
    // 건물
    g.lineWidth = 1; g.lineJoin = "round";
    for (const b of blocks) {
      if (b.x1 < wx0 || b.x0 > wx1 || b.z1 < wz0 || b.z0 > wz1) continue;
      path(b.pts); g.closePath();
      g.fillStyle = b.color ? mix(b.color, C.block, dimmed.has(b.popupId) ? 0.12 : night ? 0.5 : 0.38) : C.block; g.fill();
      if (k > 1.1) { g.strokeStyle = C.blockEdge; g.stroke(); }
    }
    // 도로: 테두리 먼저, 그 위에 면 (작은 길 → 큰길 순서로 덮는다)
    g.lineCap = "round";
    for (const pass of [0, 1]) for (const r of roads) {
      const w = Math.max(MINPX[r.c], WIDTH[r.c] * k);
      if (r.c === 4) { if (pass || k < 1.4) continue; g.setLineDash([4, 4]); g.strokeStyle = C.foot; g.lineWidth = w; path(r.pts); g.stroke(); g.setLineDash([]); continue; }
      g.strokeStyle = pass ? (r.c < 2 ? C.major : C.road) : (r.c < 2 ? C.majorEdge : C.roadEdge);
      g.lineWidth = pass ? w : w + 2;
      path(r.pts); g.stroke();
    }
    // 핀과 이름표 자리를 먼저 잡고, 길 이름은 그 자리와 화면 위 단추들을 피해서 놓는다
    const p = pad();
    const placed = [...layoutPins(), { x0: 0, x1: W, y0: 0, y1: p.top - 14 }, { x0: 0, x1: 290, y0: H - 62, y1: H }, { x0: W - 76, x1: W, y0: H - 110, y1: H }];
    if (p.bottom > 80) placed.push({ x0: 0, x1: W, y0: H - p.bottom + 10, y1: H });
    const pinBoxes = placed.slice(0, placed.length);
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    // 성수역
    if (MAPDATA.station) {
      const x = sx(MAPDATA.station[0]), y = sy(MAPDATA.station[1]);
      if (x > -40 && x < W + 40 && y > -20 && y < H + 20) {
        g.font = `700 12px ${FONT}`; const label = "성수역", tw = g.measureText(label).width, bw = tw + 34;
        // 이름까지 넣을 자리가 있으면(위 → 왼쪽 → 오른쪽) 이름표로, 없으면 2호선 동그라미만 그린다
        const spots = [[x, y - 20], [x - bw / 2 - 14, y], [x + bw / 2 + 14, y], [x, y + 22]];
        const spot = spots.find(([bx, by]) => !pinBoxes.some((b) => hit(b, { x0: bx - bw / 2 - 2, x1: bx + bw / 2 + 2, y0: by - 13, y1: by + 13 })));
        if (spot) {
          const [bx, by] = spot;
          placed.push({ x0: bx - bw / 2 - 4, x1: bx + bw / 2 + 4, y0: by - 15, y1: by + 15 });
          g.fillStyle = night ? "#232840" : "#ffffff"; g.strokeStyle = C.station; g.lineWidth = 1.5;
          g.beginPath(); g.roundRect(bx - bw / 2, by - 12, bw, 24, 12); g.fill(); g.stroke();
          g.fillStyle = C.station; g.beginPath(); g.arc(bx - bw / 2 + 13, by, 8, 0, Math.PI * 2); g.fill();
          g.fillStyle = "#fff"; g.font = `800 11px ${FONT}`; g.fillText("2", bx - bw / 2 + 13, by + 0.5);
          g.fillStyle = night ? "#e6e9f6" : "#23262c"; g.font = `700 12px ${FONT}`; g.fillText(label, bx + 9, by + 0.5);
        } else {
          placed.push({ x0: x - 12, x1: x + 12, y0: y - 12, y1: y + 12 });
          g.fillStyle = C.station; g.strokeStyle = "#fff"; g.lineWidth = 2; g.beginPath(); g.arc(x, y, 9, 0, Math.PI * 2); g.fill(); g.stroke();
          g.fillStyle = "#fff"; g.font = `800 11px ${FONT}`; g.fillText("2", x, y + 0.5);
        }
      }
    }
    // 길 이름: 큰길부터, 길 방향으로 눕혀서, 겹치면 건너뛴다
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
    const seen = new Map();
    for (const r of [...roads].sort((a, b) => a.c - b.c || b.len - a.len)) {
      if (!r.name || r.c === 4) continue;
      if (r.c === 3 && k < 0.85) continue;
      const size = r.c < 2 ? 13 : r.c === 2 ? 12.5 : 11.5;
      g.font = `${r.c < 3 ? 700 : 600} ${size}px ${FONT}`;
      const tw = g.measureText(r.name).width;
      // 이 길에서 화면에 가장 길게 보이는 곧은 구간의 가운데
      let best = null;
      for (let i = 1; i < r.pts.length; i++) {
        const ax = sx(r.pts[i - 1][0]), ay = sy(r.pts[i - 1][1]), bx = sx(r.pts[i][0]), by = sy(r.pts[i][1]);
        const mx = (ax + bx) / 2, my = (ay + by) / 2;
        if (mx < 30 || mx > W - 30 || my < 20 || my > H - 20) continue;
        const len = Math.hypot(bx - ax, by - ay);
        if (!best || len > best.len) best = { len, mx, my, ang: Math.atan2(by - ay, bx - ax) };
      }
      if (!best || best.len < tw * 0.55 || r.len * k < tw * 1.25) continue;
      let ang = best.ang; if (ang > Math.PI / 2) ang -= Math.PI; else if (ang < -Math.PI / 2) ang += Math.PI;
      const hw = (Math.abs(Math.cos(ang)) * tw + Math.abs(Math.sin(ang)) * size) / 2 + 6, hh = (Math.abs(Math.sin(ang)) * tw + Math.abs(Math.cos(ang)) * size) / 2 + 5;
      const box = { x0: best.mx - hw, x1: best.mx + hw, y0: best.my - hh, y1: best.my + hh };
      const prev = seen.get(r.name);
      if (prev && Math.hypot(prev.x - best.mx, prev.y - best.my) < 420) continue; // 같은 이름은 멀리 떨어졌을 때만 한 번 더
      if (placed.some((b) => hit(b, box))) continue;
      placed.push(box); seen.set(r.name, { x: best.mx, y: best.my });
      g.save(); g.translate(best.mx, best.my); g.rotate(ang);
      g.strokeStyle = C.halo; g.lineWidth = 3.5; g.strokeText(r.name, 0, 0);
      g.fillStyle = r.c < 3 ? C.textMajor : C.text; g.fillText(r.name, 0, 0);
      g.restore();
    }
  }
  const mixCache = new Map();
  function mix(a, b, t) {
    const key = a + b + t; if (mixCache.has(key)) return mixCache.get(key);
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    const ch = (s) => Math.round(((pa >> s) & 255) * t + ((pb >> s) & 255) * (1 - t));
    const out = `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`; mixCache.set(key, out); return out;
  }
  const dirty = () => { raf ||= requestAnimationFrame(draw); };

  // ── 핀 ──
  let visible = new Set(popups.map((p) => p.id)), selected = null, hover = null, moved = false;
  const dimmed = new Set();
  const pins = new Map();
  for (const p of popups) {
    const label = h("span", { class: "rm-label" }, p.name);
    const el = h("button", { type: "button", class: "rm-pin", "data-id": p.id, "aria-label": p.name, style: { "--c": p.color } },
      h("span", { class: "rm-dot", "aria-hidden": "true" }), label);
    el.addEventListener("click", () => { if (!moved) onSelect?.(p.id); });
    el.addEventListener("mouseenter", () => onHover?.(p.id));
    el.addEventListener("mouseleave", () => onHover?.(null));
    el.addEventListener("focus", () => onHover?.(p.id));
    el.addEventListener("blur", () => onHover?.(null));
    pinLayer.append(el);
    pins.set(p.id, { p, el, label, lw: 0 });
  }
  const clusterEls = [];
  const clusterEl = (i) => {
    if (!clusterEls[i]) {
      const el = h("button", { type: "button", class: "rm-cluster" });
      el.addEventListener("click", () => { if (moved || !el._box) return; const b = el._box; const to = fitTo(b.x0 - 25, b.z0 - 25, b.x1 + 25, b.z1 + 25); to.k = Math.min(to.k, 3.6); const pp = pad(); to.cx = (b.x0 + b.x1) / 2 - ((pp.left - pp.right) / 2) / to.k; to.cz = (b.z0 + b.z1) / 2 - ((pp.top - pp.bottom) / 2) / to.k; animateTo(to); });
      pinLayer.append(el); clusterEls[i] = el;
    }
    return clusterEls[i];
  };
  function layoutPins() {
    const order = [...pins.values()].filter((q) => visible.has(q.p.id))
      .sort((a, b) => (b.p.id === selected) - (a.p.id === selected) || (b.p.id === hover) - (a.p.id === hover));
    // 가까이 붙은 핀 묶기 (선택한 핀은 묶지 않는다)
    const groups = [];
    for (const q of order) {
      const x = sx(q.p.x), y = sy(q.p.z);
      const near = q.p.id === selected ? null : groups.find((gr) => !gr.solo && Math.hypot(gr.x - x, gr.y - y) < 30);
      if (near) { near.items.push(q); near.x = (near.x * (near.items.length - 1) + x) / near.items.length; near.y = (near.y * (near.items.length - 1) + y) / near.items.length; }
      else groups.push({ x, y, items: [q], solo: q.p.id === selected });
    }
    const taken = [];
    let ci = 0;
    for (const q of pins.values()) q.el.hidden = true;
    for (const gr of groups) {
      if (gr.x < -60 || gr.x > W + 60 || gr.y < -60 || gr.y > H + 60) continue;
      if (gr.items.length > 1 && view.k < 3.4) {
        const el = clusterEl(ci++);
        el.hidden = false; el.textContent = String(gr.items.length);
        el.setAttribute("aria-label", `팝업 ${gr.items.length}곳: ${gr.items.map((q) => q.p.name).join(", ")}. 누르면 확대`);
        el.style.transform = `translate(${gr.x.toFixed(1)}px, ${gr.y.toFixed(1)}px)`;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const q of gr.items) { x0 = Math.min(x0, q.p.x); x1 = Math.max(x1, q.p.x); z0 = Math.min(z0, q.p.z); z1 = Math.max(z1, q.p.z); }
        el._box = { x0, x1, z0, z1 };
        taken.push({ x0: gr.x - 18, x1: gr.x + 18, y0: gr.y - 18, y1: gr.y + 18 });
        continue;
      }
      for (const q of gr.items) {
        const x = sx(q.p.x), y = sy(q.p.z);
        q.el.hidden = false;
        q.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        q.el.style.zIndex = q.p.id === selected ? 3 : q.p.id === hover ? 2 : 1;
        taken.push({ x0: x - 14, x1: x + 14, y0: y - 36, y1: y + 2 });
        q.x = x; q.y = y;
      }
    }
    for (let i = ci; i < clusterEls.length; i++) clusterEls[i].hidden = true;
    // 이름표: 오른쪽 → 왼쪽 → 위 순서로 빈자리를 찾고, 없으면 숨긴다 (선택·가리킨 핀은 항상 보인다)
    for (const q of order) {
      if (q.el.hidden) continue;
      q.lw ||= q.label.offsetWidth || q.p.name.length * 12 + 20;
      const lw = q.lw, lh = 26, force = q.p.id === selected || q.p.id === hover;
      const tries = [
        { side: "r", box: { x0: q.x + 16, x1: q.x + 16 + lw, y0: q.y - 31, y1: q.y - 31 + lh } },
        { side: "l", box: { x0: q.x - 16 - lw, x1: q.x - 16, y0: q.y - 31, y1: q.y - 31 + lh } },
        { side: "t", box: { x0: q.x - lw / 2, x1: q.x + lw / 2, y0: q.y - 66, y1: q.y - 66 + lh } },
        { side: "b", box: { x0: q.x - lw / 2, x1: q.x + lw / 2, y0: q.y + 6, y1: q.y + 6 + lh } },
      ];
      let pick = tries.find((t) => t.box.x0 > 4 && t.box.x1 < W - 4 && t.box.y0 > 4 && !taken.some((b) => hit(b, t.box)));
      if (!pick && force) pick = tries.find((t) => t.box.x0 > 4 && t.box.x1 < W - 4) || tries[0];
      q.el.dataset.label = pick ? pick.side : "none";
      if (pick) taken.push(pick.box);
    }
    return taken;
  }

  // ── 이동·확대 ──
  let animStop = null;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "reduce";
  let vpTimer = 0;
  const changed = () => { clamp(); dirty(); clearTimeout(vpTimer); vpTimer = setTimeout(() => onViewport?.(), 140); };
  function animateTo(to) {
    animStop?.();
    const target = { cx: to.cx, cz: to.cz, k: Math.min(KMAX, Math.max(kMin(), to.k)) };
    if (reduced()) { Object.assign(view, target); changed(); return; }
    const from = { ...view }, start = performance.now();
    let stop = false; animStop = () => { stop = true; };
    const step = () => {
      if (stop) return;
      const t = Math.min(1, (performance.now() - start) / 460), e = 1 - Math.pow(1 - t, 3);
      view.cx = from.cx + (target.cx - from.cx) * e; view.cz = from.cz + (target.cz - from.cz) * e;
      view.k = Math.exp(Math.log(from.k) + (Math.log(target.k) - Math.log(from.k)) * e);
      changed();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  const zoomAt = (f, px = W / 2, py = H / 2) => {
    const [wx, wz] = toWorld(px, py), nk = Math.min(KMAX, Math.max(kMin(), view.k * f));
    view.cx = wx - (px - W / 2) / nk; view.cz = wz - (py - H / 2) / nk; view.k = nk;
    changed();
  };
  const ptrs = new Map();
  let drag = null, pinch = null;
  host.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".sky-desc")) return;
    animStop?.(); stuckAt = 0; setDesc(0); showDesc(false);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (ptrs.size === 1) drag = { x: e.clientX, y: e.clientY, cx: view.cx, cz: view.cz };
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: view.k }; }
  });
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onEnd);
  window.addEventListener("pointercancel", onEnd);
  function onMove(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()], r = host.getBoundingClientRect();
      const f = (pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, pinch.d)) / view.k;
      zoomAt(f, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); moved = true;
    } else if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 5) { moved = true; host.classList.add("is-panning"); }
      if (moved) { view.cx = drag.cx - dx / view.k; view.cz = drag.cz - dy / view.k; changed(); }
    }
  }
  function onEnd(e) {
    if (!ptrs.delete(e.pointerId)) return;
    if (ptrs.size < 2) pinch = null;
    if (!ptrs.size) { drag = null; host.classList.remove("is-panning"); setTimeout(() => { moved = false; }, 0); }
  }
  // 끝까지 확대한 뒤에도 계속 스크롤하면, 화면 가운데에서 가장 가까운 팝업 앞 거리로 내려간다
  let desc = 0, descTimer = 0, stuckAt = 0;
  const descText = h("span", {});
  const descChip = h("button", { type: "button", class: "sky-desc", hidden: true }, icon("door-in", 15), descText, h("i", { class: "sky-desc-bar", "aria-hidden": "true" }));
  host.append(descChip);
  const nearest = () => { let best = null, bd = Infinity; for (const q of pins.values()) { if (!visible.has(q.p.id)) continue; const d = Math.hypot(q.p.x - view.cx, q.p.z - view.cz); if (d < bd) { bd = d; best = q.p.id; } } return best; };
  function setDesc(v) { desc = Math.max(0, Math.min(1, v)); descChip.style.setProperty("--sky-desc", desc.toFixed(3)); }
  function showDesc(on) {
    if (descChip.hidden === !on) return;
    descChip.hidden = !on;
    if (on) { const name = nameOf?.(nearest()); descText.textContent = name ? `계속 스크롤하면 ${name} 앞 거리로 내려가요` : "계속 스크롤하면 거리로 내려가요"; }
  }
  const descend = () => { const id = nearest(); clearTimeout(descTimer); setDesc(0); showDesc(false); stuckAt = 0; if (id) onDescend?.(id); };
  descChip.addEventListener("click", descend);
  host.addEventListener("wheel", (e) => {
    e.preventDefault();
    const before = view.k, now = performance.now(), r = host.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    if (!onDescend) return;
    if (e.deltaY < 0 && Math.abs(view.k - before) < 1e-6) {
      stuckAt ||= now; showDesc(true);
      if (desc > 0 || now - stuckAt > 420) {
        setDesc(desc - e.deltaY * 0.0016);
        clearTimeout(descTimer); descTimer = setTimeout(() => setDesc(0), 900);
        if (desc >= 1) descend();
      }
    } else { stuckAt = 0; clearTimeout(descTimer); setDesc(0); showDesc(false); }
  }, { passive: false });

  // ── 크기·낮밤 ──
  let ready = false;
  function resize() {
    const w = host.clientWidth, hh = host.clientHeight;
    if (!w || !hh) return;
    const first = !ready || W <= 1;
    W = w; H = hh; dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    if (first) { Object.assign(view, homeView()); ready = true; }
    changed();
  }
  const ro = new ResizeObserver(resize); ro.observe(host);
  const shell = host.closest(".bx-map");
  const readTime = () => { const n = shell?.dataset.time === "night"; if (n !== night) { night = n; host.classList.toggle("is-night", n); dirty(); } };
  const mo = shell ? new MutationObserver(readTime) : null;
  mo?.observe(shell, { attributes: true, attributeFilter: ["data-time"] });
  readTime();
  document.fonts?.ready?.then(() => { for (const q of pins.values()) q.lw = 0; dirty(); });

  return {
    resize,
    reset: () => animateTo(homeView()),
    zoom: (kOld) => zoomAt(1 / kOld), // 예전 지도와 같은 뜻: 1보다 작으면 확대
    focus(id) {
      const q = pins.get(id); if (!q) return;
      const p = pad(), x = sx(q.p.x), y = sy(q.p.z);
      const inView = x > p.left + 60 && x < W - p.right - 160 && y > p.top + 30 && y < H - p.bottom - 30;
      const k = Math.min(Math.max(view.k, 2.4), 3.6);
      if (!inView || view.k < 1.6 || view.k > 3.7) animateTo({ k, cx: q.p.x - ((p.left - p.right) / 2) / k, cz: q.p.z - ((p.top - p.bottom) / 2) / k });
      else dirty();
    },
    inViewport(id) { const q = pins.get(id); if (!q) return false; const x = sx(q.p.x), y = sy(q.p.z); return x >= 0 && x <= W && y >= 0 && y <= H; },
    setVisible(ids) {
      visible = ids;
      dimmed.clear(); for (const q of pins.values()) if (!ids.has(q.p.id)) dimmed.add(q.p.id);
      dirty();
    },
    setSelected(id) { selected = id; for (const q of pins.values()) { q.el.classList.toggle("is-selected", q.p.id === id); q.el.setAttribute("aria-pressed", String(q.p.id === id)); } dirty(); },
    setHover(id) { hover = id; for (const q of pins.values()) q.el.classList.toggle("is-hover", q.p.id === id); dirty(); },
    dispose() { ro.disconnect(); mo?.disconnect(); animStop?.(); clearTimeout(vpTimer); cancelAnimationFrame(raf); window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onEnd); window.removeEventListener("pointercancel", onEnd); },
    get visible() { return visible; },
    get state() { return { ...view, W, H }; },
  };
}
