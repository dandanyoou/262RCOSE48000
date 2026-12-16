// 공용 UI 도우미 — DOM 생성, 아이콘, 토스트, 모달, 포맷, 모션 설정.

export const reducedMotion = () => document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k === "style" && typeof v === "object") for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith("--")) el.style.setProperty(sk, sv); else el.style[sk] = sv; }
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// 1.6px 선 아이콘 (24 그리드). 모양만으로 의미를 전달하지 않도록 항상 옆에 텍스트를 둔다.
const ICONS = {
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="7" y="5.5" width="3.2" height="13" rx="1" fill="currentColor" stroke="none"/><rect x="13.8" y="5.5" width="3.2" height="13" rx="1" fill="currentColor" stroke="none"/>',
  restart: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  upload: '<path d="M12 15.5V4.5"/><path d="M7.5 9 12 4.5 16.5 9"/><path d="M4.5 15v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/>',
  download: '<path d="M12 4.5v11"/><path d="M7.5 11 12 15.5 16.5 11"/><path d="M4.5 15v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/>',
  scan: '<path d="M4.5 8.5v-2a2 2 0 0 1 2-2h2M15.5 4.5h2a2 2 0 0 1 2 2v2M19.5 15.5v2a2 2 0 0 1-2 2h-2M8.5 19.5h-2a2 2 0 0 1-2-2v-2"/><path d="m12 7.5 4 2.3v4.4l-4 2.3-4-2.3V9.8z"/>',
  run: '<path d="M5 12h3l2.5-6 3 12 2.5-6h3"/>',
  layers: '<path d="m12 4 8 4.2-8 4.3-8-4.3z"/><path d="m4 12.2 8 4.3 8-4.3"/><path d="m4 16 8 4.3 8-4.3"/>',
  flow: '<path d="M4 17c3.5 0 4-10 8-10s4.5 6 8 6"/><path d="m17.5 10.5 2.5 2.5-2.5 2.5"/>',
  heat: '<rect x="4" y="4" width="7" height="7" rx="1.2"/><rect x="13" y="4" width="7" height="7" rx="1.2" fill="currentColor" fill-opacity=".35"/><rect x="4" y="13" width="7" height="7" rx="1.2" fill="currentColor" fill-opacity=".6"/><rect x="13" y="13" width="7" height="7" rx="1.2" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="7.5"/><path d="M12 8v4.2l2.8 1.8"/>',
  users: '<circle cx="9" cy="9" r="3"/><path d="M3.5 18.5c.6-3 2.8-4.5 5.5-4.5s4.9 1.5 5.5 4.5"/><path d="M15.5 6.3a3 3 0 0 1 0 5.4M17 14.3c1.8.5 3 1.9 3.5 4.2"/>',
  person: '<circle cx="12" cy="7" r="2.6"/><path d="M8 20v-5.5a4 4 0 0 1 8 0V20"/>',
  warning: '<path d="M12 4.5 20.5 19h-17z"/><path d="M12 10v4"/><circle cx="12" cy="16.6" r=".6" fill="currentColor"/>',
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5"/><circle cx="12" cy="8" r=".7" fill="currentColor"/>',
  check: '<path d="m5.5 12.5 4 4 9-9"/>',
  "check-circle": '<circle cx="12" cy="12" r="8"/><path d="m8.5 12.3 2.4 2.4 4.6-4.9"/>',
  x: '<path d="m6.5 6.5 11 11M17.5 6.5l-11 11"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
  undo: '<path d="M9 7.5 5 11.5l4 4"/><path d="M5 11.5h9a4.5 4.5 0 0 1 0 9h-2"/>',
  redo: '<path d="m15 7.5 4 4-4 4"/><path d="M19 11.5h-9a4.5 4.5 0 0 0 0 9h2"/>',
  rotate: '<path d="M19 12a7 7 0 1 1-2-4.9"/><path d="M19.5 4.5v4h-4"/>',
  trash: '<path d="M5 7h14M10 4.5h4M7 7l.8 11.2A1.5 1.5 0 0 0 9.3 19.5h5.4a1.5 1.5 0 0 0 1.5-1.3L17 7"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 5.5v-.5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5v8A1.5 1.5 0 0 0 6 14.5h.5"/>',
  cube: '<path d="m12 3.8 7.5 4.2v8L12 20.2 4.5 16V8z"/><path d="M4.5 8 12 12.2 19.5 8M12 12.2v8"/>',
  plan: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 10h7v10M11 4v3M15 14h5"/>',
  map: '<path d="m4 6.5 5-2 6 2 5-2v13l-5 2-6-2-5 2z"/><path d="M9 4.5v13M15 6.5v13"/>',
  sun: '<circle cx="12" cy="12" r="3.6"/><path d="M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6"/>',
  moon: '<path d="M18.5 14.5A7 7 0 0 1 9.5 5.5a7 7 0 1 0 9 9z"/>',
  sunrise: '<path d="M4 18.5h16M7.2 15.5a4.8 4.8 0 0 1 9.6 0M12 4v4.5M9.6 6.2 12 4l2.4 2.2M4.6 11.2l1.5 1.2M19.4 11.2l-1.5 1.2"/>',
  sunset: '<path d="M4 18.5h16M7.2 15.5a4.8 4.8 0 0 1 9.6 0M12 8.5V4M9.6 6.3 12 8.5l2.4-2.2M4.6 11.2l1.5 1.2M19.4 11.2l-1.5 1.2"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4 4"/>',
  calendar: '<rect x="4.5" y="5.5" width="15" height="14" rx="2"/><path d="M4.5 10h15M9 3.5v4M15 3.5v4"/>',
  bookmark: '<path d="M7 4.5h10v15l-5-3.5-5 3.5z"/>',
  "bookmark-fill": '<path d="M7 4.5h10v15l-5-3.5-5 3.5z" fill="currentColor"/>',
  star: '<path d="m12 4.5 2.3 4.7 5.2.8-3.8 3.6.9 5.1-4.6-2.4-4.6 2.4.9-5.1L4.5 10l5.2-.8z"/>',
  "star-fill": '<path d="m12 4.5 2.3 4.7 5.2.8-3.8 3.6.9 5.1-4.6-2.4-4.6 2.4.9-5.1L4.5 10l5.2-.8z" fill="currentColor"/>',
  "chevron-left": '<path d="m14.5 6-6 6 6 6"/>',
  "chevron-right": '<path d="m9.5 6 6 6-6 6"/>',
  "chevron-down": '<path d="m6 9.5 6 6 6-6"/>',
  "arrow-up": '<path d="M12 18.5v-13M7 10.5l5-5 5 5"/>',
  "arrow-down": '<path d="M12 5.5v13M7 13.5l5 5 5-5"/>',
  "arrow-right": '<path d="M5.5 12h13M13.5 7l5 5-5 5"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4.5 17 4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5"/>',
  video: '<rect x="3.5" y="6.5" width="12" height="11" rx="2"/><path d="m15.5 10.5 5-3v9l-5-3"/>',
  "door-in": '<path d="M13 4.5h5.5v15H13"/><path d="M4 12h10M10 8l4 4-4 4"/>',
  "door-out": '<path d="M11 4.5H5.5v15H11"/><path d="M10 12h10M16 8l4 4-4 4"/>',
  counter: '<path d="M3.5 9.5h17v3h-17z"/><path d="M5 12.5v7M19 12.5v7M7 9.5V7h3v2.5M13 9.5V6h4v3.5"/>',
  experience: '<rect x="4" y="11" width="16" height="3" rx="1"/><path d="M6.5 14v5M17.5 14v5"/><path d="M12 4.5v3"/><path d="M9.5 7.5h5l-1 3h-3z"/>',
  photo: '<rect x="3.5" y="7" width="17" height="12" rx="2"/><path d="M8.5 7l1.4-2.5h4.2L15.5 7"/><circle cx="12" cy="13" r="3.3"/>',
  fixture: '<rect x="7" y="4" width="10" height="16" rx="1"/><path d="M7 9h10M7 15h10"/>',
  rack: '<path d="M4 6.5h16"/><path d="M6 6.5V20M18 6.5V20M4.5 20h3M16.5 20h3"/><path d="M9 6.5v2l-1.5 4h3L9 8.5M14.5 6.5v2l-1.5 4h3l-1.5-4"/>',
  table: '<path d="M3.5 10h17v2.5h-17z"/><path d="M5.5 12.5V19M18.5 12.5V19"/><path d="M8 10V8h3v2M13.5 10V7.5h2.5V10"/>',
  shelf: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9.5h16M4 15h16"/><path d="M7 9.5V7M10 9.5V6.5M14 15v-3M17 15v-2"/>',
  grid: '<path d="M4 9h16M4 15h16M9 4v16M15 4v16"/><rect x="4" y="4" width="16" height="16" rx="1.5"/>',
  eye: '<path d="M3 12s3.3-6 9-6 9 6 9 6-3.3 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.6"/>',
  compare: '<rect x="3.5" y="5" width="7.5" height="14" rx="1.5"/><rect x="13" y="5" width="7.5" height="14" rx="1.5"/>',
  edit: '<path d="m14.5 5.5 4 4L8.5 19.5h-4v-4z"/><path d="m12.5 7.5 4 4"/>',
  sparkle: '<path d="M12 4.5c.6 3.8 2.7 5.9 6.5 6.5-3.8.6-5.9 2.7-6.5 6.5-.6-3.8-2.7-5.9-6.5-6.5 3.8-.6 5.9-2.7 6.5-6.5z"/>',
  pin: '<path d="M12 20s-6-5.6-6-10.2a6 6 0 0 1 12 0C18 14.4 12 20 12 20z"/><circle cx="12" cy="9.8" r="2.2"/>',
  filter: '<path d="M4.5 6h15M7.5 12h9M10.5 18h3"/>',
  route: '<circle cx="6.5" cy="17.5" r="2"/><circle cx="17.5" cy="6.5" r="2"/><path d="M8.5 17.5H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  external: '<path d="M13.5 4.5h6v6M19.5 4.5l-8 8"/><path d="M17.5 13.5v4a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2h4"/>',
  home: '<path d="m4.5 11 7.5-6.5 7.5 6.5"/><path d="M6.5 9.5v10h11v-10"/>',
  dot: '<circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  gift: '<rect x="4.5" y="10" width="15" height="9.5" rx="1.5"/><path d="M3.5 7h17v3h-17zM12 7v12.5"/><path d="M12 7c-1.5-3.5-5.5-3-4.5-.8.5 1 2.5.8 4.5.8zM12 7c1.5-3.5 5.5-3 4.5-.8-.5 1-2.5.8-4.5.8z"/>',
  key: '<circle cx="8" cy="15.5" r="3.5"/><path d="m10.6 13 8-8M15.5 8l2.5 2.5M18 5.5l2 2"/>',
  quiz: '<circle cx="12" cy="12" r="8"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.6 2.2c-.8.5-1.2 1-1.2 1.9"/><circle cx="12" cy="16.4" r=".7" fill="currentColor"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  "level-1": '<rect x="4" y="15" width="3.2" height="4" rx=".8" fill="currentColor" stroke="none"/><rect x="8.9" y="11" width="3.2" height="8" rx=".8" opacity=".25" fill="currentColor" stroke="none"/><rect x="13.8" y="7.5" width="3.2" height="11.5" rx=".8" opacity=".25" fill="currentColor" stroke="none"/><rect x="18.7" y="4" width="1.5" height="15" rx=".7" opacity="0" fill="currentColor" stroke="none"/>',
  "level-2": '<rect x="4" y="15" width="3.2" height="4" rx=".8" fill="currentColor" stroke="none"/><rect x="8.9" y="11" width="3.2" height="8" rx=".8" fill="currentColor" stroke="none"/><rect x="13.8" y="7.5" width="3.2" height="11.5" rx=".8" opacity=".25" fill="currentColor" stroke="none"/>',
  "level-3": '<rect x="4" y="15" width="3.2" height="4" rx=".8" fill="currentColor" stroke="none"/><rect x="8.9" y="11" width="3.2" height="8" rx=".8" fill="currentColor" stroke="none"/><rect x="13.8" y="7.5" width="3.2" height="11.5" rx=".8" fill="currentColor" stroke="none"/>',
  "level-4": '<rect x="4" y="15" width="3.2" height="4" rx=".8" fill="currentColor" stroke="none"/><rect x="8.9" y="11" width="3.2" height="8" rx=".8" fill="currentColor" stroke="none"/><rect x="13.8" y="7.5" width="3.2" height="11.5" rx=".8" fill="currentColor" stroke="none"/><path d="M20 5v8" stroke-width="2"/><circle cx="20" cy="17" r="1.1" fill="currentColor" stroke="none"/>',
  logo: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z" fill="currentColor" fill-opacity=".12"/><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
};

export function icon(name, size = 18, extraClass = "") {
  const body = ICONS[name] || ICONS.dot;
  const span = document.createElement("span");
  span.className = `icon ${extraClass}`.trim();
  span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
  return span;
}

// ── 토스트 ──
export function toast(message, { tone = "default", action, duration = 3200 } = {}) {
  let host = $("#toasts");
  if (!host) {
    host = h("div", { id: "toasts", class: "toasts", role: "status", "aria-live": "polite" });
    document.body.append(host);
  }
  const t = h("div", { class: `toast toast-${tone}` },
    icon(tone === "danger" ? "warning" : tone === "success" ? "check-circle" : "info", 16),
    h("span", {}, message),
    action ? h("button", { class: "toast-action", onclick: () => { action.onClick(); dismiss(); } }, action.label) : null,
  );
  host.append(t);
  requestAnimationFrame(() => t.classList.add("in"));
  const dismiss = () => { t.classList.remove("in"); setTimeout(() => t.remove(), reducedMotion() ? 0 : 220); };
  setTimeout(dismiss, duration);
  return dismiss;
}

// 글을 클립보드에 넣고 토스트로 알린다. (보안 컨텍스트가 아니면 execCommand로 대신한다)
export async function copyText(text, okMessage = "복사했어요") {
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); ok = true; }
  } catch { /* 권한 없음 → 아래 방법으로 */ }
  if (!ok) {
    const ta = h("textarea", { readonly: "", "aria-hidden": "true", style: { position: "fixed", top: "0", left: "0", opacity: "0" } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
  }
  toast(ok ? okMessage : "복사하지 못했어요. 브라우저에서 복사를 허용해 주세요", { tone: ok ? "success" : "danger" });
  return ok;
}

// ── 모달 / 사이드 패널 ──
// variant: "center" | "side". 모바일(≤760px)에서는 CSS가 둘 다 전체 화면으로 바꾼다.
export function openModal({ title, body, footer, variant = "center", onClose, labelledBy, className = "" }) {
  const prevFocus = document.activeElement;
  const titleId = labelledBy || `m-${Math.random().toString(36).slice(2, 8)}`;
  const close = (reason) => {
    if (onClose && onClose(reason) === false) return;
    overlay.classList.remove("in");
    document.removeEventListener("keydown", onKey, true);
    setTimeout(() => overlay.remove(), reducedMotion() ? 0 : 320);
    prevFocus?.focus?.();
  };
  const dialog = h("div", { class: `modal modal-${variant} ${className}`, role: "dialog", "aria-modal": "true", "aria-labelledby": titleId },
    h("header", { class: "modal-head" },
      h("h2", { id: titleId, class: "modal-title" }, title),
      h("button", { class: "icon-btn", "aria-label": "닫기", onclick: () => close("x") }, icon("x", 18)),
    ),
    h("div", { class: "modal-body" }, body),
    footer ? h("footer", { class: "modal-foot" }, footer) : null,
  );
  const overlay = h("div", { class: `overlay overlay-${variant}`, onmousedown: (e) => { if (e.target === overlay) close("backdrop"); } }, dialog);
  const onKey = (e) => {
    if (e.key === "Escape") { e.stopPropagation(); close("esc"); }
    if (e.key === "Tab") { // 포커스 가두기
      const f = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', dialog).filter((n) => !n.disabled && n.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  };
  document.addEventListener("keydown", onKey, true);
  document.body.append(overlay);
  requestAnimationFrame(() => {
    overlay.classList.add("in");
    const first = $("input, textarea, select, button:not(.icon-btn)", dialog) || $(".icon-btn", dialog);
    first?.focus({ preventScroll: true });
  });
  return { close, dialog, overlay };
}

// ── 포맷 ──
const pad2 = (n) => String(n).padStart(2, "0");
export const fmtNum = (n) => Math.round(n).toLocaleString("ko-KR");
export const fmtDur = (sec) => {
  sec = Math.round(sec);
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? (s ? `${m}분 ${s}초` : `${m}분`) : `${s}초`;
};
export const fmtClock = (openHour, sec) => {
  const total = openHour * 60 + Math.floor(sec / 60);
  const hh = Math.floor(total / 60), mm = total % 60;
  return `${hh < 12 ? "오전" : "오후"} ${((hh + 11) % 12) + 1}:${pad2(mm)}`;
};
export const fmtDate = (d) => `${d.getMonth() + 1}.${pad2(d.getDate())}`;
export const fmtDateFull = (d) => `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
export const toISODate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const relTime = (ts) => {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const hr = Math.round(m / 60);
  return hr < 24 ? `${hr}시간 전` : `${Math.round(hr / 24)}일 전`;
};

// ── 모션 ──
export const ease = (t) => 1 - Math.pow(1 - t, 3);
export function tween(duration, onUpdate, { onDone } = {}) {
  if (reducedMotion() || duration <= 0) { onUpdate(1); onDone?.(); return () => {}; }
  const start = performance.now();
  let raf, stopped = false;
  const frame = (now) => {
    if (stopped) return;
    const t = Math.min(1, (now - start) / duration);
    onUpdate(ease(t));
    if (t < 1) raf = requestAnimationFrame(frame); else onDone?.();
  };
  raf = requestAnimationFrame(frame);
  return () => { stopped = true; cancelAnimationFrame(raf); };
}

// localStorage는 사생활 모드 등에서 막힐 수 있다 — 실패해도 화면은 그대로 동작해야 한다.
export const storage = {
  get(key, fallback) {
    try { const v = localStorage.getItem(`spacepilot:${key}`); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`spacepilot:${key}`, JSON.stringify(value)); return true; } catch { return false; }
  },
  remove(key) { try { localStorage.removeItem(`spacepilot:${key}`); } catch { /* 무시 */ } },
};

export function segmented(options, value, onChange, { label, size = "md" } = {}) {
  const wrap = h("div", { class: `seg seg-${size}`, role: "radiogroup", "aria-label": label });
  const render = (v) => {
    wrap.replaceChildren(...options.map((o) => h("button", {
      type: "button", role: "radio", "aria-checked": String(o.value === v), class: "seg-btn", title: o.desc,
      onclick: () => { render(o.value); onChange(o.value); },
      onkeydown: (e) => {
        if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
        const i = options.findIndex((x) => x.value === v);
        const n = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length];
        render(n.value); onChange(n.value);
        wrap.querySelector('[aria-checked="true"]')?.focus();
      },
      tabindex: o.value === v ? "0" : "-1",
    }, o.icon ? icon(o.icon, 16) : null, h("span", {}, o.label))));
  };
  render(value);
  wrap.set = render;
  return wrap;
}

export function emptyState({ icon: ic = "info", title, body, action }) {
  return h("div", { class: "empty" },
    h("div", { class: "empty-icon" }, icon(ic, 22)),
    h("p", { class: "empty-title" }, title),
    body ? h("p", { class: "empty-body" }, body) : null,
    action ? h("button", { class: "btn btn-secondary btn-sm", onclick: action.onClick }, action.label) : null,
  );
}

export const badge = (text, tone = "neutral", ic) => h("span", { class: `badge badge-${tone}` }, ic ? icon(ic, 13) : null, text);
