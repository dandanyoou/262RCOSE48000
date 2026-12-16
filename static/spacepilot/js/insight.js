// 영상 동선으로 배치 추천 — 동선 스캔 결과를 배치안 도면 위에 올려 매대·상품 자리를 추천한다.
// ① 맞추기: 영상 바닥과 도면에서 같은 지점 4곳씩 찍는다 (PUT /api/tracks/<id>/calibration).
// ② 결과: 서버가 동선을 도면 좌표로 옮겨 바닥 칸·매대별로 잰 값(POST /api/tracks/<id>/insight)을
//    도면 위 히트맵과 매대별 추천으로 보여준다. 상품 목록은 이 브라우저에만 저장하고 계산 때 보낸다.
// ③ 실측 vs 예측: 같은 배치안으로 서버 시뮬레이션을 돌려 사람별 궤적을 받고, 매대 앞을 지나간
//    비율을 같은 잣대로 견준다 (POST /api/tracks/<id>/compare).

import { h, icon, badge, toast, segmented, storage } from "./ui.js";
import { on, store, runTrackCompare, trackCompareKey } from "./store.js";
import { api } from "./api.js";

const SVGNS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
};

const PT_COLORS = ["#C2410C", "#1D4ED8", "#047857", "#7E22CE"];
const KIND_FILL = { entrance: "#E4E7F8", exit: "#E2EEE7", counter: "#F5EFE6", experience: "#ECE9F5", photo: "#F6E6E0", fixture: "#DDD6CB", rack: "#EEF2EC", table: "#F4EEE3", shelf: "#EDEAE4" };
const ZONE_STYLE = {
  golden: { fill: "#FBF1E0", stroke: "#A8701C", tone: "warn" },
  pass: { fill: "#ECEEFA", stroke: "#3C48A6", tone: "accent" },
  destination: { fill: "#E8F1EC", stroke: "#3F6B55", tone: "sage" },
  dead: { fill: "#EEEBE5", stroke: "#6B6F77", tone: "neutral" },
};
const HEAT = ["#b9dccf", "#e9d27c", "#e48f5b", "#b8405e"];
const ZONE_ORDER = ["golden", "pass", "destination", "dead"];
const ROLE_OPTIONS = [["hero", "주력·신상품"], ["impulse", "충동구매·프로모션"], ["experience", "체험·고관여 상품"], ["destination", "목적 구매 상품"]];
const pct = (v) => `${Math.round(v * 100)}%`;

function heatColor(t) {
  if (t <= 0) return null;
  const i = Math.min(HEAT.length - 1, Math.floor(t * HEAT.length));
  return HEAT[i];
}

// 배치안 도면을 SVG로 — 요소 사각형과 이름. 맞추기·결과 화면이 같이 쓴다.
// styleOf(e)가 {fill, stroke}를 돌려주면 그 색으로(추천 자리 색), 아니면 종류 색으로 그린다.
function planSvg(L, { pad = 0.6, labels = true, styleOf = () => null } = {}) {
  const svg = s("svg", { class: "ins-plan", viewBox: `${-pad} ${-pad} ${L.width + pad * 2} ${L.height + pad * 2}`, role: "img", "aria-label": `${L.width} × ${L.height}m 배치 도면` });
  const under = s("g"), over = s("g");
  const els = s("g");
  const nodes = new Map(); // 요소 id → <g> (목록과 서로 강조할 때 쓴다)
  svg.append(
    s("rect", { x: 0, y: 0, width: L.width, height: L.height, fill: "#FBFAF7", stroke: "#3B3734", "stroke-width": 0.12 }),
    s("g", { stroke: "#E7E3DC", "stroke-width": 0.02 },
      ...Array.from({ length: Math.floor(L.width) - 1 }, (_, i) => s("line", { x1: i + 1, y1: 0, x2: i + 1, y2: L.height })),
      ...Array.from({ length: Math.floor(L.height) - 1 }, (_, i) => s("line", { x1: 0, y1: i + 1, x2: L.width, y2: i + 1 }))),
    under, els, over,
  );
  const drawEl = (e, style) => {
    const g = s("g", { class: "ins-el", "data-id": e.id, transform: `translate(${e.x} ${e.y}) rotate(${e.rot || 0})` },
      s("rect", { x: -e.w / 2, y: -e.h / 2, width: e.w, height: e.h, rx: 0.06, fill: style?.fill || KIND_FILL[e.kind] || "#EEE", stroke: style?.stroke || "#8C857A", "stroke-width": style ? 0.07 : 0.04 }));
    els.append(g);
    nodes.set(e.id, g);
    if (labels && e.kind !== "fixture") {
      els.append(s("text", { x: e.x, y: e.y, "text-anchor": "middle", "dominant-baseline": "central", class: "ins-plan-label" }, e.label));
    }
  };
  for (const e of L.elements) drawEl(e, styleOf(e));
  return { svg, under, over, nodes };
}

export function mount(root, params = {}) {
  let alive = true;
  let tracks = [];
  let track = null;          // 고른 분석 (GET /api/tracks 항목)
  let slot = store.seller.activeLayout;
  let mode = "result";       // "calibrate" | "result"
  let result = null;
  let metric = "visits";
  let showPaths = true;
  let zoneFilter = null;     // 자리 유형 필터 (golden | pass | destination | dead)
  let openId = null;         // 펼친 매대 행
  let products = storage.get("insightProducts", []);
  let imgPts = [], flrPts = [];
  let runToken = 0, runTimer = null;
  let cmp = null;            // 실측 vs 예측: null | { loading } | { error } | 서버 결과
  let cmpToken = 0;

  const body = h("div", { class: "ins-body" });
  root.append(h("div", { class: "ins" },
    h("header", { class: "ins-head" },
      h("p", { class: "t-overline" }, "방문자 분석 · 영상 동선으로 배치 추천"),
      h("h1", { class: "t-title" }, "실제 동선으로 매대와 상품 자리를 골라요"),
      h("p", { class: "t-body" }, "동선 스캔한 영상을 배치안 도면 위에 올려, 손님이 많이 지나가고 멈춘 자리를 찾아요. 매대마다 어떤 상품이 맞는지와 매대를 더 둘 만한 빈자리를 알려 드려요."),
    ),
    body,
  ));

  const layout = () => store.seller.layouts[slot];
  const fileUrl = (t) => t.files["bg.jpg"] || t.files["paths.jpg"];

  async function load() {
    if (!api.online) return renderEmpty("서버에 연결되어 있지 않아요", "동선 분석은 서버에 연결돼야 볼 수 있어요. 잠시 뒤 다시 열어 주세요. 계속 안 되면 관리자에게 알려 주세요.", null);
    try {
      const res = await api.json("/api/tracks");
      tracks = res.tracks.filter((t) => t.status === "done");
    } catch (e) {
      return renderEmpty("분석 목록을 불러오지 못했어요", e.message, null);
    }
    if (!alive) return;
    if (!tracks.length) return renderEmpty("아직 분석한 영상이 없어요", "먼저 동선 스캔에서 매장 영상을 올려 주세요.", { href: "#/seller/scan", label: "동선 스캔으로" });
    const want = Number(params.track);
    pick(tracks.find((t) => t.id === want) || tracks.find((t) => t.calibration) || tracks[0]);
  }

  function pick(t) {
    track = t;
    result = null;
    zoneFilter = null; openId = null;
    if (t.calibration) slot = t.calibration.slot;
    cmp = store.seller.trackCompares[trackCompareKey(t.id, slot)] || null; // 시연 준비에서 미리 계산해 둔 결과
    imgPts = t.calibration ? t.calibration.image_points.map((p) => [...p]) : [];
    flrPts = t.calibration ? t.calibration.floor_points.map((p) => [...p]) : [];
    mode = t.calibration ? "result" : "calibrate";
    render();
    if (mode === "result") run();
  }

  function renderEmpty(title, text, action) {
    body.replaceChildren(h("section", { class: "panel ins-empty" },
      h("span", { class: "empty-icon" }, icon("route", 22)),
      h("h2", { class: "t-h2" }, title),
      h("p", { class: "t-small" }, text),
      action ? h("a", { class: "btn btn-primary btn-sm", href: action.href }, action.label, icon("arrow-right", 14)) : null,
    ));
  }

  function toolbar() {
    const sel = h("select", { class: "select", "aria-label": "분석한 영상", onchange: (e) => pick(tracks.find((t) => t.id === Number(e.target.value))) },
      ...tracks.map((t) => h("option", { value: t.id, selected: t.id === track.id }, `#${t.id} ${t.name}${t.calibration ? "" : " · 도면 맞추기 전"}`)));
    return h("div", { class: "ins-toolbar" },
      h("label", { class: "ins-field" }, h("span", { class: "t-tiny" }, "분석한 영상"), sel),
      h("div", { class: "ins-field" }, h("span", { class: "t-tiny" }, "올릴 배치안"),
        segmented([{ value: "A", label: "A안" }, { value: "B", label: "B안" }], slot, (v) => {
          slot = v;
          cmp = null;
          if (track.calibration?.slot === v) {
            // 저장해 둔 맞춤으로 돌아왔다 — 다시 찍지 않고 결과를 보여준다
            flrPts = track.calibration.floor_points.map((p) => [...p]);
            imgPts = track.calibration.image_points.map((p) => [...p]);
            mode = "result";
            render();
            run();
            return;
          }
          if (track.calibration) { mode = "calibrate"; flrPts = []; }
          render();
        }, { label: "배치안", size: "sm" })),
      h("div", { class: "ins-toolbar-right" },
        mode === "result" ? h("button", { class: "btn btn-ghost btn-sm", onclick: () => { mode = "calibrate"; render(); } }, icon("pin", 14), "도면 다시 맞추기") : null,
        h("a", { class: "btn btn-secondary btn-sm", href: "#/seller/editor" }, icon("edit", 14), "배치 편집에서 매대 옮기기"),
      ),
    );
  }

  function render() {
    if (!alive || !track) return;
    body.replaceChildren(toolbar(), mode === "calibrate" ? calibrateView() : resultView());
  }

  // ── ① 맞추기 ──
  function calibrateView() {
    const L = layout();
    const W = track.summary.width, H = track.summary.height;
    const vid = s("svg", { class: "ins-cal-img", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "사람을 지운 매장 배경. 눌러서 맞춤점을 찍어요." },
      s("image", { href: fileUrl(track), x: 0, y: 0, width: W, height: H, preserveAspectRatio: "none" }));
    const plan = planSvg(L);
    plan.svg.classList.add("ins-cal-plan");
    const r = Math.max(W, H) / 70;
    const mark = (parent, pts, rad, font) => pts.forEach(([x, y], i) => parent.append(
      s("circle", { cx: x, cy: y, r: rad, fill: PT_COLORS[i], stroke: "#fff", "stroke-width": rad * 0.28 }),
      s("text", { x, y, "text-anchor": "middle", "dominant-baseline": "central", fill: "#fff", "font-size": font, "font-weight": 700 }, i + 1)));
    mark(vid, imgPts, r, r * 1.15);
    mark(plan.over, flrPts, 0.32, 0.36);
    const toLocal = (svg, e) => {
      const p = svg.createSVGPoint();
      p.x = e.clientX; p.y = e.clientY;
      const q = p.matrixTransform(svg.getScreenCTM().inverse());
      return [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100];
    };
    vid.addEventListener("click", (e) => { if (imgPts.length < 4) { const [x, y] = toLocal(vid, e); if (x >= 0 && y >= 0 && x <= W && y <= H) { imgPts.push([x, y]); render(); } } });
    plan.svg.addEventListener("click", (e) => {
      if (flrPts.length >= 4 || flrPts.length >= imgPts.length) { if (flrPts.length < imgPts.length || imgPts.length < 4) toast("영상에서 먼저 같은 번호의 점을 찍어 주세요"); return; }
      const [x, y] = toLocal(plan.svg, e);
      if (x >= 0 && y >= 0 && x <= L.width && y <= L.height) { flrPts.push([x, y]); render(); }
    });
    const next = imgPts.length < 4 && imgPts.length <= flrPts.length ? "img" : flrPts.length < 4 ? "plan" : null;
    const status = next === "img" ? `영상에서 ${imgPts.length + 1}번 점을 찍으세요` : next === "plan" ? `도면에서 같은 자리(${flrPts.length + 1}번)를 찍으세요` : "네 쌍을 모두 찍었어요";
    const save = async () => {
      try {
        const t = await api.json(`/api/tracks/${track.id}/calibration`, { method: "PUT", body: JSON.stringify({ slot, image_points: imgPts, floor_points: flrPts }) });
        Object.assign(track, t);
        mode = "result";
        render();
        run();
      } catch (e) { toast(e.message, { tone: "danger" }); }
    };
    return h("section", { class: "panel ins-cal" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "영상과 도면을 맞춰 주세요"), h("span", { class: "t-small" }, `${slot}안 도면 · ${L.width} × ${L.height}m`)),
      h("p", { class: "t-small ins-cal-lead" }, "영상 바닥에서 알아보기 쉬운 지점 4곳을 찍고, 도면에서 같은 지점을 같은 순서로 찍어요. 매대 모서리가 바닥에 닿은 곳, 문 양옆, 기둥 밑처럼 바닥 위의 점을 고르고, 화면에서 서로 멀리 떨어질수록 정확해요."),
      h("div", { class: "ins-cal-grid" },
        h("figure", { class: `ins-cal-pane${next === "img" ? " is-next" : ""}` }, h("figcaption", { class: "t-h3" }, "① 영상 (사람을 지운 배경)"), vid),
        h("figure", { class: `ins-cal-pane${next === "plan" ? " is-next" : ""}` }, h("figcaption", { class: "t-h3" }, `② ${slot}안 도면`), plan.svg),
      ),
      h("div", { class: "scan-actions scan-actions-split" },
        h("p", { class: "t-small ins-cal-status", role: "status" }, icon(next ? "pin" : "check", 14), status),
        h("div", { class: "scan-actions-right" },
          h("button", { class: "btn btn-ghost btn-sm", disabled: !imgPts.length, onclick: () => { if (flrPts.length >= imgPts.length) flrPts.pop(); else imgPts.pop(); render(); } }, icon("undo", 14), "하나 지우기"),
          h("button", { class: "btn btn-ghost btn-sm", disabled: !imgPts.length, onclick: () => { imgPts = []; flrPts = []; render(); } }, "모두 지우기"),
          h("button", { class: "btn btn-primary", disabled: imgPts.length < 4 || flrPts.length < 4, onclick: save }, icon("check", 15), "맞추고 분석하기"),
        ),
      ),
    );
  }

  // ── ② 결과 ──
  async function run() {
    const my = ++runToken;
    try {
      const r = await api.json(`/api/tracks/${track.id}/insight`, { method: "POST", body: JSON.stringify({ products }) });
      if (!alive || my !== runToken) return;
      result = r;
    } catch (e) {
      if (!alive || my !== runToken) return;
      result = { error: e.message };
    }
    if (mode === "result") render();
  }
  const rerunSoon = () => { clearTimeout(runTimer); runTimer = setTimeout(run, 400); };

  function resultView() {
    if (!result) return h("section", { class: "panel ins-empty" }, h("span", { class: "spinner" }), h("p", { class: "t-small" }, "동선을 도면 위에서 분석하고 있어요…"));
    if (result.error) return h("section", { class: "panel ins-empty" }, icon("warning", 20), h("h2", { class: "t-h2" }, "분석하지 못했어요"), h("p", { class: "t-small" }, result.error));
    const L = layout();
    const byId = Object.fromEntries(result.elements.map((x) => [x.id, x]));
    const plan = planSvg(L, { styleOf: (e) => (byId[e.id] ? ZONE_STYLE[byId[e.id].zone] : null) });
    const { cols, rows, visits, dwell, max_visits: mv, max_dwell: md } = result.grid;
    const cell = result.floor.cell;
    const grid = metric === "visits" ? visits : dwell, max = metric === "visits" ? mv : md;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const col = heatColor(max ? grid[r][c] / max : 0);
      if (col) plan.under.append(s("rect", { x: c * cell, y: r * cell, width: cell, height: cell, fill: col, opacity: 0.78 }));
    }
    if (showPaths) plan.under.append(s("g", { fill: "none", stroke: "#23262C", "stroke-width": 0.04, opacity: 0.32, "stroke-linejoin": "round" },
      ...result.paths.map((p) => s("polyline", { points: p.map((q) => q.join(",")).join(" ") }))));
    result.hotspots.forEach((hs, i) => plan.over.append(
      s("circle", { cx: hs.x, cy: hs.y, r: 0.55, fill: "rgba(255,255,255,.75)", stroke: "#B8405E", "stroke-width": 0.07, "stroke-dasharray": "0.18 0.12" }),
      s("text", { x: hs.x, y: hs.y, "text-anchor": "middle", "dominant-baseline": "central", fill: "#B8405E", "font-size": 0.42, "font-weight": 700 }, `+${i + 1}`)));

    const sorted = [...result.elements].sort((a, b) => b.share - a.share);
    const shown = zoneFilter ? sorted.filter((x) => x.zone === zoneFilter) : sorted;
    const bar = (label, v) => h("div", { class: "ins-bar" }, h("span", { class: "t-tiny" }, label), h("span", { class: "ins-bar-track" }, h("span", { style: { width: pct(v) } })), h("span", { class: "num t-tiny" }, pct(v)));

    // 자리 유형 요약 — 누르면 그 유형만 남긴다 (도면에서는 나머지를 흐리게)
    const sumBtn = (k, label, count, hint) => h("button", { type: "button", class: "ins-sum-btn", "aria-pressed": String(zoneFilter === k), onclick: () => { zoneFilter = zoneFilter === k ? null : k; render(); } },
      h("span", { class: "ins-sum-label" }, k ? h("i", { class: "ins-sw", style: { background: ZONE_STYLE[k].fill, border: `1px solid ${ZONE_STYLE[k].stroke}` } }) : null, label),
      h("b", { class: "num ins-sum-n" }, count, h("small", {}, "곳")),
      h("span", { class: "t-tiny ins-sum-hint" }, hint));
    const summary = h("div", { class: "ins-sum", role: "group", "aria-label": "자리 유형별로 걸러 보기" },
      sumBtn(null, "전체 매대", sorted.length, "지나간 손님이 많은 순"),
      ...ZONE_ORDER.map((k) => sumBtn(k, result.zones[k], sorted.filter((x) => x.zone === k).length, sorted.find((x) => x.zone === k)?.role_label || "해당 매대 없음")));

    // 도면 ↔ 목록 서로 강조
    for (const [id, node] of plan.nodes) if (byId[id] && zoneFilter && byId[id].zone !== zoneFilter) node.classList.add("is-dim");
    const items = new Map();
    const hi = (id, onOff) => plan.nodes.get(id)?.classList.toggle("is-hi", onOff);
    const setOpen = (id) => {
      if (openId && items.has(openId)) { const it = items.get(openId); it.li.classList.remove("is-open"); it.more.hidden = true; it.btn.setAttribute("aria-expanded", "false"); plan.nodes.get(openId)?.classList.remove("is-sel"); }
      openId = openId === id ? null : id;
      if (openId && items.has(openId)) { const it = items.get(openId); it.li.classList.add("is-open"); it.more.hidden = false; it.btn.setAttribute("aria-expanded", "true"); plan.nodes.get(openId)?.classList.add("is-sel"); }
    };
    const row = (x) => {
      const open = openId === x.id;
      const more = h("div", { class: "ins-row-more", hidden: !open },
        bar("지나간 손님", x.share), bar("그중 멈춘 비율", x.stop_rate),
        h("p", { class: "t-tiny num ins-card-meta" }, `지나간 ${x.reach}명 · 멈춘 ${x.stoppers}명${x.stoppers ? ` · 평균 ${x.dwell_avg}초` : ""}`),
        h("p", { class: "t-small ins-row-reason" }, x.reason),
        x.products.length ? h("div", { class: "ins-chips" }, ...x.products.map((p) => h("span", { class: "ins-chip" }, p))) : null,
      );
      const btn = h("button", { type: "button", class: "ins-row", "aria-expanded": String(open), onclick: () => setOpen(x.id) },
        h("span", { class: "ins-row-name" }, x.label),
        badge(x.zone_label, ZONE_STYLE[x.zone].tone),
        h("span", { class: "num ins-row-num" }, pct(x.share)),
        h("span", { class: "num ins-row-num" }, pct(x.stop_rate)),
        h("span", { class: "ins-row-role" }, x.role_label),
        icon("chevron-down", 14, "ins-row-caret"));
      const li = h("li", { class: `ins-item${open ? " is-open" : ""}`, "data-id": x.id }, btn, more);
      li.addEventListener("pointerenter", () => hi(x.id, true));
      li.addEventListener("pointerleave", () => hi(x.id, false));
      btn.addEventListener("focus", () => hi(x.id, true));
      btn.addEventListener("blur", () => hi(x.id, false));
      items.set(x.id, { li, btn, more });
      if (open) plan.nodes.get(x.id)?.classList.add("is-sel");
      return li;
    };
    const rowEls = shown.map(row);
    // 도면에서 매대를 누르면 목록의 그 행을 펼친다
    for (const x of result.elements) {
      const node = plan.nodes.get(x.id);
      if (!node) continue;
      node.classList.add("is-pick");
      node.addEventListener("click", () => {
        if (!items.has(x.id)) { zoneFilter = null; openId = x.id; render(); document.querySelector(`.ins-item[data-id="${CSS.escape(String(x.id))}"]`)?.scrollIntoView({ block: "nearest" }); return; }
        if (openId !== x.id) setOpen(x.id);
        items.get(x.id).li.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }

    return h("div", { class: "ins-result" },
      result.warnings.length ? h("div", { class: "alert alert-warn", role: "alert" }, icon("warning", 16), h("div", {}, ...result.warnings.map((w) => h("p", { class: "ins-warn" }, w)))) : null,
      summary,
      h("div", { class: "ins-main" },
        h("section", { class: "panel ins-map" },
          h("div", { class: "scan-viewer-head" },
            h("div", {}, h("h2", { class: "t-h2" }, `${slot}안 도면 위 실제 동선`), h("p", { class: "t-small" }, `동선 ${result.tracks_used}개를 올렸어요${result.outside_ratio ? ` · 도면 밖 ${pct(result.outside_ratio)}는 뺐어요` : ""} · 매대를 누르면 추천이 열려요`)),
            segmented([{ value: "visits", label: "지나간 사람" }, { value: "dwell", label: "머문 시간" }], metric, (v) => { metric = v; render(); }, { label: "바닥 색 기준", size: "sm" }),
          ),
          plan.svg,
          h("div", { class: "scan-legend t-tiny" },
            h("span", {}, h("i", { class: "ins-sw", style: { background: `linear-gradient(90deg, ${HEAT.join(",")})` } }), metric === "visits" ? `지나간 사람 (최대 ${mv}명)` : `머문 시간 (최대 ${md}초)`),
            ...Object.entries(ZONE_STYLE).map(([k, v]) => h("span", {}, h("i", { class: "ins-sw", style: { background: v.fill, border: `1px solid ${v.stroke}` } }), result.zones[k])),
            h("span", {}, h("i", { class: "ins-sw ins-sw-hot" }), "매대 더 둘 자리"),
            h("label", { class: "ins-toggle" }, h("input", { type: "checkbox", checked: showPaths, onchange: (e) => { showPaths = e.target.checked; render(); } }), "동선 선"),
          ),
        ),
        h("section", { class: "panel ins-section ins-list" },
          h("div", { class: "section-head" },
            h("h2", { class: "t-h2" }, zoneFilter ? `${result.zones[zoneFilter]} ${shown.length}곳` : "매대별 추천"),
            zoneFilter ? h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => { zoneFilter = null; render(); } }, "전체 보기") : h("span", { class: "t-tiny" }, `매대 앞 ${result.params.near_m}m · ${result.params.stop_s}초 이상 = 멈춤`)),
          !sorted.length ? h("p", { class: "t-small" }, "도면에 매대가 없어요. 배치 편집에서 매대를 놓아 주세요.")
            : !shown.length ? h("p", { class: "t-small" }, "이 유형에 해당하는 매대가 없어요.")
            : h("div", {},
              h("div", { class: "ins-row ins-row-head t-tiny", "aria-hidden": "true" }, h("span", {}, "매대"), h("span", {}, "자리 유형"), h("span", { class: "ins-row-num" }, "지나감"), h("span", { class: "ins-row-num" }, "멈춤"), h("span", { class: "ins-row-role" }, "추천 상품군"), h("span", {})),
              h("ul", { class: "ins-rows" }, ...rowEls)),
        ),
      ),
      h("div", { class: "ins-extra" },
        h("section", { class: "panel ins-section" },
          h("h2", { class: "t-h2" }, "매대를 더 둘 만한 자리"),
          result.hotspots.length
            ? h("ol", { class: "ins-hot" }, ...result.hotspots.map((hs, i) => h("li", {}, h("b", { class: "num" }, `+${i + 1}`), h("span", { class: "t-small" }, hs.reason))))
            : h("p", { class: "t-small" }, "손님이 많이 지나간 자리는 모두 통로라, 매대를 더 두면 길이 막혀요. 지금 매대 자리 안에서 상품을 바꾸는 쪽을 권해요."),
        ),
        productsPanel(),
      ),
      h("p", { class: "t-tiny ins-note" }, "영상에서 잰 동선만으로 정한 규칙 기반 추천이에요. 매출·구매 데이터는 아직 쓰지 않아요."),
      comparePanel(),
    );
  }

  // ── ③ 실측 vs 예측 ──
  async function runCompare() {
    const my = ++cmpToken;
    cmp = { loading: true };
    render();
    try {
      const r = await runTrackCompare(track.id, slot);
      if (!alive || my !== cmpToken) return;
      cmp = r;
    } catch (e) {
      if (!alive || my !== cmpToken) return;
      cmp = { error: e.message };
    }
    if (mode === "result") render();
  }

  function comparePanel() {
    const head = h("div", { class: "section-head" },
      h("div", {}, h("h2", { class: "t-h2" }, "실측과 예측 비교"),
        h("p", { class: "t-small" }, `같은 ${slot}안으로 돌린 방문자 시뮬레이션이 이 영상의 실제 동선과 얼마나 맞는지 매대마다 견줘요.`)),
      cmp && !cmp.loading ? h("button", { class: "btn btn-ghost btn-sm", onclick: runCompare }, icon("restart", 14), "다시 견주기") : null,
    );
    let inner;
    if (!cmp) {
      inner = h("div", { class: "ins-cmp-start" },
        h("p", { class: "t-small" }, `방문자 ${store.seller.settings.visitors}명으로 시뮬레이션을 돌려, 매대 앞 ${result.params.near_m}m 안을 지나간 비율을 영상 속 실제 동선과 같은 기준으로 재요.`),
        h("button", { class: "btn btn-primary btn-sm", onclick: runCompare }, icon("play", 14), "시뮬레이션 돌려서 견주기"));
    } else if (cmp.loading) {
      inner = h("p", { class: "t-small ins-cmp-start" }, h("span", { class: "spinner" }), "시뮬레이션을 돌리고 궤적을 견주고 있어요…");
    } else if (cmp.error) {
      inner = h("div", { class: "alert alert-warn", role: "alert" }, icon("warning", 16), h("p", {}, cmp.error));
    } else if (!cmp.rows.length) {
      inner = h("p", { class: "t-small" }, "도면에 매대가 없어 견줄 수 없어요.");
    } else {
      const rho = cmp.spearman;
      const verdict = rho == null ? "매대가 두 개 넘고 값이 서로 달라야 순서를 견줄 수 있어요"
        : rho >= 0.7 ? "많이 지나가는 매대 순서가 잘 맞아요"
        : rho >= 0.3 ? "순서가 대체로 비슷하지만 어긋나는 매대가 있어요"
        : "순서가 많이 달라요 — 시뮬레이션 가정을 고쳐야 해요";
      const max = Math.max(...cmp.rows.flatMap((r) => [r.actual_norm, r.predicted_norm]), 0.01);
      const gapText = (g) => Math.abs(g) < 0.02 ? "비슷" : `예측이 ${Math.round(Math.abs(g) * 100)}%p ${g > 0 ? "많음" : "적음"}`;
      const pair = (label, v, cls) => h("div", { class: `ins-bar ins-cmp-bar ${cls}` }, h("span", { class: "t-tiny" }, label),
        h("span", { class: "ins-bar-track" }, h("span", { style: { width: pct(v / max) } })), h("span", { class: "num t-tiny" }, pct(v)));
      inner = h("div", { class: "ins-cmp" },
        h("dl", { class: "ins-cmp-kpis" },
          h("div", {}, h("dt", { class: "t-tiny" }, "붐비는 순서 일치도 (1에 가까울수록 일치)"), h("dd", { class: "num" }, rho == null ? "—" : rho.toFixed(2)), h("dd", { class: "t-tiny" }, verdict)),
          h("div", {}, h("dt", { class: "t-tiny" }, `가장 많이 지나간 ${cmp.top_hit.k}곳`), h("dd", { class: "num" }, `${cmp.top_hit.hit} / ${cmp.top_hit.k}`), h("dd", { class: "t-tiny" }, "실측과 예측에서 겹친 매대 수")),
          h("div", {}, h("dt", { class: "t-tiny" }, "견준 동선"), h("dd", { class: "num" }, `${cmp.tracks_used} : ${cmp.sim_paths}`), h("dd", { class: "t-tiny" }, `영상 동선 : 시뮬레이션 궤적 (방문자 ${cmp.visitor_count}명 중)`)),
        ),
        h("ul", { class: "ins-cmp-rows" }, ...cmp.rows.slice(0, 8).map((r) => h("li", {},
          h("div", { class: "ins-cmp-name" }, h("b", {}, r.label), h("span", { class: `t-tiny ins-cmp-gap${Math.abs(r.gap) >= 0.1 ? " is-big" : ""}` }, gapText(r.gap))),
          pair("실측", r.actual_norm, "is-actual"), pair("예측", r.predicted_norm, "is-predicted")))),
        h("p", { class: "t-tiny ins-note" }, `막대는 매대들 사이의 몫(합 100%)이에요. 영상 동선은 매대에 가려 끊긴 짧은 조각이라 절대 비율이 낮게 나오기 때문에, 비율 대신 몫과 순서로 견줘요. 차이가 큰 매대는 시뮬레이션의 관심도·머무는 시간 가정을 고칠 곳이에요.${cmp.rows.length > 8 ? ` 차이가 큰 8곳만 보여요 (전체 ${cmp.rows.length}곳).` : ""}`),
      );
    }
    return h("section", { class: "panel ins-section ins-cmp-panel" }, head, inner);
  }

  function productsPanel() {
    // 치는 동안에는 저장만 한다 — 다시 계산하면 화면을 새로 그려서 입력 중인 칸(한글 조합 포함)이 끊긴다.
    // 칸을 벗어나거나(change) 성격을 바꿀 때 다시 계산한다.
    const keep = () => storage.set("insightProducts", products);
    const save = () => { keep(); rerunSoon(); };
    const list = h("ul", { class: "ins-products" }, ...products.map((p, i) => h("li", {},
      h("input", { class: "input", value: p.name, "aria-label": `상품 ${i + 1} 이름`, placeholder: "상품 이름", oninput: (e) => { p.name = e.target.value; keep(); }, onchange: save }),
      h("select", { class: "select", "aria-label": `상품 ${i + 1} 성격`, onchange: (e) => { p.role = e.target.value; save(); } },
        ...ROLE_OPTIONS.map(([v, label]) => h("option", { value: v, selected: v === p.role }, label))),
      h("button", { class: "btn btn-ghost btn-sm", "aria-label": `상품 ${i + 1} 빼기`, onclick: () => { products.splice(i, 1); save(); render(); } }, icon("x", 14)),
    )));
    return h("section", { class: "panel ins-section" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "놓을 상품"), h("span", { class: "t-tiny" }, "성격에 맞는 자리에 나눠 놓아요")),
      products.length ? list : h("p", { class: "t-small" }, "팝업에서 팔 상품을 넣으면 매대마다 어떤 상품을 둘지 골라 드려요."),
      h("button", { class: "btn btn-secondary btn-sm", onclick: () => { products.push({ name: "", role: "hero" }); storage.set("insightProducts", products); render(); body.querySelector(".ins-products li:last-child input")?.focus(); } }, icon("plus", 14), "상품 추가"),
    );
  }

  load();
  // 다른 곳(시연 준비)에서 같은 영상·배치로 견준 결과가 오면 바로 보여 준다.
  const off = on((topic, p) => {
    if (topic !== "track-compare" || !track || p.trackId !== track.id || p.slot !== slot || cmp?.loading) return;
    cmp = store.seller.trackCompares[p.key];
    if (mode === "result") render();
  });
  return () => { alive = false; clearTimeout(runTimer); off(); };
}
