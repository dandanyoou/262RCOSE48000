// 거리 걷기(스크롤월드) — 미리 만든 실사 영상을 "걸어간 거리"만큼 앞뒤로 돌려 보여 준다.
// 방향키 ↑/↓(또는 W/S, 마우스 휠, 위아래 드래그)로 길을 따라 걷고, ←/→(A/D)로 좌우를 둘러본다.
// 영상이라서 길(레일)을 따라서만 움직인다. 구간(stops)에 들어서면 안내와 버튼이 뜬다.
import { h, icon, reducedMotion } from "./ui.js";

const WALK_SPEED = 1.0; // 키를 누르고 있을 때 1초에 영상 몇 초만큼 걷는지
const LOOK_RANGE = 0.35; // 좌우 둘러보기: 잘려 나간 좌우 여유 중 얼마나 쓰는지 (0~0.5)

// caption: 구간 밖에서 보일 기본 안내. look: false면 좌우 둘러보기 없이 화면을 잘라내지 않고 보여 준다(하늘에서 보는 월드용).
// hotspots: 영상 속 물건에 붙는 누를 수 있는 지점 [{ id, from, to, keys: [[t, x, y], …], label, icon, hidden }].
//   x·y는 영상 화면 기준 0~1. 카메라가 움직이므로 시간별 위치(keys)를 이어서 따라간다. look: false일 때만 정확하다.
export function createWalkWorld(host, { clip, stops = [], onStop, hotspots = [], onHotspot, caption = { title: "성수 거리", sub: "걸어서 팝업까지" }, look: canLook = true, speed = WALK_SPEED, wheel = 0.0035, hints = ["앞으로", "뒤로", "둘러보기"], loadingText = "거리를 불러오는 중…", label = "성수 거리 걷기. 방향키 위아래로 걷고 좌우로 둘러봐요." } = {}) {
  const video = h("video", { class: "wk-video", poster: clip.poster, preload: "auto", playsinline: "", "aria-hidden": "true" });
  video.muted = true;
  const cap = h("div", { class: "wk-cap" }, h("b", {}, caption.title), h("span", {}, caption.sub));
  const cta = h("button", { type: "button", class: "wk-cta", hidden: true });
  const keyHint = h("div", { class: "wk-keys", "aria-hidden": "true" },
    h("kbd", {}, "↑"), h("span", {}, hints[0]), h("kbd", {}, "↓"), h("span", {}, hints[1]), ...(canLook ? [h("kbd", {}, "←"), h("kbd", {}, "→"), h("span", {}, hints[2])] : []));
  const fill = h("div", { class: "wk-rail-fill" });
  const rail = h("div", { class: "wk-rail", role: "slider", tabindex: "0", "aria-label": "걸어온 거리", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, fill);
  const note = h("span", { class: "wk-note" }, "데모용 AI 생성 영상");
  const loading = h("div", { class: "wk-loading" }, loadingText);
  const found = new Set();
  const spots = hotspots.map((s) => {
    const el = h("button", { type: "button", class: `wk-spot${s.hidden ? " is-hidden" : ""}`, hidden: true, "aria-label": s.label, title: s.hidden ? "" : s.label },
      h("span", { class: "wk-spot-dot" }, icon(s.icon || "sparkle", 15)), h("span", { class: "wk-spot-tip" }, s.label));
    el.addEventListener("click", () => onHotspot?.(s));
    return { ...s, el };
  });
  const spotLayer = h("div", { class: "wk-spots" }, ...spots.map((s) => s.el));
  const root = h("div", { class: "wk", tabindex: "0", role: "application", "aria-label": label },
    video, spotLayer, cap, keyHint, cta, h("div", { class: "wk-bottom" }, note, rail), loading);
  host.append(root);

  let duration = clip.duration || 0, pos = 0, target = 0, look = 0, lookTarget = 0;
  let running = false, rafId = 0, last = 0, blobUrl = null, currentStop = null, disposed = false;
  const held = new Set();
  let jumpTimer = 0;

  // 서버가 범위 요청을 지원하지 않아도 어디로든 건너뛸 수 있게, 통째로 받아 메모리에서 재생한다.
  fetch(clip.src).then((r) => r.blob()).then((b) => {
    if (disposed) return;
    blobUrl = URL.createObjectURL(b);
    video.src = blobUrl;
  }).catch(() => { video.src = clip.src; });
  video.addEventListener("loadedmetadata", () => { duration = video.duration || duration; loading.hidden = true; for (const m of marks) place(m); });
  // iOS는 한 번도 재생하지 않은 영상의 장면을 그리지 않는다 — 첫 조작 때 잠깐 재생했다 멈춘다.
  let primed = false;
  const prime = () => { if (primed) return; primed = true; video.play().then(() => video.pause()).catch(() => {}); };

  const marks = stops.filter((s) => s.mark).map((s) => {
    const el = h("span", { class: "wk-rail-mark", title: s.label });
    el._t = s.from; rail.append(el); return el;
  });
  const place = (el) => { el.style.left = `${(el._t / (duration || 1)) * 100}%`; };

  // 영상은 object-fit: cover라 화면 비율에 따라 가장자리가 잘린다 — 영상 좌표(0~1)를 화면 픽셀로 바꾼다.
  let boxW = 0, boxH = 0;
  const ro = new ResizeObserver(() => { boxW = root.clientWidth; boxH = root.clientHeight; });
  ro.observe(root);
  const spotAt = (keys, t) => {
    if (t <= keys[0][0]) return keys[0];
    for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const a = keys[i - 1], b = keys[i], k = (t - a[0]) / (b[0] - a[0]); return [t, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; }
    return keys[keys.length - 1];
  };
  function placeSpots() {
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const s = Math.max(boxW / vw, boxH / vh), ox = (boxW - vw * s) / 2, oy = (boxH - vh * s) / 2;
    for (const sp of spots) {
      const on = pos >= sp.from && pos <= sp.to && boxW > 0;
      if (sp.el.hidden === on) sp.el.hidden = !on;
      if (!on) continue;
      const [, x, y] = spotAt(sp.keys, pos);
      // 화면 비율 때문에 잘려 나간 자리에 있어도 누를 수 있게 가장자리 안쪽으로 끌어온다.
      const px = Math.max(28, Math.min(boxW - 28, ox + x * vw * s)), py = Math.max(28, Math.min(boxH - 28, oy + y * vh * s));
      sp.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    }
  }

  const clampT = (t) => Math.max(0, Math.min((duration || 0) - 0.05, t));
  const stopAt = (t) => stops.find((s) => t >= s.from && t <= s.to) || null;

  function frame(now) {
    rafId = running ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const fwd = (held.has("ArrowUp") || held.has("w") ? 1 : 0) - (held.has("ArrowDown") || held.has("s") ? 1 : 0);
    const side = (held.has("ArrowRight") || held.has("d") ? 1 : 0) - (held.has("ArrowLeft") || held.has("a") ? 1 : 0);
    if (fwd) target = clampT(target + fwd * speed * dt);
    lookTarget = !canLook ? 0 : side ? Math.max(-1, Math.min(1, lookTarget + side * 2.2 * dt)) : lookTarget * Math.pow(0.02, dt); // 손을 떼면 정면으로 돌아온다
    const k = reducedMotion() ? 1 : 1 - Math.pow(0.0008, dt);
    pos += (target - pos) * k;
    look += (lookTarget - look) * k;
    // 디코더가 아직 찾는 중이면 새 위치를 쌓지 않는다 (빠르게 움직여도 멈추지 않게)
    if (duration && !video.seeking && Math.abs(video.currentTime - pos) > 0.015) video.currentTime = pos;
    video.style.objectPosition = `${50 + look * LOOK_RANGE * 100}% 50%`;
    video.style.transform = canLook ? `scale(1.16) translateX(${-look * 6.5}%)` : "none"; // 화면 비율과 상관없이 좌우로 조금 더 돌아본다
    const pct = duration ? (pos / duration) * 100 : 0;
    fill.style.width = `${pct}%`;
    rail.setAttribute("aria-valuenow", String(Math.round(pct)));
    const s = stopAt(pos);
    if (s !== currentStop) {
      currentStop = s;
      cta.hidden = !s?.action;
      if (s) { cap.replaceChildren(h("b", {}, s.title || "성수 거리"), h("span", {}, s.label)); if (s.action) cta.textContent = s.action; }
      else cap.replaceChildren(h("b", {}, caption.title), h("span", {}, caption.sub));
      onStop?.(s);
    }
    root.classList.toggle("is-moved", pos > 0.4);
    if (spots.length) placeSpots();
  }

  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
  const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"]);
  const norm = (e) => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
  const onKeyDown = (e) => {
    if (!running || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    const key = norm(e);
    if (!KEYS.has(key)) return;
    e.preventDefault(); prime();
    // 짧게 한 번만 눌러도 한 걸음은 가게 한다 (누르고 있으면 계속 걷는다)
    if (!held.has(key) && !e.repeat) { if (key === "ArrowUp" || key === "w") target = clampT(target + 0.22); if (key === "ArrowDown" || key === "s") target = clampT(target - 0.22); }
    held.add(key);
  };
  const onKeyUp = (e) => held.delete(norm(e));
  const onBlur = () => held.clear();
  const onWheel = (e) => { e.preventDefault(); prime(); target = clampT(target + e.deltaY * (e.deltaMode ? 30 : 1) * wheel); };
  let drag = null;
  const onDown = (e) => { if (e.target.closest("button, .wk-rail")) return; prime(); drag = { y: e.clientY, t: target }; root.setPointerCapture?.(e.pointerId); root.focus({ preventScroll: true }); };
  const onMove = (e) => { if (drag) target = clampT(drag.t + (drag.y - e.clientY) * 0.012); }; // 위로 끌면 앞으로
  const onUp = () => { drag = null; };
  const onRail = (e) => { const r = rail.getBoundingClientRect(); prime(); target = clampT(((e.clientX - r.left) / r.width) * duration); };

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  root.addEventListener("wheel", onWheel, { passive: false });
  root.addEventListener("pointerdown", onDown);
  root.addEventListener("pointermove", onMove);
  root.addEventListener("pointerup", onUp);
  root.addEventListener("pointercancel", onUp);
  rail.addEventListener("click", onRail);
  cta.addEventListener("click", () => currentStop?.onAction?.(currentStop));

  return {
    el: root,
    start() { if (running) return; running = true; last = performance.now(); rafId = requestAnimationFrame(frame); },
    stop() { running = false; held.clear(); cancelAnimationFrame(rafId); },
    goTo(t) { target = clampT(t); },
    // 멀리 떨어진 곳으로 건너뛴다 — 중간을 빠르게 돌리지 않고 잠깐 어두워졌다가 그 자리에서 다시 보인다.
    jumpTo(t) {
      clearTimeout(jumpTimer);
      if (reducedMotion() || Math.abs(clampT(t) - pos) < 1.5) { target = clampT(t); return; }
      root.classList.add("is-jump");
      jumpTimer = setTimeout(() => { pos = target = clampT(t); setTimeout(() => root.classList.remove("is-jump"), 120); }, 170);
    },
    // 찾은 지점 표시를 바꾼다 (ids: 찾은 지점 id들)
    setFound(ids) {
      found.clear(); for (const id of ids) found.add(id);
      for (const sp of spots) {
        const ok = found.has(sp.id);
        sp.el.classList.toggle("is-found", ok);
        sp.el.setAttribute("aria-pressed", String(ok));
        sp.el.firstChild.replaceChildren(icon(ok ? "check" : sp.icon || "sparkle", 15));
      }
    },
    get position() { return pos; },
    dispose() {
      disposed = true; this.stop(); ro.disconnect(); clearTimeout(jumpTimer);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      video.removeAttribute("src"); video.load();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      root.remove();
    },
  };
}
