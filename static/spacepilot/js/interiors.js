// 구매자 · 팝업 내부 구성 — 상세 패널에서 팝업 안의 배치(3D 모형 / 평면도)와 둘러보는 순서를 보여 준다.
// 배치는 판매자 화면과 같은 layout 구조(LAYOUTS)라 buildStore를 그대로 쓴다.
// 연결 지점: 판매자가 등록한 배치안(GET /layouts/{popup_id})으로 바꾸면 화면은 그대로 쓴다.

import { THREE, createStage, buildStore, addStudioLights, storeView } from "./miniature.js";
import { LAYOUTS, ELEMENT_KINDS } from "./data.js";
import { h, icon, segmented, openModal, reducedMotion } from "./ui.js";

const el = (id, kind, label, x, y, w, hh, rot = 0) => ({ id, kind, label, x, y, w, h: hh, rot });

// 팝업 성격별 기본 틀. 좌표는 공간 왼쪽 위 기준 m, 요소 중심점.
// 순서(order)는 입구에서 출구까지 자연스럽게 둘러보는 동선이다.
const TEMPLATES = {
  // 진열 위주 매장 — 패션·캐릭터 굿즈
  shop: {
    width: 14, height: 9,
    elements: (L) => [
      el("ent", "entrance", "입구", 2.6, 8.75, 2.4, 0.5),
      el("photo", "photo", L.photo, 2.4, 1.4, 2.6, 1.4),
      el("main", "counter", L.main, 6.6, 4.2, 3.4, 1),
      el("wall", "counter", L.wall, 0.6, 4.8, 3, 0.9, 90),
      el("exp", "experience", L.exp, 10.6, 3.0, 3.2, 2.4),
      el("pay", "counter", "계산대", 9.6, 7.1, 2.2, 0.9),
      el("col", "fixture", "기둥", 6.8, 6.9, 0.6, 0.6),
      el("exit", "exit", "출구", 11.8, 8.75, 2, 0.5),
    ],
    order: ["ent", "photo", "wall", "main", "exp", "pay", "exit"],
  },
  // 시식·식사 — 오픈 키친과 테이블
  food: {
    width: 12, height: 9,
    elements: (L) => [
      el("ent", "entrance", "입구", 2.4, 8.75, 2.4, 0.5),
      el("photo", "photo", L.photo, 1.4, 1.5, 2.2, 1.4),
      el("main", "counter", L.main, 7.2, 1.0, 5.4, 1.1),
      el("exp", "experience", L.exp, 3.8, 4.8, 3, 2.2),
      el("exp2", "experience", L.exp2, 8.6, 4.8, 3, 2.2),
      el("pay", "counter", "계산대", 9.8, 7.4, 2, 0.9),
      el("exit", "exit", "출구", 10.6, 8.75, 2, 0.5),
    ],
    order: ["ent", "photo", "main", "exp", "exp2", "pay", "exit"],
  },
  // 전시 — 얇은 가벽으로 방을 나눠 한 방향으로 돈다
  gallery: {
    width: 16, height: 9,
    elements: (L) => [
      el("ent", "entrance", "입구", 2.2, 8.75, 2.4, 0.5),
      el("exp", "experience", L.exp, 2.8, 3.2, 3, 2.4),
      el("wall1", "fixture", "가벽", 5.6, 3, 0.18, 6),
      el("exp2", "experience", L.exp2, 8.1, 5.2, 3.2, 2.6),
      el("wall2", "fixture", "가벽", 10.6, 6, 0.18, 6),
      el("photo", "photo", L.photo, 13.3, 1.5, 2.6, 1.4),
      el("main", "counter", L.main, 13.4, 5.2, 3, 0.9),
      el("exit", "exit", "출구", 14.2, 8.75, 2, 0.5),
    ],
    order: ["ent", "exp", "exp2", "photo", "main", "exit"],
  },
  // 체험 스튜디오 — 벽면 서가 + 가운데 큰 테이블 (뷰티·향, 라이프스타일)
  studio: {
    width: 13, height: 9,
    elements: (L) => [
      el("ent", "entrance", "입구", 2.6, 8.75, 2.4, 0.5),
      el("photo", "photo", L.photo, 1.6, 2.4, 2.4, 1.4),
      el("main", "counter", L.main, 6.6, 0.75, 6, 0.8),
      el("exp", "experience", L.exp, 6.4, 4.4, 3.4, 2.2),
      el("wall", "counter", L.wall, 11.9, 3.8, 2.6, 0.9, 90),
      el("pay", "counter", "계산대", 9.2, 7.3, 2.2, 0.9),
      el("col", "fixture", "기둥", 3.8, 6.4, 0.6, 0.6),
      el("exit", "exit", "출구", 11, 8.75, 2, 0.5),
    ],
    order: ["ent", "photo", "main", "exp", "wall", "pay", "exit"],
  },
};

// 팝업별 구역 이름. p01은 판매자 화면의 실제 프로젝트(A안)를 그대로 보여 준다.
const POPUP_INTERIORS = {
  p02: ["studio", { photo: "서재 포토존", main: "시향 서가", exp: "향 조합 테이블", wall: "조합 키트 진열대" }],
  p03: ["food", { photo: "빵 포토존", main: "오픈 베이킹 키친", exp: "시식 테이블", exp2: "한정 메뉴 테이블" }],
  p04: ["shop", { photo: "니트 월 포토존", main: "가을 컬렉션", wall: "아우터 행거", exp: "수선 워크숍" }],
  p05: ["gallery", { exp: "필름 카메라 전시", exp2: "촬영 스튜디오", photo: "현장 인화 존", main: "필름 굿즈" }],
  p06: ["studio", { photo: "그린 포토존", main: "식물 진열 서가", exp: "분갈이 체험 테이블", wall: "화분·도구 진열대" }],
  p07: ["gallery", { exp: "빛의 방", exp2: "소리의 방", photo: "엔딩 포토존", main: "전시 굿즈" }],
  p08: ["shop", { photo: "대형 곰돌이 포토존", main: "한정판 문구", wall: "스티커 벽", exp: "스탬프 투어 데스크" }],
  p09: ["gallery", { exp: "90년대 아카이브", exp2: "한정 발매 존", photo: "스니커 월 포토존", main: "발매 카운터" }],
  p10: ["food", { photo: "테이블 포토존", main: "셰프 오픈 키친", exp: "코스 테이블 A", exp2: "코스 테이블 B" }],
  p11: ["studio", { photo: "캔들 포토존", main: "시즌 향 진열", exp: "원데이 클래스 테이블", wall: "캔들 진열대" }],
  p12: ["studio", { photo: "LP 포토존", main: "독립출판 서가", exp: "청음 테이블", wall: "LP 진열대" }],
  p13: ["shop", { photo: "포토존", main: "기능성 아우터", wall: "액세서리 벽", exp: "비·바람 체험 부스" }],
  p14: ["shop", { photo: "젤리 포토존", main: "캐릭터 굿즈", wall: "키링 벽", exp: "뽑기 존" }],
};

const cache = new Map();
export function popupInterior(p) {
  if (cache.has(p.id)) return cache.get(p.id);
  let layout;
  if (p.id === "p01") {
    const A = LAYOUTS.A;
    const pick = (suffix) => `a-${suffix}`;
    layout = { width: A.width, height: A.height, elements: A.elements, order: ["ent", "photo", "new", "scent", "engrave", "goods", "pay", "exit"].map(pick) };
  } else {
    const [kind, labels] = POPUP_INTERIORS[p.id] || ["shop", { photo: "포토존", main: "진열대", wall: "벽면 진열", exp: "체험존" }];
    const t = TEMPLATES[kind];
    layout = { width: t.width, height: t.height, elements: t.elements(labels), order: t.order };
  }
  layout = { ...layout, id: `interior-${p.id}`, name: p.name };
  // 둘러보는 순서대로 번호를 붙인다. 고정 시설물(기둥·가벽)은 번호 없이 그림에만 나온다.
  layout.stops = layout.order.map((id, i) => ({ n: i + 1, e: layout.elements.find((e) => e.id === id) })).filter((s) => s.e);
  cache.set(p.id, layout);
  return layout;
}

const KIND_LABEL = { ...Object.fromEntries(Object.entries(ELEMENT_KINDS).map(([k, v]) => [k, v.label])), counter: "진열·판매" };
const kindOf = (e) => (e.kind === "counter" && e.label === "계산대" ? "계산" : KIND_LABEL[e.kind]);
const iconOf = (e) => ELEMENT_KINDS[e.kind]?.icon || "dot";

// ── 평면도 (SVG) ──────────────────────────────────────────────────────────
const PLAN_FILL = { entrance: "#4E5BC6", exit: "#5E8B74", counter: "#E6D6BF", experience: "#DCE3EE", photo: "#EFD3CB", fixture: "#B9B3A8", rack: "#DCE6DE", table: "#E9DCC6", shelf: "#DAD4CA" };
const PLAN_STROKE = { counter: "#C9AE8A", experience: "#AEBBD0", photo: "#D7AA9E", fixture: "#9C968B", rack: "#8FA898", table: "#BFA27C", shelf: "#9C968B" };

function planSvg(layout, { onHover }) {
  const NS = "http://www.w3.org/2000/svg";
  const s = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  const { width: W, height: H } = layout;
  const pad = 0.7;
  const svg = s("svg", { viewBox: `${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}`, class: "ix-plan", role: "img", "aria-label": `${layout.name} 평면도` });
  svg.append(s("rect", { x: 0, y: 0, width: W, height: H, rx: 0.15, class: "ix-plan-floor" }));
  // 1m 격자
  const grid = s("path", { class: "ix-plan-grid", d: [...Array(Math.max(0, W - 1))].map((_, i) => `M${i + 1} 0V${H}`).join("") + [...Array(Math.max(0, H - 1))].map((_, i) => `M0 ${i + 1}H${W}`).join("") });
  svg.append(grid);
  svg.append(s("rect", { x: 0, y: 0, width: W, height: H, class: "ix-plan-wall" }));
  // 동선: 번호 순서대로 점선으로 잇는다 (구역 아래에 깔리게 먼저 그린다).
  const pts = layout.stops.map((st) => [st.e.x, st.e.kind === "entrance" || st.e.kind === "exit" ? st.e.y - 0.6 : st.e.y]);
  svg.append(s("polyline", { points: pts.map((p) => p.join(",")).join(" "), class: "ix-plan-route" }));
  const nodes = new Map();
  for (const e of layout.elements) {
    const g = s("g", { transform: `translate(${e.x} ${e.y}) rotate(${e.rot || 0})`, class: `ix-plan-el is-${e.kind}`, "data-id": e.id });
    const door = e.kind === "entrance" || e.kind === "exit";
    g.append(s("rect", { x: -e.w / 2, y: -e.h / 2, width: e.w, height: e.h, rx: door ? 0.12 : 0.08, fill: PLAN_FILL[e.kind], stroke: PLAN_STROKE[e.kind] || "none", "stroke-width": 0.04 }));
    svg.append(g);
    nodes.set(e.id, g);
  }
  for (const st of layout.stops) {
    const door = st.e.kind === "entrance" || st.e.kind === "exit";
    const cy = door ? st.e.y - 0.6 : st.e.y;
    const b = s("g", { class: "ix-plan-num", "data-id": st.e.id, transform: `translate(${st.e.x} ${cy})` });
    b.append(s("circle", { r: 0.42 }));
    const t = s("text", { "text-anchor": "middle", dy: "0.15" });
    t.textContent = st.n;
    b.append(t);
    b.addEventListener("pointerenter", () => onHover(st.e.id));
    b.addEventListener("pointerleave", () => onHover(null));
    svg.append(b);
  }
  // 축척 표시
  const sc = s("g", { class: "ix-plan-scale", transform: `translate(${W - 2.2} ${H + 0.38})` });
  sc.append(s("path", { d: "M0 0H2M0 -0.12V0.12M2 -0.12V0.12" }));
  const st = s("text", { x: 1, y: -0.18, "text-anchor": "middle" }); st.textContent = "2m";
  sc.append(st);
  svg.append(sc);
  return {
    el: svg,
    highlight(id) {
      for (const [eid, n] of nodes) n.classList.toggle("is-active", eid === id);
      for (const n of svg.querySelectorAll(".ix-plan-num")) n.classList.toggle("is-active", n.dataset.id === id);
    },
    dispose() {},
  };
}

// ── 3D 모형 — 상세 패널에서는 조작할 때만 다시 그린다 (도시 장면과 GPU를 나눠 쓴다) ──
function model3d(host, layout, { onHover, large }) {
  const v = storeView(layout.width, layout.height, { aspect: large ? 1.7 : 1.45 });
  // 기본 시점은 판매자 화면보다 가깝게 — 작은 패널에서도 구역이 읽히도록.
  const k = large ? 0.8 : 0.66;
  v.position = v.position.map((c) => c * k);
  const stage = createStage(host, { position: v.position, target: v.target, minDistance: v.distance * k * 0.5, maxDistance: v.distance * 1.4, minPolar: 0.25, maxPolar: 1.2, shadows: true });
  stage.controls.enableDamping = false;
  const lights = addStudioLights(stage.scene, Math.max(layout.width, layout.height) * 1.1);
  lights.sun.shadow.mapSize.set(1024, 1024);
  stage.renderer.toneMapping = THREE.LinearToneMapping;
  stage.renderer.toneMappingExposure = 1.05;
  const model = buildStore(layout);
  stage.scene.add(model.root);
  stage.labels.cull = true;

  const labels = new Map();
  for (const st of layout.stops) {
    const e = st.e;
    const door = e.kind === "entrance" || e.kind === "exit";
    const lab = h("span", { class: `ix-tag ix-tag-${e.kind}`, "data-id": e.id },
      h("b", { class: "ix-tag-n num" }, String(st.n)), large || !door ? h("span", { class: "ix-tag-name" }, e.label) : null);
    lab.addEventListener("pointerenter", () => onHover(e.id));
    lab.addEventListener("pointerleave", () => onHover(null));
    const height = e.kind === "photo" ? 2.6 : e.kind === "experience" ? 1.4 : e.kind === "counter" ? 1.3 : 0.5;
    stage.labels.add(e.id, lab, model.toWorld(e.x, e.y, height), { priority: door ? 1 : 2 });
    labels.set(e.id, lab);
  }

  let queued = false;
  const draw = () => { queued = false; stage.render(); };
  const request = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
  stage.controls.addEventListener("change", request);
  const ro = new ResizeObserver(request);
  ro.observe(host);
  request();

  return {
    highlight(id) {
      for (const [eid, lab] of labels) { lab.classList.toggle("is-active", eid === id); stage.labels.setPriority(eid, eid === id ? 12 : 2); }
      request();
    },
    reset() {
      stage.flyTo(v.target, v.position, reducedMotion() ? 0 : 420);
      const t0 = performance.now();
      const loop = () => { stage.render(); if (performance.now() - t0 < 480) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    },
    dispose() { ro.disconnect(); stage.dispose(); },
  };
}

// 상세 패널(작게)과 크게 보기 모달(크게)이 같은 구성 요소를 쓴다.
export function interiorView(p, { large = false, mode = "3d" } = {}) {
  const layout = popupInterior(p);
  let view = null, current = mode;
  const canvas = h("div", { class: `ix-canvas${large ? " is-large" : ""}` });
  const list = h("ol", { class: "ix-stops" });
  const resetBtn = h("button", { type: "button", class: "icon-btn ix-reset", "aria-label": "처음 시점으로", title: "처음 시점으로" }, icon("restart", 15));
  resetBtn.addEventListener("click", () => view?.reset?.());

  const hover = (id) => {
    view?.highlight(id);
    for (const li of list.children) li.classList.toggle("is-active", li.dataset.id === id);
  };

  function show(m) {
    current = m;
    view?.dispose();
    canvas.replaceChildren();
    canvas.dataset.mode = m;
    resetBtn.hidden = m !== "3d";
    if (m === "3d") {
      try { view = model3d(canvas, layout, { onHover: hover, large }); }
      catch (err) { console.warn("3D 내부 모형을 만들 수 없어 평면도로 보여 줍니다", err); view = null; seg.set("plan"); show("plan"); return; }
    } else {
      view = planSvg(layout, { onHover: hover });
      canvas.append(view.el);
    }
  }

  const seg = segmented([{ value: "3d", label: "3D", icon: "cube" }, { value: "plan", label: "평면도", icon: "plan" }], mode, (v) => show(v), { label: "내부 보기 방식", size: "sm" });

  for (const st of layout.stops) {
    const e = st.e;
    const li = h("li", { "data-id": e.id, tabindex: "0" },
      h("span", { class: `ix-stop-n num is-${e.kind}` }, String(st.n)),
      icon(iconOf(e), 15, "ix-stop-icon"),
      h("span", { class: "ix-stop-name" }, e.label),
      h("span", { class: "ix-stop-kind" }, kindOf(e)),
    );
    li.addEventListener("pointerenter", () => hover(e.id));
    li.addEventListener("pointerleave", () => hover(null));
    li.addEventListener("focus", () => hover(e.id));
    li.addEventListener("blur", () => hover(null));
    list.append(li);
  }

  const root = h("div", { class: `ix${large ? " ix-large" : ""}` },
    h("div", { class: "ix-bar" }, seg, h("span", { class: "ix-size t-tiny num" }, `${layout.width} × ${layout.height}m`), resetBtn),
    canvas,
    h("p", { class: "ix-route-title t-tiny" }, icon("route", 13), "둘러보는 순서"),
    list,
  );
  // 3D는 화면에 붙은 뒤 크기를 알아야 하므로 다음 프레임에 만든다.
  requestAnimationFrame(() => { if (root.isConnected) show(current); });
  return { el: root, dispose() { view?.dispose(); view = null; }, get mode() { return current; } };
}

export function openInteriorModal(p, { mode } = {}) {
  const v = interiorView(p, { large: true, mode });
  openModal({
    title: `${p.name} · 내부 구성`,
    body: h("div", {}, v.el, h("p", { class: "t-tiny ix-note" }, "데모 배치 · 판매자가 등록한 배치도로 바뀌는 자리입니다. 드래그해서 돌려 보세요.")),
    className: "ix-modal",
    onClose: () => { v.dispose(); },
  });
}
