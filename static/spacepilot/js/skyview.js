// 하늘에서 보기(실사) — 높은 곳에서 본 성수 전경을 동서남북으로 휘둘러 보고, 상점 핀을 눌러 그 상점으로 내려간다.
// 전경은 방향마다 한 장의 실사 사진이다. 끌어서 옮기고, 휠·버튼으로 확대하고, ←/→(또는 나침반)로 방향을 돌린다.
import { h, icon, reducedMotion } from "./ui.js";

const MAX_ZOOM = 3.2;
const RATIO = 16 / 9;

// views: [{ key, label, src, pins: { id: [x, y] } }] (북→동→남→서 순서), popups: [{ id, name, sub, color }]
// orbits: { ne, es, sw, wn } — 이웃한 두 방향 사이를 실제로 돌아가는 영상(시계 방향). 있으면 끌거나 방향을 바꿀 때 사진이 넘어가는 대신 도시가 돈다.
// onDescend(id): 끝까지 확대한 뒤에도 계속 스크롤하면 화면 가운데에서 가장 가까운 상점 앞 거리로 내려간다.
export function createSkyView(host, { views, popups, onPick, onDive, onTour, onDescend, onDescendStart, onDescProgress, orbits = {}, canDive = () => true } = {}) {
  const layers = views.map((v, i) => {
    const img = h("img", { class: "sky-img", src: v.src, alt: "", draggable: "false", decoding: "async" });
    const pins = h("div", { class: "sky-pins" });
    // 시간대 색 보정은 사진 위·핀 아래에 얹는다 (핀은 밤에도 또렷하게)
    // 시간대 사진(오전·노을·밤)이 있으면 낮 사진 위에 겹쳐 서서히 바꾼다. 없거나 아직 못 받았으면 색 보정으로 대신한다.
    const todImg = h("img", { class: "sky-img sky-tod-img", alt: "", draggable: "false", decoding: "async" });
    const el = h("div", { class: `sky-layer${i ? "" : " is-on"}`, "aria-hidden": i ? "true" : "false" }, img, todImg, h("div", { class: "sky-grade", "aria-hidden": "true" }), pins);
    return { ...v, el, todImg, todAt: "", pinsEl: pins, pinEls: new Map() };
  });
  const byId = new Map(popups.map((p) => [p.id, p]));
  for (const L of layers) for (const p of popups) {
    const at = L.pins[p.id]; if (!at) continue;
    const b = h("button", { type: "button", class: "sky-pin", style: { left: `${at[0] * 100}%`, top: `${at[1] * 100}%`, "--pin": p.color || "var(--accent)" }, "aria-label": `${p.name} · ${p.sub || ""}` },
      h("span", { class: "sky-pin-dot" }), h("span", { class: "sky-pin-name" }, p.name));
    b.addEventListener("click", (e) => { e.stopPropagation(); pick(p.id); });
    L.pinsEl.append(b); L.pinEls.set(p.id, b);
  }
  const pan = h("div", { class: "sky-pan" }, ...layers.map((L) => L.el));
  // 회전 영상: 처음 한 번 통째로 받아(blob) 어느 시점으로든 바로 넘길 수 있게 한다
  const clips = new Map();
  function loadClip(key) {
    const src = orbits[key];
    if (!src || clips.has(key)) return;
    const el = h("video", { class: "sky-orbit", muted: true, playsinline: "", preload: "auto", "aria-hidden": "true" });
    el.muted = true;
    const c = { el, ready: false, want: 0, url: null };
    clips.set(key, c);
    el.addEventListener("loadeddata", () => { c.ready = el.duration > 0; });
    el.addEventListener("seeked", () => { if (Math.abs(c.want - el.currentTime) > 0.03) el.currentTime = c.want; });
    fetch(src).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then((b) => { c.url = URL.createObjectURL(b); el.src = c.url; }).catch(() => { clips.delete(key); });
    pan.append(el);
  }
  const seekClip = (c, t) => { c.want = Math.max(0, Math.min(c.el.duration - 0.05, t)); if (!c.el.seeking) c.el.currentTime = c.want; };
  const dirText = h("b", {});
  const left = h("button", { type: "button", class: "icon-btn", "aria-label": "왼쪽으로 돌려 보기" }, icon("chevron-left", 16));
  const right = h("button", { type: "button", class: "icon-btn", "aria-label": "오른쪽으로 돌려 보기" }, icon("chevron-right", 16));
  const dots = views.map((v, i) => { const b = h("button", { type: "button", class: "sky-dir", "aria-label": `${v.label}쪽 보기` }, v.label); b.addEventListener("click", () => { stopSweep(); turnTo(i); }); return b; });
  const compass = h("div", { class: "sky-compass" }, left, h("div", { class: "sky-compass-mid" }, h("span", {}, "바라보는 방향"), dirText, h("div", { class: "sky-dirs" }, ...dots)), right);
  const zoomIn = h("button", { type: "button", class: "icon-btn is-bordered", "aria-label": "확대" }, icon("plus", 16));
  const zoomOut = h("button", { type: "button", class: "icon-btn is-bordered", "aria-label": "축소" }, icon("minus", 16));
  const cardName = h("b", {}), cardSub = h("span", {});
  const cardGo = h("button", { type: "button", class: "btn btn-primary btn-sm" }, icon("door-in", 15), "이 상점으로 내려가기");
  const cardClose = h("button", { type: "button", class: "icon-btn", "aria-label": "닫기" }, icon("x", 14));
  const card = h("div", { class: "sky-card", hidden: true }, h("div", { class: "sky-card-text" }, cardName, cardSub), cardGo, cardClose);
  const hint = h("div", { class: "sky-hint", "aria-hidden": "true" }, h("span", {}, h("kbd", {}, "←"), h("kbd", {}, "→"), "동서남북 돌려 보기"), h("span", {}, "끌어서 360° 돌려 보기 · 휠로 확대"), onDescend ? h("span", {}, "끝까지 확대하고 더 스크롤하면 거리로") : null);
  // 스크롤 투어: 모든 상점을 차례로 내려갔다 나오는 영상 (있을 때만)
  const tourBtn = h("button", { type: "button", class: "sky-tour", hidden: !onTour }, icon("door-in", 15), "스크롤 투어로 전부 둘러보기");
  tourBtn.addEventListener("click", () => onTour?.());
  // 한 바퀴: 동서남북을 차례로 천천히 훑어 성수 전체를 한 번에 보여 준다
  const sweepBtn = h("button", { type: "button", class: "sky-sweep", "aria-pressed": "false" }, icon("cube", 15), h("span", {}, "한 바퀴 둘러보기"));
  // 거리로 내려가기: 끝까지 확대하면 나타나고, 계속 스크롤하는 만큼 채워진다
  const descText = h("span", {}, "계속 스크롤하면 거리로 내려가요");
  const descBtn = h("button", { type: "button", class: "sky-desc", hidden: true }, icon("door-in", 15), descText, h("i", { class: "sky-desc-bar", "aria-hidden": "true" }));
  const veil = h("div", { class: "sky-veil", "aria-hidden": "true" });
  const root = h("div", { class: "sky", tabindex: "0", role: "application", "aria-label": "하늘에서 본 성수. 좌우 방향키로 동서남북을 돌려 보고, 상점 핀을 눌러 내려가요." },
    pan, h("div", { class: "sky-tilt is-top" }), h("div", { class: "sky-tilt is-bottom" }), veil, compass, h("div", { class: "sky-zoom" }, zoomIn, zoomOut), card, descBtn, hint, sweepBtn, tourBtn, h("span", { class: "wk-note sky-note" }, "데모용 AI 생성 이미지"));
  host.append(root);

  let desc = 0, descTimer = 0, descRaf = 0, maxAt = 0, lastWheel = 0;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches;
  let cur = 0, zoom = 1, tx = 0, ty = 0, boxW = 1, boxH = 1, baseW = 1, baseH = 1, selected = null, visible = null, diving = false, running = false;
  const NAMES = { n: "북쪽", e: "동쪽", s: "남쪽", w: "서쪽" };
  function apply(animate = false) {
    // 사진이 화면을 다 덮게 놓고(cover), 그 위에서 확대·이동한다
    const maxX = Math.max(0, (baseW * zoom - boxW) / 2), maxY = Math.max(0, (baseH * zoom - boxH) / 2);
    tx = Math.max(-maxX, Math.min(maxX, tx)); ty = Math.max(-maxY, Math.min(maxY, ty));
    pan.style.transition = animate && !reducedMotion() ? "transform 420ms cubic-bezier(.2,.7,.2,1)" : "none";
    pan.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${(zoom * (1 + desc * desc * 0.9)).toFixed(4)})`;
    root.style.setProperty("--sky-inv", String(1 / zoom));
    root.style.setProperty("--sky-desc", desc.toFixed(3));
    if (!diving) onDescProgress?.(desc);
    const deep = !!onDescend && zoom >= MAX_ZOOM - 0.02 && !orb;
    if (descBtn.hidden === deep) { descBtn.hidden = !deep; if (deep) { const p = byId.get(nearest()), how = coarse ? "여기를 누르면" : "계속 스크롤하면"; descText.textContent = p ? `${how} ${p.name} 앞 거리로 내려가요` : `${how} 거리로 내려가요`; } }
    root.classList.toggle("is-zoomed", zoom > 1.05);
    zoomOut.disabled = zoom <= 1.001; zoomIn.disabled = zoom >= MAX_ZOOM - 0.001;
  }
  function layout() {
    boxW = Math.max(1, root.clientWidth); boxH = Math.max(1, root.clientHeight);
    if (boxW / boxH > RATIO) { baseW = boxW; baseH = boxW / RATIO; } else { baseH = boxH; baseW = boxH * RATIO; }
    pan.style.width = `${baseW}px`; pan.style.height = `${baseH}px`;
    pan.style.left = `${(boxW - baseW) / 2}px`; pan.style.top = `${(boxH - baseH) / 2}px`;
    apply();
  }
  function zoomAt(k, cx = boxW / 2, cy = boxH / 2, animate = true) {
    const z = Math.max(1, Math.min(MAX_ZOOM, zoom * k)), r = z / zoom;
    // 가리킨 곳이 제자리에 있게 한다
    const ox = cx - boxW / 2, oy = cy - boxH / 2;
    tx = ox - (ox - tx) * r; ty = oy - (oy - ty) * r; zoom = z;
    apply(animate);
  }
  function renderDir() {
    dirText.textContent = NAMES[layers[cur].key] || layers[cur].label;
    dots.forEach((b, i) => b.setAttribute("aria-pressed", String(i === cur)));
  }
  // ── 회전(orbit): 지금 방향에서 이웃 방향으로 p(0~1)만큼 돌아간 장면을 영상에서 꺼내 보여 준다 ──
  let orb = null, orbRaf = 0, orbGoal = null;
  const ORBIT_MS = 1700;
  function clipFor(dir) {
    const n = layers.length, a = dir > 0 ? cur : (cur - 1 + n) % n;
    return clips.get(layers[a].key + layers[(a + 1) % n].key);
  }
  function orbitBegin(dir) {
    const c = clipFor(dir);
    if (orb || diving || !c?.ready || reducedMotion()) return false;
    const n = layers.length;
    orb = { dir, c, p: 0, to: (cur + dir + n) % n };
    selected = null; placeCard();
    root.classList.add("is-orbiting");
    // 첫 장면이 준비된 뒤에 사진 위로 올린다(이전 장면이 번쩍 보이지 않게)
    const show = () => { if (orb?.c === c) c.el.classList.add("is-on"); };
    c.el.addEventListener("seeked", show, { once: true });
    seekClip(c, dir > 0 ? 0 : c.el.duration);
    setTimeout(show, 160);
    return true;
  }
  function orbitSeek(p) {
    if (!orb) return;
    orb.p = Math.max(0, Math.min(1, p));
    seekClip(orb.c, (orb.dir > 0 ? orb.p : 1 - orb.p) * orb.c.el.duration);
  }
  function orbitEnd(done) {
    const o = orb; if (!o) return;
    cancelAnimationFrame(orbRaf); orbRaf = 0; orb = null;
    if (done) {
      for (const L of layers) { L.el.classList.remove("is-on", "is-out", "is-in"); L.el.setAttribute("aria-hidden", "true"); }
      cur = o.to; layers[cur].el.classList.add("is-on"); layers[cur].el.setAttribute("aria-hidden", "false");
      renderDir(); placeCard();
    }
    o.c.el.classList.remove("is-on"); // 사진으로 부드럽게 넘어간다(영상 끝 장면과 사진은 거의 같다)
    root.classList.remove("is-orbiting");
    if (done && orbGoal != null && orbGoal !== cur) { const g = orbGoal; setTimeout(() => turnTo(g, o.dir), 60); } else orbGoal = null;
  }
  // 지금 위치에서 끝(또는 처음)까지 저절로 돌린다
  function orbitRun(done, ms) {
    if (!orb) return;
    const from = orb.p, to = done ? 1 : 0, t0 = performance.now(), dur = Math.max(120, ms * Math.abs(to - from));
    const step = (now) => {
      if (!orb) return;
      const k = Math.min(1, (now - t0) / dur), e = from === 0 || from === 1 ? (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)) : 1 - (1 - k) * (1 - k);
      orbitSeek(from + (to - from) * e);
      if (k < 1) { orbRaf = requestAnimationFrame(step); return; }
      // 마지막 장면이 화면에 나온 다음 사진으로 바꾼다
      setTimeout(() => orbitEnd(done), 90);
    };
    orbRaf = requestAnimationFrame(step);
  }

  let turnTimer = 0;
  // 방향을 바꾼다. 걸리는 시간(ms)을 돌려준다.
  function turnTo(i, dir) {
    const n = layers.length; i = ((i % n) + n) % n;
    if (i === cur || diving || orb) return 0;
    dir ??= ((i - cur + n) % n) <= n / 2 ? 1 : -1; // 가까운 쪽으로 돈다
    if (clipFor(dir)?.ready && !reducedMotion()) {
      const steps = dir > 0 ? (i - cur + n) % n : (cur - i + n) % n;
      const zoomed = zoom > 1.05 || Math.abs(ty) > 1;
      if (zoomed) { zoom = 1; ty = 0; apply(true); }
      orbGoal = i;
      setTimeout(() => { if (orbitBegin(dir)) orbitRun(true, ORBIT_MS); else orbGoal = null; }, zoomed ? 440 : 0);
      return (zoomed ? 440 : 0) + steps * (ORBIT_MS + 200);
    }
    const from = layers[cur], to = layers[i];
    cur = i; zoom = 1; ty = 0; tx = dir * Math.max(0, (baseW - boxW) / 2); apply();
    root.style.setProperty("--sky-turn", String(dir));
    clearTimeout(turnTimer);
    for (const L of layers) L.el.classList.remove("is-on", "is-out", "is-in");
    from.el.classList.add("is-out"); to.el.classList.add("is-on", "is-in");
    from.el.setAttribute("aria-hidden", "true"); to.el.setAttribute("aria-hidden", "false");
    turnTimer = setTimeout(() => { from.el.classList.remove("is-out"); to.el.classList.remove("is-in"); }, 620);
    renderDir(); placeCard();
    return 640;
  }
  function placeCard() {
    const p = selected && byId.get(selected), at = p && layers[cur].pins[p.id];
    card.hidden = !p || !at || (visible && !visible.has(p.id));
    for (const L of layers) for (const [id, b] of L.pinEls) b.classList.toggle("is-selected", id === selected);
    if (card.hidden) return;
    cardName.textContent = p.name; cardSub.textContent = p.sub || "";
    cardGo.hidden = !canDive(p.id);
  }
  function pick(id, { quiet = false } = {}) {
    stopSweep();
    selected = id; placeCard();
    if (quiet) reveal(id);
    else onPick?.(id);
  }
  // 고른 상점의 핀이 화면 밖이면 보이는 곳으로 옮긴다
  function reveal(id) {
    const at = layers[cur].pins[id]; if (!at) return;
    const px = (at[0] - 0.5) * baseW * zoom + tx, py = (at[1] - 0.5) * baseH * zoom + ty;
    if (Math.abs(px) < boxW / 2 - 70 && py > -boxH / 2 + 110 && py < boxH / 2 - 150) return;
    tx = -(at[0] - 0.5) * baseW * zoom; ty = -(at[1] - 0.5) * baseH * zoom + 20;
    apply(true);
  }
  function dive(id) {
    const at = layers[cur].pins[id]; if (!at || diving) return;
    diving = true; card.hidden = true;
    // 핀 쪽으로 쑥 내려가듯 확대한 다음 넘긴다
    const z = 5.5, px = (at[0] - 0.5) * baseW, py = (at[1] - 0.5) * baseH;
    pan.style.transition = reducedMotion() ? "none" : "transform 720ms cubic-bezier(.5,0,.8,.4)";
    pan.style.transform = `translate(${(-px * z).toFixed(1)}px, ${(-py * z).toFixed(1)}px) scale(${z})`;
    root.classList.add("is-diving");
    setTimeout(() => { onDive?.(id); }, reducedMotion() ? 0 : 640);
  }
  // 화면 가운데에서 가장 가까운(보이는) 상점
  function nearest() {
    let best = null, bd = Infinity;
    for (const [id, at] of Object.entries(layers[cur].pins)) {
      if (visible && !visible.has(id)) continue;
      const d = Math.hypot((at[0] - 0.5) * baseW * zoom + tx, (at[1] - 0.5) * baseH * zoom + ty) * (id === selected ? 0.5 : 1);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }
  function descend() {
    const id = nearest(); if (!id || diving) return;
    diving = true; card.hidden = true; clearTimeout(descTimer); cancelAnimationFrame(descRaf);
    root.classList.add("is-diving", "is-descending");
    onDescendStart?.(id);
    const at = layers[cur].pins[id], z = 7, px = (at[0] - 0.5) * baseW, py = (at[1] - 0.5) * baseH;
    pan.style.transition = reducedMotion() ? "none" : "transform 760ms cubic-bezier(.5,0,.85,.45)";
    pan.style.transform = `translate(${(-px * z).toFixed(1)}px, ${(-py * z).toFixed(1)}px) scale(${z})`;
    setTimeout(() => onDescend?.(id), reducedMotion() ? 0 : 700);
  }
  // 스크롤을 멈추면 채워지던 만큼 천천히 되돌아간다
  function relaxDesc() {
    cancelAnimationFrame(descRaf);
    const step = () => { if (diving) return; desc = Math.max(0, desc - 0.04); apply(); if (desc > 0) descRaf = requestAnimationFrame(step); };
    descRaf = requestAnimationFrame(step);
  }
  function pushDesc(d) {
    cancelAnimationFrame(descRaf); clearTimeout(descTimer);
    desc = Math.max(0, Math.min(1, desc + d)); apply();
    if (desc >= 1) { descend(); return; }
    descTimer = setTimeout(relaxDesc, 700);
  }
  descBtn.addEventListener("click", () => descend());
  cardGo.addEventListener("click", () => selected && dive(selected));
  cardClose.addEventListener("click", () => { selected = null; placeCard(); });
  left.addEventListener("click", () => { stopSweep(); turnTo(cur - 1, -1); });
  right.addEventListener("click", () => { stopSweep(); turnTo(cur + 1, 1); });
  zoomIn.addEventListener("click", () => zoomAt(1.5));
  zoomOut.addEventListener("click", () => zoomAt(1 / 1.5));

  // 한 바퀴 둘러보기: 한 방향을 끝에서 끝까지 훑고 다음 방향으로 돈다. 손을 대면 멈춘다.
  let sweepRaf = 0, sweepTimer = 0, sweepLeft = 0;
  function stopSweep() {
    if (!sweepLeft && !sweepRaf && !sweepTimer) return;
    cancelAnimationFrame(sweepRaf); clearTimeout(sweepTimer); sweepRaf = sweepTimer = 0; sweepLeft = 0;
    sweepBtn.setAttribute("aria-pressed", "false"); sweepBtn.lastChild.textContent = "한 바퀴 둘러보기"; root.classList.remove("is-sweeping");
  }
  function sweepLeg() {
    const edge = Math.max(0, (baseW * zoom - boxW) / 2), from = tx, t0 = performance.now(), dur = edge > 4 ? 3200 : 2000;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      tx = from + (-edge - from) * e; ty = 0; apply();
      if (k < 1) { sweepRaf = requestAnimationFrame(step); return; }
      sweepRaf = 0;
      if (--sweepLeft <= 0) { stopSweep(); return; }
      const wait = turnTo(cur + 1, 1) || 640;
      sweepTimer = setTimeout(() => { sweepTimer = 0; sweepLeg(); }, wait + 80); // 방향이 넘어가는 동안 잠깐 쉰다
    };
    sweepRaf = requestAnimationFrame(step);
  }
  function startSweep() {
    if (diving) return;
    if (sweepLeft) { stopSweep(); return; }
    selected = null; placeCard(); zoom = 1;
    if (reducedMotion()) { turnTo(cur + 1, 1); return; } // 움직임을 줄인 환경에서는 한 방향씩만 넘긴다
    sweepLeft = layers.length + 1; // 지금 방향부터 한 바퀴 돌아 제자리까지
    sweepBtn.setAttribute("aria-pressed", "true"); sweepBtn.lastChild.textContent = "멈추기"; root.classList.add("is-sweeping");
    sweepLeg();
  }
  sweepBtn.addEventListener("click", startSweep);
  let drag = null, pinch = null;
  const pts = new Map();
  root.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button") || diving || orb) return;
    stopSweep();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) { // 두 손가락: 벌리고 오므려 확대·축소
      const [a, b] = [...pts.values()];
      pinch = { d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }; drag = null; root.classList.remove("is-dragging");
      return;
    }
    if (pts.size > 2) return;
    drag = { x: e.clientX, y: e.clientY, tx, ty, far: 0, over: 0 };
    try { root.setPointerCapture?.(e.pointerId); } catch {} root.classList.add("is-dragging"); root.focus({ preventScroll: true });
  });
  root.addEventListener("pointermove", (e) => {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()], d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), k = d / pinch.d, r = root.getBoundingClientRect();
      pinch.d = d;
      // 끝까지 확대한 뒤에도 계속 벌리면 거리로 내려간다
      if (onDescend && k > 1 && zoom >= MAX_ZOOM - 0.02) { if (performance.now() - maxAt > 420) pushDesc((k - 1) * 1.6); }
      else { zoomAt(k, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, false); if (zoom >= MAX_ZOOM - 0.02 && k > 1) maxAt = performance.now(); }
      return;
    }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.far = Math.max(drag.far, Math.hypot(dx, dy));
    const want = drag.tx + dx;
    tx = want; ty = drag.ty + dy; apply();
    // 사진 끝에서 더 끌면 살짝 딸려 오다가, 놓으면 그쪽 방향으로 돈다
    drag.over = want - tx;
    // 회전 영상이 있으면 끝에서 더 끄는 만큼 도시가 실제로 돌아간다
    if (!orb && zoom <= 1.05 && Math.abs(drag.over) > 14) orbitBegin(drag.over < 0 ? 1 : -1);
    if (orb) {
      const along = orb.dir > 0 ? -drag.over : drag.over;
      orbitSeek((along - 14) / Math.max(240, boxW * 0.5));
      return;
    }
    if (Math.abs(drag.over) > 1) pan.style.transform = `translate(${(tx + drag.over * 0.22).toFixed(1)}px, ${ty.toFixed(1)}px) scale(${zoom.toFixed(4)})`;
  });
  const endDrag = (e) => {
    pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
    const d = drag; drag = null; root.classList.remove("is-dragging");
    if (!d) return;
    if (orb) { orbGoal = null; orbitRun(orb.p > 0.28, ORBIT_MS); return; }
    if (Math.abs(d.over) > 80) turnTo(cur + (d.over < 0 ? 1 : -1), d.over < 0 ? 1 : -1);
    else if (Math.abs(d.over) > 1) apply(true);
  };
  root.addEventListener("pointerup", endDrag);
  root.addEventListener("pointercancel", endDrag);
  root.addEventListener("wheel", (e) => {
    if (diving || orb) return;
    stopSweep();
    e.preventDefault();
    const r = root.getBoundingClientRect(), dy = e.deltaY * (e.deltaMode ? 30 : 1);
    // 끝까지 확대한 뒤에도 계속 당기면 거리로 내려간다. 반대로 밀면 먼저 그만큼 되돌린다.
    // 확대하던 손길이 그대로 이어져 내려가 버리지 않게, 끝에 닿고 잠깐 멈춘 뒤부터 센다.
    if (onDescend && ((dy < 0 && zoom >= MAX_ZOOM - 0.02) || (dy > 0 && desc > 0))) {
      const now = performance.now();
      if (desc > 0 || now - maxAt > 420) pushDesc(-dy * 0.0016);
      lastWheel = now;
      return;
    }
    lastWheel = performance.now();
    zoomAt(Math.exp(-dy * 0.0022), e.clientX - r.left, e.clientY - r.top, false);
    if (zoom >= MAX_ZOOM - 0.02) maxAt = performance.now();
  }, { passive: false });
  root.addEventListener("dblclick", (e) => { if (e.target.closest("button")) return; const r = root.getBoundingClientRect(); zoomAt(zoom > 1.6 ? 1 / zoom : 2, e.clientX - r.left, e.clientY - r.top); });
  const onKey = (e) => {
    if (!running || diving || orb || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName)) return;
    if (!(document.activeElement === document.body || root.contains(document.activeElement))) return;
    if (/^Arrow|^[-+=]$|^Escape$/.test(e.key)) stopSweep();
    if (e.key === "ArrowLeft") { e.preventDefault(); turnTo(cur - 1, -1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); turnTo(cur + 1, 1); }
    else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomAt(1.4); }
    else if (e.key === "-") { e.preventDefault(); zoomAt(1 / 1.4); }
    else if (e.key === "Escape" && selected) { selected = null; placeCard(); }
  };
  window.addEventListener("keydown", onKey);
  const ro = new ResizeObserver(layout); ro.observe(root);
  renderDir();

  return {
    el: root,
    start() {
      if (diving) { zoom = 1; tx = ty = 0; }
      desc = 0; pan.style.transition = "none";
      running = true; diving = false; root.classList.remove("is-diving", "is-descending"); layout();
      // 회전 영상은 화면이 뜬 뒤 한가할 때 미리 받아 둔다
      setTimeout(() => { if (running && !reducedMotion()) for (const k of Object.keys(orbits)) loadClip(k); }, 900);
    },
    stop() { running = false; stopSweep(); orbGoal = null; if (orb) orbitEnd(false); },
    reset() { zoom = 1; tx = ty = 0; desc = 0; diving = false; root.classList.remove("is-diving", "is-descending"); apply(true); },
    // 거리에서 다시 올라왔을 때: 그 상점 바로 위에서 시작해 뒤로 물러나며 전경이 펼쳐진다
    // 시간대: 오전 · 낮 · 노을 · 밤 — 같은 사진에 빛의 색을 입힌다
    setTimeOfDay(t) {
      root.dataset.tod = t;
      for (const L of layers) {
        const src = L.tod?.[t];
        if (!src) { L.todAt = ""; L.el.classList.remove("has-tod"); continue; }
        if (L.todAt === t) { L.el.classList.add("has-tod"); continue; }
        L.todAt = t; L.el.classList.remove("has-tod");
        const probe = new Image();
        probe.onload = () => { if (L.todAt !== t) return; L.todImg.src = src; requestAnimationFrame(() => { if (L.todAt === t) L.el.classList.add("has-tod"); }); };
        probe.src = src;
      }
    },
    arrive(id) {
      diving = false; desc = 0; root.classList.remove("is-diving", "is-descending"); layout();
      const at = layers[cur].pins[id];
      if (!at) { zoom = 1; tx = ty = 0; apply(); return; }
      const px = (at[0] - 0.5) * baseW, py = (at[1] - 0.5) * baseH, z0 = 7;
      pan.style.transition = "none"; pan.style.transform = `translate(${(-px * z0).toFixed(1)}px, ${(-py * z0).toFixed(1)}px) scale(${z0})`;
      void pan.offsetWidth;
      zoom = 2.3; tx = -px * zoom; ty = -py * zoom; maxAt = performance.now();
      apply(true);
      if (!reducedMotion()) pan.style.transition = "transform 1300ms cubic-bezier(.16,.8,.3,1)";
      if (id !== selected) pick(id, { quiet: true });
    },
    // 조건에 맞는 상점만 핀을 보인다
    setVisible(ids) { visible = ids; for (const L of layers) for (const [id, b] of L.pinEls) b.hidden = !ids.has(id); placeCard(); },
    setSelected(id) { if (id !== selected) pick(id, { quiet: true }); },
    get direction() { return layers[cur].key; },
    dispose() { running = false; stopSweep(); if (orb) orbitEnd(false); for (const c of clips.values()) { if (c.url) URL.revokeObjectURL(c.url); } ro.disconnect(); clearTimeout(turnTimer); window.removeEventListener("keydown", onKey); root.remove(); },
  };
}
