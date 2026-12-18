// 판매자 대시보드 — 공간 미리보기 + 방문자 시뮬레이션 조작.
// 왼쪽: 프로젝트·진행 상태·최근 작업 / 가운데: 3D 공간 + 타임라인 / 오른쪽: 결과·설정.
// 장면, 지표, 타임라인은 모두 같은 시간 t(초)를 기준으로 갱신된다.

import { ARRIVAL_OPTIONS, PERSONAS, PROJECT, daysBetween, TODAY } from "./data.js";
import { THREE, addStudioLights, buildStore, createStage, storeView } from "./miniature.js";
import { buildNav, levelOf, simulate } from "./sim.js";
import { createHeatOverlay, createVisitors, metricsAt } from "./simview.js";
import { distToRect } from "./geometry.js";
import { resultStatus, settingsKey, store, on, runServerSim } from "./store.js";
import { serverResultSection } from "./serverpanel.js";
import { $, badge, copyText, emptyState, fmtClock, fmtDur, fmtNum, h, icon, reducedMotion, relTime, segmented, toast } from "./ui.js";

const SPEEDS = [
  { value: 1, label: "1×" },
  { value: 2, label: "2×" },
  { value: 4, label: "4×" },
  { value: 8, label: "8×" },
];
const SIM_SEC_PER_SEC = 15; // 1× = 실제 1초에 시뮬레이션 15초
const LAYERS = [
  { key: "visitors", label: "방문자", icon: "person" },
  { key: "flow", label: "동선", icon: "flow" },
  { key: "heat", label: "혼잡도", icon: "heat" },
  { key: "dwell", label: "체류 시간", icon: "clock" },
  { key: "names", label: "구역 이름", icon: "pin" },
];
// 이름표가 겹치면 덜 중요한 쪽을 숨긴다 (LabelLayer.cull). 10 이상은 항상 보인다.
const LABEL_PRIORITY = { entrance: 4, exit: 4, counter: 3, experience: 3, photo: 3 };
const LABEL_ALWAYS = 12;

export function mount(root, params = {}) {
  const S = store.seller;
  if (params.layout && S.layouts[params.layout]) S.activeLayout = params.layout;

  const ui = {
    playing: false,
    t: 0,
    speed: 4,
    layers: { visitors: true, flow: false, heat: true, dwell: false, names: true },
    tab: "result",
    running: null, // { id, progress }
  };
  let model = null, heat = null, visitors = null, flow = null;
  let lastFrame = -1, lastPanelUpdate = 0;
  const cleanups = [];

  // ── 레이아웃 뼈대 ──
  const left = h("aside", { class: "sd-left", "aria-label": "프로젝트" });
  const stageEl = h("div", { class: "stage sd-stage", "aria-label": "공간 미리보기. 드래그해서 돌리고, 스크롤로 확대합니다." });
  const stageTop = h("div", { class: "sd-stage-top" });
  const stageNotes = h("div", { class: "sd-stage-notes" });
  const stageOverlay = h("div", { class: "sd-stage-overlay", hidden: true });
  const legend = h("div", { class: "sd-legend" });
  const timeline = h("div", { class: "sd-timeline", role: "group", "aria-label": "시뮬레이션 재생" });
  const center = h("section", { class: "sd-center" }, h("div", { class: "sd-stage-wrap" }, stageEl, stageTop, stageNotes, legend, stageOverlay), timeline);
  const right = h("aside", { class: "sd-right", "aria-label": "시뮬레이션 결과와 설정" });
  root.append(h("div", { class: "sd" }, left, center, right));

  // ── 3D 무대 ──
  const L0 = S.layouts[S.activeLayout];
  const view0 = storeView(L0.width, L0.height);
  const stage = createStage(stageEl, { fov: 30, position: view0.position, target: view0.target, minDistance: view0.distance * 0.45, maxDistance: view0.distance * 1.6, minPolar: 0.3, maxPolar: 1.25, parallax: 0 });
  addStudioLights(stage.scene, Math.max(L0.width, L0.height) * 1.1);
  stage.labels.cull = true; // 겹치는 구역 이름표는 숨긴다 — 대기가 생긴 구역은 우선순위를 올려 항상 보이게
  stage.frameHooks.add(onFrame);
  stage.start();

  function buildScene() {
    for (const layer of [heat, visitors, flow]) layer?.dispose();
    heat = visitors = flow = null;
    if (model) { stage.scene.remove(model.root); disposeTree(model.root); }
    stage.labels.clear();
    const L = S.layouts[S.activeLayout];
    model = buildStore(L, { floorImage: S.floorImages[S.activeLayout]?.url });
    stage.scene.add(model.root);
    const r = currentResult();
    if (r?.ok) {
      heat = createHeatOverlay(model, r);
      visitors = createVisitors(model, r);
      flow = createFlow(model, r);
      addZoneLabels(L, r);
      ui.t = Math.min(ui.t, r.duration);
    } else {
      addZoneLabels(L, null);
    }
    applyLayers();
    lastFrame = -1;
    renderAll();
  }

  const currentResult = () => S.results[S.activeLayout]?.result || null;

  // 구역 라벨: 이름 + (체류 레이어) 평균 체류 + 대기 경고. 색이 아니라 아이콘·글자로 상태를 알린다.
  const zoneLabels = new Map();
  let peakLabel = null, outsideLabel = null;
  function addZoneLabels(L, r) {
    zoneLabels.clear();
    for (const e of L.elements) {
      if (e.kind === "fixture") continue;
      const el = h("button", { class: `zl zl-${e.kind}`, type: "button", onclick: () => focusOn(e.x, e.y) },
        h("span", { class: "zl-name" }, e.label),
        h("span", { class: "zl-dwell", hidden: true }),
        h("span", { class: "zl-queue", hidden: true }),
      );
      const height = e.kind === "photo" ? 2.6 : e.kind === "experience" ? 1.3 : e.kind === "counter" ? 1.35 : 0.6;
      el.hidden = !ui.layers.names;
      el._base = LABEL_PRIORITY[e.kind] || 1;
      stage.labels.add(e.id, el, model.toWorld(e.x, e.y, height), { priority: el._base });
      zoneLabels.set(e.id, el);
    }
    if (r) {
      peakLabel = h("div", { class: "hot-marker", role: "note" });
      const anchor = new THREE.Vector3();
      stage.labels.add("__peak", peakLabel, () => anchor, { priority: 10 });
      peakLabel._anchor = anchor;
      const ent = L.elements.find((e) => e.kind === "entrance");
      outsideLabel = h("div", { class: "hot-marker hot-outside", role: "note" });
      if (ent) stage.labels.add("__outside", outsideLabel, model.toWorld(ent.x, ent.y + 0.6, 0.4), { priority: 10 });
    }
  }

  function applyLayers() {
    if (heat) heat.visible = ui.layers.heat;
    if (visitors) visitors.visible = ui.layers.visitors;
    if (flow) flow.visible = ui.layers.flow;
    stageEl.classList.toggle("show-dwell", ui.layers.dwell);
    for (const el of zoneLabels.values()) el.hidden = !ui.layers.names;
    stage.labels.remeasure();
    renderLegend();
  }

  function focusOn(x, y) {
    if (!model) return;
    const p = model.toWorld(x, y, 0.4);
    stage.flyTo([p.x, p.y, p.z], null, 420);
  }

  // ── 매 프레임 ──
  function onFrame(dt) {
    const r = currentResult();
    if (!r?.ok) return;
    if (ui.playing) {
      ui.t += dt * ui.speed * SIM_SEC_PER_SEC;
      if (ui.t >= r.duration) { ui.t = r.duration; ui.playing = false; renderTimeline(); }
    }
    visitors?.update(ui.t);
    flow?.update(ui.t);
    const f = Math.round(ui.t / r.rec);
    if (f !== lastFrame) {
      lastFrame = f;
      heat?.update(f);
      updateMarkers(r, f);
    }
    const now = performance.now();
    if (now - lastPanelUpdate > 120) { lastPanelUpdate = now; updateLive(r); }
  }

  function updateMarkers(r, f) {
    const m = metricsAt(r, f);
    for (const z of m.zones) {
      const el = zoneLabels.get(z.id);
      if (!el) continue;
      const dw = el.querySelector(".zl-dwell"), q = el.querySelector(".zl-queue");
      dw.hidden = !ui.layers.dwell || !z.visits;
      if (!dw.hidden) dw.replaceChildren(icon("clock", 12), `평균 ${fmtDur(z.avgDwell)} · ${z.visits}명`);
      q.hidden = z.queue < 4;
      if (!q.hidden) q.replaceChildren(icon("warning", 12), `대기 ${z.queue}명`);
      el.classList.toggle("has-queue", !q.hidden);
      stage.labels.setPriority(z.id, q.hidden ? el._base : LABEL_ALWAYS);
    }
    if (peakLabel) {
      const show = m.level.key === "high" || m.level.key === "very";
      peakLabel.hidden = !show;
      if (show) {
        peakLabel._anchor.copy(model.toWorld(m.peakAt[0], m.peakAt[1], 0.2));
        peakLabel.className = `hot-marker level-${m.level.key}`;
        peakLabel.replaceChildren(icon(m.level.icon, 14), `${m.level.label} · ${m.peak.toFixed(1)}명/㎡`);
      }
    }
    if (outsideLabel) {
      outsideLabel.hidden = m.outside < 1;
      if (!outsideLabel.hidden) outsideLabel.replaceChildren(icon("users", 14), `입장 대기 ${m.outside}명`);
    }
    stage.labels.remeasure();
  }

  // ── 왼쪽: 프로젝트 / 진행 / 최근 ──
  function renderLeft() {
    const dday = daysBetween(TODAY, PROJECT.openDate);
    const AL = S.layouts[S.activeLayout]; // 크기는 고정값이 아니라 지금 보는 배치안 도면에서
    const steps = [
      { key: "space", label: "공간 등록", desc: `${AL.width} × ${AL.height}m 도면`, href: "#/seller/editor?upload=1" },
      { key: "layout", label: "배치 편집", desc: "A안 · B안 2개", href: "#/seller/editor" },
      { key: "simulate", label: "시뮬레이션", desc: simDesc(), href: null },
      { key: "compare", label: "배치 비교", desc: "A안 vs B안", href: "#/seller/compare" },
    ];
    const done = (k) => (k === "simulate" ? Object.keys(S.results).length > 0 : k === "compare" ? S.progress.compare : S.progress[k]);
    const currentIdx = steps.findIndex((s) => !done(s.key));
    const next = nextAction();
    left.replaceChildren(
      h("div", { class: "sd-project" },
        h("p", { class: "t-overline" }, "준비 중인 팝업"),
        h("h1", { class: "t-title" }, PROJECT.name),
        h("p", { class: "t-small sd-place" }, icon("pin", 14), PROJECT.place),
        h("div", { class: "sd-facts" },
          h("span", {}, `${AL.width} × ${AL.height}m`),
          h("span", {}, `${Math.round(AL.width * AL.height)}㎡`),
          h("span", {}, `오픈 D-${dday}`),
        ),
      ),
      h("div", { class: "sd-block" },
        h("h2", { class: "sd-block-title" }, "진행 상태"),
        h("ol", { class: "steps" }, steps.map((s, i) => {
          const state = done(s.key) ? "done" : i === currentIdx ? "current" : "todo";
          const inner = [
            h("span", { class: "step-dot" }, state === "done" ? icon("check", 12) : String(i + 1)),
            h("span", { class: "step-text" }, h("span", { class: "step-label" }, s.label), h("span", { class: "step-desc" }, s.desc)),
            h("span", { class: "sr-only" }, state === "done" ? "완료" : state === "current" ? "진행 중" : "대기"),
          ];
          return h("li", { class: `step step-${state}` }, s.href ? h("a", { href: s.href }, inner) : h("div", {}, inner));
        })),
      ),
      h("div", { class: "sd-next" },
        h("p", { class: "t-overline" }, "다음에 할 일"),
        h("p", { class: "sd-next-text" }, next.text),
        h("button", { class: "btn btn-secondary btn-sm", onclick: next.run }, next.label, icon("arrow-right", 14)),
      ),
      h("div", { class: "sd-block" },
        h("h2", { class: "sd-block-title" }, "배치안"),
        h("ul", { class: "recent" }, Object.values(S.layouts).map((L) => {
          const st = resultStatus(L.id);
          const r = S.results[L.id]?.result;
          const active = L.id === S.activeLayout;
          return h("li", {},
            h("button", { class: `recent-item${active ? " is-active" : ""}`, "aria-pressed": String(active), onclick: () => switchLayout(L.id) },
              h("span", { class: "recent-main" },
                h("span", { class: "recent-name" }, L.name),
                h("span", { class: "recent-meta" }, `수정 ${relTime(L.updatedAt)} · 요소 ${L.elements.length}개`),
                r?.ok ? h("span", { class: "recent-meta" }, `${fmtNum(r.summary.visitors)}명 · 입구 주변 ${levelOf(r.summary.entrancePeak).label}`) : null,
              ),
              st === "fresh" ? badge("결과 있음", "sage", "check") : st === "stale" ? badge("다시 실행 필요", "warn", "restart") : badge("미실행", "outline"),
            ),
          );
        })),
        h("a", { class: "sd-link", href: "#/seller/editor" }, icon("edit", 14), "배치 편집에서 열기"),
      ),
    );
  }

  function simDesc() {
    const n = Object.keys(S.results).length;
    return n ? `${n}개 배치안 결과` : "아직 실행 전";
  }

  function nextAction() {
    if (ui.running) return { text: "시뮬레이션을 계산하고 있어요.", label: "진행 상황 보기", run: () => setTab("result") };
    const missing = Object.keys(S.layouts).find((id) => resultStatus(id) !== "fresh");
    if (missing && missing !== S.activeLayout && resultStatus(S.activeLayout) === "fresh") {
      return { text: `${S.layouts[missing].name}도 같은 조건으로 돌려 두 배치안을 비교해 보세요.`, label: `${missing}안 실행`, run: () => { switchLayout(missing); runSim(); } };
    }
    if (resultStatus(S.activeLayout) !== "fresh") return { text: "지금 배치와 설정으로 방문자 동선을 확인해 보세요.", label: "시뮬레이션 실행", run: runSim };
    return { text: "두 배치안 결과가 준비됐어요. 어느 쪽이 덜 붐비는지 비교해 보세요.", label: "배치 비교", run: () => { location.hash = "#/seller/compare"; } };
  }

  function switchLayout(id) {
    if (id === S.activeLayout) return;
    S.activeLayout = id;
    ui.playing = false;
    ui.t = 0;
    buildScene();
  }

  // ── 가운데 상단: 배치안 전환 + 주요 행동 ──
  function renderStageTop() {
    const st = resultStatus(S.activeLayout);
    stageTop.replaceChildren(
      h("div", { class: "sd-stage-left" },
        segmented(Object.values(S.layouts).map((L) => ({ value: L.id, label: `${L.id}안` })), S.activeLayout, switchLayout, { label: "배치안 선택", size: "sm" }),
        h("span", { class: "sd-layout-name" }, S.layouts[S.activeLayout].name.split("·")[1]?.trim() || ""),
      ),
      h("div", { class: "sd-actions" },
        h("a", { class: "btn btn-secondary btn-sm", href: "#/seller/editor?upload=1" }, icon("upload", 15), h("span", {}, "배치도 업로드")),
        h("a", { class: "btn btn-secondary btn-sm", href: "#/seller/scan" }, icon("scan", 15), h("span", {}, "동선 스캔")),
        h("button", { class: "btn btn-primary btn-sm", onclick: runSim, disabled: !!ui.running }, icon("run", 15), h("span", {}, st === "stale" ? "다시 실행" : "시뮬레이션 실행")),
      ),
    );
    const notes = [];
    const r = currentResult();
    if (r?.ok) notes.push(h("span", { class: "note-chip note-predict" }, icon("sparkle", 13), "시뮬레이션 예상치"));
    if (st === "stale" && !ui.running) {
      notes.push(h("div", { class: "note-stale", role: "status" },
        icon("restart", 14),
        h("span", {}, "설정이나 배치가 바뀌어 결과가 오래됐어요."),
        h("button", { class: "btn btn-sm btn-ghost", onclick: runSim }, "다시 실행"),
      ));
    }
    stageNotes.replaceChildren(...notes);
  }

  function renderLegend() {
    const parts = [];
    if (currentResult()?.ok && ui.layers.heat) {
      parts.push(h("div", { class: "heat-legend", "aria-label": "혼잡도 범례" },
        h("span", { class: "t-tiny" }, "혼잡도 (명/㎡)"),
        ...[["--heat-1", "여유 <0.75"], ["--heat-2", "보통"], ["--heat-3", "혼잡 1.5+"], ["--heat-4", "매우 혼잡 2.5+"]].map(([c, t]) => h("span", { class: "sw" }, h("i", { style: { background: `var(${c})` } }), t)),
      ));
    }
    if (currentResult()?.ok && ui.layers.visitors) {
      parts.push(h("div", { class: "heat-legend", "aria-label": "방문객 유형 범례" },
        ...Object.values(PERSONAS).map((p) => h("span", { class: "sw" }, h("i", { style: { background: p.color, borderRadius: "50%", width: "8px", height: "8px" } }), p.label)),
        h("span", { class: "sw" }, h("i", { class: "queue-swatch" }), "줄 서는 중"),
      ));
    }
    legend.replaceChildren(...parts);
  }

  // ── 타임라인 ──
  let scrub, clockEl, sparkCanvas;
  function renderTimeline() {
    const r = currentResult();
    if (!r?.ok) {
      timeline.replaceChildren(h("div", { class: "tl-empty" }, icon("clock", 16), h("span", {}, ui.running ? "결과를 계산하는 중이에요…" : "시뮬레이션을 실행하면 시간대별로 재생할 수 있어요.")));
      timeline.classList.add("is-empty");
      return;
    }
    timeline.classList.remove("is-empty");
    const playBtn = h("button", { class: "tl-play", "aria-label": ui.playing ? "일시정지" : ui.t >= r.duration ? "처음부터 재생" : "재생", onclick: togglePlay }, icon(ui.playing ? "pause" : "play", 18));
    const restart = h("button", { class: "icon-btn", "aria-label": "처음으로", title: "처음으로", onclick: () => { ui.t = 0; lastFrame = -1; syncScrub(); } }, icon("restart", 17));
    scrub = h("input", { type: "range", class: "tl-range", min: 0, max: r.duration, step: r.rec, value: ui.t, "aria-label": "재생 위치",
      oninput: (e) => { ui.t = +e.target.value; lastFrame = -1; syncScrub(false); } });
    clockEl = h("div", { class: "tl-clock num", "aria-live": "off" });
    sparkCanvas = h("canvas", { class: "tl-spark", "aria-hidden": "true" });
    const peakMarks = h("div", { class: "tl-marks" },
      markAt(r, r.summary.peakInsideFrame, "최대 인원", "users"),
      r.summary.entrancePeak > 0 ? markAt(r, r.summary.entrancePeakFrame, "입구 혼잡 최대", "warning") : null,
    );
    const speedSeg = segmented(SPEEDS, ui.speed, (v) => { ui.speed = v; }, { label: "재생 속도", size: "sm" });
    const layerBtns = h("div", { class: "tl-layers", role: "group", "aria-label": "레이어" },
      h("span", { class: "t-tiny tl-layers-label" }, icon("layers", 14), "레이어"),
      LAYERS.map((l) => h("button", { class: "chip", "aria-pressed": String(ui.layers[l.key]), onclick: (e) => {
        ui.layers[l.key] = !ui.layers[l.key];
        e.currentTarget.setAttribute("aria-pressed", String(ui.layers[l.key]));
        applyLayers();
        lastFrame = -1;
      } }, h("span", { class: "chip-check" }, icon("check", 12)), icon(l.icon, 14), l.label)),
    );
    timeline.replaceChildren(
      h("div", { class: "tl-row" },
        h("div", { class: "tl-buttons" }, playBtn, restart),
        h("div", { class: "tl-track" }, sparkCanvas, scrub, peakMarks, h("div", { class: "tl-ticks t-tiny" },
          ...[0, 0.25, 0.5, 0.75, 1].map((k) => h("span", { style: { left: `${k * 100}%` } }, fmtClock(PROJECT.openHour, r.duration * k))))),
        clockEl,
      ),
      h("div", { class: "tl-row tl-row-2" }, h("div", { class: "tl-speed" }, h("span", { class: "t-tiny" }, "속도"), speedSeg), layerBtns),
    );
    requestAnimationFrame(() => drawSpark(r));
    syncScrub();
  }

  function markAt(r, frame, label, ic) {
    const t = frame * r.rec;
    return h("button", { class: "tl-mark", style: { left: `${(t / r.duration) * 100}%` }, title: `${label} · ${fmtClock(PROJECT.openHour, t)}`, "aria-label": `${label} 시점으로 이동 (${fmtClock(PROJECT.openHour, t)})`, onclick: () => jumpTo(t) }, icon(ic, 12));
  }

  function jumpTo(t) {
    ui.t = t;
    ui.playing = false;
    lastFrame = -1;
    renderTimeline();
  }

  function drawSpark(r) {
    if (!sparkCanvas?.isConnected) return;
    const w = sparkCanvas.clientWidth, hh = sparkCanvas.clientHeight;
    const dpr = Math.min(2, devicePixelRatio);
    sparkCanvas.width = w * dpr; sparkCanvas.height = hh * dpr;
    const ctx = sparkCanvas.getContext("2d");
    ctx.scale(dpr, dpr);
    const max = Math.max(1, ...r.inside);
    ctx.beginPath();
    ctx.moveTo(0, hh);
    r.inside.forEach((v, i) => ctx.lineTo((i / (r.frames - 1)) * w, hh - (v / max) * (hh - 3)));
    ctx.lineTo(w, hh);
    ctx.closePath();
    ctx.fillStyle = "rgba(35,38,44,0.07)";
    ctx.fill();
    ctx.beginPath();
    r.inside.forEach((v, i) => { const x = (i / (r.frames - 1)) * w, y = hh - (v / max) * (hh - 3); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.strokeStyle = "rgba(35,38,44,0.35)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function syncScrub(setValue = true) {
    const r = currentResult();
    if (!r?.ok || !scrub) return;
    if (setValue) scrub.value = ui.t;
    scrub.style.setProperty("--fill", `${(ui.t / r.duration) * 100}%`);
    const clock = fmtClock(PROJECT.openHour, ui.t);
    clockEl.replaceChildren(h("strong", {}, clock), h("span", {}, `${Math.floor(ui.t / 60)}분 경과`));
    scrub.setAttribute("aria-valuetext", `${clock}, ${Math.floor(ui.t / 60)}분 경과`);
  }

  function togglePlay() {
    const r = currentResult();
    if (!r?.ok) return;
    if (!ui.playing && ui.t >= r.duration) ui.t = 0;
    ui.playing = !ui.playing;
    renderTimeline();
  }

  // ── 오른쪽 패널 ──
  const tabs = h("div", { class: "sd-tabs", role: "tablist", "aria-label": "패널" });
  const panelBody = h("div", { class: "sd-panel-body" });
  right.append(tabs, panelBody);
  let live = {};

  function setTab(tab) { ui.tab = tab; renderRight(); }

  function renderRight() {
    tabs.replaceChildren(...[["result", "결과"], ["settings", "설정"]].map(([k, label]) => h("button", { role: "tab", class: "sd-tab", "aria-selected": String(ui.tab === k), onclick: () => setTab(k) }, label,
      k === "settings" && resultStatus(S.activeLayout) === "stale" ? h("span", { class: "tab-dot", title: "결과와 다른 설정" }) : null)));
    panelBody.replaceChildren(ui.tab === "settings" ? renderSettings() : renderResult());
    lastPanelUpdate = 0;
  }

  function renderResult() {
    const r = currentResult();
    if (ui.running && ui.running.id === S.activeLayout) {
      return h("div", { class: "section" },
        h("div", { class: "running" }, h("div", { class: "spinner" }), h("div", {}, h("p", { class: "t-h3" }, "방문자 동선을 계산하고 있어요"), h("p", { class: "t-small run-pct num" }, "0%"))),
        h("div", { class: "progress", style: { marginTop: "12px" } }, h("span", { class: "run-bar", style: { width: "0%" } })),
      );
    }
    if (!r) {
      return h("div", { class: "section" }, emptyState({ icon: "run", title: "아직 결과가 없어요", body: "설정을 확인하고 시뮬레이션을 실행하면 방문자 움직임과 혼잡 구간이 여기에 나타나요.", action: { label: "설정 보기", onClick: () => setTab("settings") } }));
    }
    if (!r.ok) return renderFailure(r);
    const sm = r.summary;
    live = {
      inside: h("strong", { class: "metric-num num" }),
      outside: h("span", { class: "t-small" }),
      level: h("div", { class: "metric-level" }),
      queue: h("strong", { class: "metric-num num" }),
      queueList: h("ul", { class: "q-list" }),
      zones: h("tbody", {}),
      time: h("span", { class: "t-tiny num" }),
    };
    const ent = levelOf(sm.entrancePeak);
    const worstQ = [...sm.zones].sort((a, b) => b.peakQueue - a.peakQueue)[0];
    const peakLv = levelOf(sm.peak.density);
    const kpi = (label, value, unit, sub) => h("div", { class: "sd-kpi" }, h("dt", {}, label), h("dd", {}, h("b", { class: "num" }, value), unit ? h("small", {}, unit) : null), sub ? h("span", { class: "sd-kpi-sub" }, sub) : null);
    return h("div", {},
      h("div", { class: "section sd-kpis-wrap" },
        h("dl", { class: "sd-kpis", "aria-label": "핵심 수치" },
          kpi("방문자 수", fmtNum(sm.visitors), "명"),
          kpi("평균 체류 시간", fmtDur(sm.avgStay)),
          kpi("대기 포기", fmtNum(sm.totalAbandon), "건"),
          kpi("가장 붐빈 곳", sm.peak.density.toFixed(1), "명/㎡", peakLv.label),
        ),
        h("button", { class: "btn btn-secondary btn-sm sd-copy", onclick: () => copyText(clientSummary(r), "요약을 복사했어요") }, icon("copy", 15), "광고주에게 보낼 요약 복사"),
      ),
      h("div", { class: "section sd-predict-head" },
        h("div", { class: "row-between" }, h("span", { class: "badge badge-accent" }, icon("sparkle", 13), "시뮬레이션 예상치"), live.time),
        h("div", { class: "observed" },
          h("span", { class: "obs-key" }, h("i", { class: "obs-line obs-pred" }), "예측"),
          h("span", { class: "obs-key is-off" }, h("i", { class: "obs-line obs-real" }), "실측 · 데이터 없음"),
          h("button", { class: "icon-btn obs-info", "aria-label": "실측 데이터 안내", title: "실측 데이터 안내", onclick: () => toast("행사 당일 CCTV 집계(/detections)가 연결되면 같은 타임라인에 실측을 겹쳐 보여드려요.", { duration: 4200 }) }, icon("info", 15)),
        ),
      ),
      h("div", { class: "section" },
        h("p", { class: "t-overline" }, "이 시점"),
        h("div", { class: "metrics" },
          h("div", { class: "metric" }, h("span", { class: "metric-label" }, icon("users", 14), "공간 안"), h("div", {}, live.inside, h("span", { class: "metric-unit" }, "명")), live.outside),
          h("div", { class: "metric" }, h("span", { class: "metric-label" }, icon("heat", 14), "가장 붐비는 곳"), live.level),
          h("div", { class: "metric" }, h("span", { class: "metric-label" }, icon("warning", 14), "줄 선 사람"), h("div", {}, live.queue, h("span", { class: "metric-unit" }, "명")), live.queueList),
        ),
      ),
      h("div", { class: "section" },
        h("div", { class: "section-head" }, h("h3", { class: "t-h3" }, "전체 결과에서 눈여겨볼 시점"), h("span", { class: "t-tiny" }, "누르면 그 시점으로 이동")),
        h("ul", { class: "moments" },
          moment(`입구 주변 ${ent.label}`, `반경 3m 평균 ${sm.entrancePeak.toFixed(2)}명/㎡`, sm.entrancePeakFrame * r.rec, ent.icon, `level-${ent.key}`),
          moment(`최대 ${fmtNum(sm.peakInside)}명 동시 체류`, `면적당 ${(sm.peakInside / (S.layouts[S.activeLayout].width * S.layouts[S.activeLayout].height)).toFixed(2)}명/㎡`, sm.peakInsideFrame * r.rec, "users"),
          worstQ?.peakQueue ? moment(`${worstQ.label} 대기 최대 ${worstQ.peakQueue}명`, `대기 포기 ${worstQ.abandons}건`, worstQ.peakQueueFrame * r.rec, "warning") : null,
          sm.peakOutside ? moment(`입장 대기 최대 ${sm.peakOutside}명`, "입구 안쪽이 꽉 차서 밖에서 기다림", sm.peakOutsideFrame * r.rec, "door-in") : null,
        ),
      ),
      h("div", { class: "section" },
        h("div", { class: "section-head" }, h("h3", { class: "t-h3" }, "구역별 (이 시점까지 누적)"), null),
        h("table", { class: "ztable" }, h("thead", {}, h("tr", {}, h("th", {}, "구역"), h("th", {}, "방문"), h("th", {}, "평균 체류"))), live.zones),
      ),
      serverResultSection(S.activeLayout),
      h("div", { class: "section" },
        h("p", { class: "t-small" }, "방문객 유형별 행동값(체류·인내 시간)은 실측 근거가 아직 없는 추정치예요. 배치안끼리 상대 비교하는 용도로 보세요."),
      ),
    );
  }

  // 광고주에게 그대로 보낼 수 있는 글 요약 — 결과 패널에 보이는 수치만 쓴다.
  function clientSummary(r) {
    const sm = r.summary, L = S.layouts[S.activeLayout];
    const ent = levelOf(sm.entrancePeak), peakLv = levelOf(sm.peak.density);
    const worstQ = [...sm.zones].sort((a, b) => b.peakQueue - a.peakQueue)[0];
    return [
      `[${PROJECT.name}] ${L.name} 시뮬레이션 결과 요약`,
      `- 방문자 ${fmtNum(sm.visitors)}명이 평균 ${fmtDur(sm.avgStay)} 머물렀고, 가장 많을 때 ${fmtNum(sm.peakInside)}명이 함께 있었어요.`,
      `- 가장 붐빈 곳은 ${sm.peak.density.toFixed(1)}명/㎡(${peakLv.label}), 입구 주변은 최대 ${sm.entrancePeak.toFixed(2)}명/㎡(${ent.label})였어요.`,
      worstQ?.peakQueue ? `- 줄이 가장 길었던 곳은 ${worstQ.label}(최대 ${worstQ.peakQueue}명)이고, 기다리다 포기한 경우는 전체 ${fmtNum(sm.totalAbandon)}건이에요.` : `- 기다리다 포기한 경우는 전체 ${fmtNum(sm.totalAbandon)}건이에요.`,
      sm.peakOutside ? `- 입구 안쪽이 차서 밖에서 기다린 인원은 최대 ${sm.peakOutside}명이에요.` : null,
      "※ 실측이 아닌 시뮬레이션 예상치입니다. 배치안끼리 비교하는 용도로 봐 주세요.",
    ].filter(Boolean).join("\n");
  }

  function moment(title, sub, t, ic, cls = "") {
    return h("li", {}, h("button", { class: "moment", onclick: () => jumpTo(t) },
      h("span", { class: `moment-icon ${cls}` }, icon(ic, 15)),
      h("span", { class: "moment-text" }, h("span", { class: "moment-title" }, title), h("span", { class: "moment-sub" }, sub)),
      h("span", { class: "moment-time num" }, fmtClock(PROJECT.openHour, t)),
    ));
  }

  function renderFailure(r) {
    return h("div", { class: "section" },
      h("div", { class: "alert alert-danger", role: "alert" }, icon("warning", 16), h("div", {},
        h("b", {}, "이 배치로는 시뮬레이션을 할 수 없어요"),
        h("ul", { class: "fail-list" }, r.problems.map((p) => h("li", {}, p.text))),
      )),
      h("p", { class: "t-small", style: { margin: "12px 0" } }, "입구와 출구가 있고, 방문자가 지나갈 통로(폭 0.5m 이상)가 이어져 있어야 계산할 수 있어요."),
      h("a", { class: "btn btn-secondary btn-sm", href: `#/seller/editor?layout=${S.activeLayout}` }, icon("edit", 14), "배치 편집에서 고치기"),
    );
  }

  function updateLive(r) {
    if (!live.inside?.isConnected) return;
    const m = metricsAt(r, ui.t / r.rec);
    live.time.textContent = fmtClock(PROJECT.openHour, ui.t);
    live.inside.textContent = fmtNum(m.inside);
    live.outside.textContent = m.outside ? `입장 대기 ${m.outside}명` : "입장 대기 없음";
    const near = nearestZone(m.peakAt[0], m.peakAt[1]);
    live.level.replaceChildren(
      h("span", { class: `level level-${m.level.key}` }, icon(m.level.icon, 15), m.level.label),
      h("span", { class: "t-small" }, m.peak ? `${near ? `${near} 근처 · ` : ""}${m.peak.toFixed(1)}명/㎡` : "아직 방문자가 없어요"),
    );
    live.queue.textContent = fmtNum(m.queued);
    const qs = m.zones.filter((z) => z.queue > 0).sort((a, b) => b.queue - a.queue).slice(0, 3);
    const maxQ = Math.max(1, ...qs.map((z) => z.queue));
    live.queueList.replaceChildren(...qs.map((z) => h("li", {},
      h("button", { class: "q-row", onclick: () => focusOn(z.x, z.y), "aria-label": `${z.label} 대기 ${z.queue}명, 위치 보기` },
        h("span", { class: "q-name" }, z.label),
        h("span", { class: "q-bar" }, h("i", { style: { width: `${(z.queue / maxQ) * 100}%` } })),
        h("span", { class: "q-num num" }, `${z.queue}명`)))));
    live.zones.replaceChildren(...m.zones.map((z) => h("tr", {},
      h("td", {}, h("button", { class: "linklike", onclick: () => focusOn(z.x, z.y) }, z.label)),
      h("td", { class: "num" }, `${z.visits}명`),
      h("td", { class: "num" }, z.visits ? fmtDur(z.avgDwell) : "–"))));
    syncScrub(!document.activeElement?.classList?.contains("tl-range"));
  }

  function nearestZone(x, y) {
    let best = null, bd = 2.5;
    for (const e of S.layouts[S.activeLayout].elements) {
      if (e.kind === "fixture") continue;
      const d = distToRect(x, y, e);
      if (d < bd) { bd = d; best = e.label; }
    }
    return best;
  }

  // ── 설정 ──
  function renderSettings() {
    const s = S.settings;
    const changed = () => { renderStageTop(); renderLeft(); tabs.querySelector(".tab-dot") || renderTabsOnly(); };
    const visitorsNum = h("input", { class: "input num", type: "number", min: 50, max: 1500, step: 10, value: s.visitors, "aria-label": "예상 방문자 수", style: { width: "96px" } });
    const visitorsRange = h("input", { type: "range", min: 50, max: 1500, step: 10, value: s.visitors, "aria-label": "예상 방문자 수 조절" });
    const setVisitors = (v, from) => {
      v = Math.max(50, Math.min(1500, Math.round(+v / 10) * 10 || 50));
      s.visitors = v;
      if (from !== visitorsNum) visitorsNum.value = v;
      if (from !== visitorsRange) visitorsRange.value = v;
      visitorsRange.style.setProperty("--fill", `${((v - 50) / 1450) * 100}%`);
      perHour.textContent = `${s.durationMin}분 동안 입장 · 시간당 약 ${fmtNum((v / s.durationMin) * 60)}명`;
      changed();
    };
    const perHour = h("span", { class: "field-hint" });
    visitorsNum.addEventListener("change", () => setVisitors(visitorsNum.value, visitorsNum));
    visitorsRange.addEventListener("input", () => setVisitors(visitorsRange.value, visitorsRange));

    const mixBar = h("div", { class: "mix-bar", "aria-hidden": "true" });
    const mixRows = h("div", { class: "mix-rows" });
    const renderMix = () => {
      const keys = Object.keys(PERSONAS);
      mixBar.replaceChildren(...keys.map((k) => h("i", { style: { width: `${s.mix[k]}%`, background: PERSONAS[k].color } })));
      for (const k of keys) {
        const row = mixRows.querySelector(`[data-k="${k}"]`);
        row.querySelector("input").value = s.mix[k];
        row.querySelector("input").style.setProperty("--fill", `${s.mix[k]}%`);
        row.querySelector(".mix-val").textContent = `${s.mix[k]}%`;
      }
    };
    for (const [k, p] of Object.entries(PERSONAS)) {
      const range = h("input", { type: "range", min: 0, max: 100, step: 5, value: s.mix[k], "aria-label": `${p.label} 비율` });
      range.addEventListener("input", () => { rebalance(s.mix, k, +range.value); renderMix(); changed(); });
      mixRows.append(h("div", { class: "mix-row", dataset: { k } },
        h("div", { class: "mix-head" }, h("span", { class: "mix-dot", style: { background: p.color } }), h("span", { class: "mix-name" }, p.label), h("span", { class: "mix-val num" })),
        range,
        h("p", { class: "field-hint" }, p.desc),
      ));
    }
    queueMicrotask(renderMix);
    queueMicrotask(() => setVisitors(s.visitors, null));

    const arrivalDesc = h("p", { class: "field-hint" }, ARRIVAL_OPTIONS.find((o) => o.value === s.arrival).desc);
    return h("div", {},
      h("div", { class: "section" },
        h("div", { class: "field" },
          h("label", { class: "field-label" }, "예상 방문자 수", h("span", { class: "field-hint" }, "명")),
          h("div", { class: "row-gap" }, visitorsRange, visitorsNum),
          perHour,
        ),
      ),
      h("div", { class: "section" },
        h("div", { class: "field" },
          h("span", { class: "field-label" }, "방문객 유형 구성", h("span", { class: "field-hint" }, "합계 100%")),
          mixBar,
          mixRows,
        ),
      ),
      h("div", { class: "section" },
        h("div", { class: "field" },
          h("span", { class: "field-label" }, "유입 패턴"),
          segmented(ARRIVAL_OPTIONS, s.arrival, (v) => { s.arrival = v; arrivalDesc.textContent = ARRIVAL_OPTIONS.find((o) => o.value === v).desc; changed(); }, { label: "유입 패턴", size: "sm" }),
          arrivalDesc,
        ),
        h("div", { class: "field", style: { marginTop: "14px" } },
          h("span", { class: "field-label" }, "시뮬레이션 시간"),
          segmented([30, 60, 90, 120].map((m) => ({ value: m, label: `${m}분` })), s.durationMin, (v) => { s.durationMin = v; setVisitors(s.visitors, null); changed(); }, { label: "시뮬레이션 시간", size: "sm" }),
          h("p", { class: "field-hint" }, `오픈 ${fmtClock(PROJECT.openHour, 0)}부터 계산해요.`),
        ),
      ),
      h("div", { class: "section sd-run" },
        h("button", { class: "btn btn-primary btn-block", onclick: runSim, disabled: !!ui.running }, icon("run", 16), resultStatus(S.activeLayout) === "fresh" ? "같은 설정으로 다시 실행" : `${S.activeLayout}안 시뮬레이션 실행`),
        h("p", { class: "t-tiny" }, "브라우저 데모 엔진으로 계산해요. 결과는 예상치이며 실측 전까지는 배치안 간 비교용으로 보세요."),
      ),
    );
  }

  function renderTabsOnly() {
    const dot = resultStatus(S.activeLayout) === "stale";
    const btn = tabs.querySelectorAll(".sd-tab")[1];
    if (btn && dot && !btn.querySelector(".tab-dot")) btn.append(h("span", { class: "tab-dot", title: "결과와 다른 설정" }));
  }

  // ── 실행 ──
  async function runSim() {
    if (ui.running) return;
    const id = S.activeLayout;
    const L = S.layouts[id];
    const nav = buildNav(L);
    const blocking = nav.problems.filter((p) => p.type === "missing" || p.id === nav.entrance?.id || p.id === nav.exit?.id);
    if (blocking.length) {
      S.results[id] = { result: { ok: false, problems: nav.problems }, settingsKey: settingsKey(S.settings), layoutVersion: S.layoutVersion[id] };
      ui.tab = "result";
      buildScene();
      showOverlay("fail", nav.problems);
      return;
    }
    ui.running = { id, progress: 0 };
    ui.playing = false;
    ui.tab = "result";
    runServerSim(id);
    renderAll();
    showOverlay("running");
    const settings = structuredClone(S.settings);
    const t0 = performance.now();
    const result = await simulate(L, settings, {
      onProgress: (p) => {
        ui.running.progress = p;
        const pct = `${Math.round(p * 100)}%`;
        const bar = panelBody.querySelector(".run-bar"); if (bar) bar.style.width = pct;
        const txt = panelBody.querySelector(".run-pct"); if (txt) txt.textContent = pct;
        const ob = stageOverlay.querySelector(".run-bar"); if (ob) ob.style.width = pct;
      },
    });
    // 너무 빨리 끝나도 진행 상태를 한 번은 보여준다 (상태 전환을 놓치지 않게)
    const wait = Math.max(0, 500 - (performance.now() - t0));
    await new Promise((res) => setTimeout(res, reducedMotion() ? 0 : wait));
    if (!root.isConnected) return;
    S.results[id] = { result, settingsKey: settingsKey(settings), layoutVersion: S.layoutVersion[id], at: Date.now() };
    ui.running = null;
    hideOverlay();
    if (id !== S.activeLayout) { renderAll(); return; }
    ui.t = 0;
    buildScene();
    if (result.ok) {
      ui.playing = true;
      renderTimeline();
      toast(`${L.name.split("·")[0].trim()} 결과가 준비됐어요. 재생을 시작합니다.`, { tone: "success" });
    } else showOverlay("fail", result.problems);
  }

  function showOverlay(kind, problems = []) {
    stageOverlay.hidden = false;
    if (kind === "running") {
      stageOverlay.replaceChildren(h("div", { class: "ov-card" },
        h("div", { class: "spinner" }),
        h("p", { class: "t-h3" }, "방문자 동선을 계산하고 있어요"),
        h("div", { class: "progress", style: { width: "200px" } }, h("span", { class: "run-bar", style: { width: "0%" } })),
      ));
    } else {
      stageOverlay.replaceChildren(h("div", { class: "ov-card ov-fail", role: "alert" },
        h("div", { class: "empty-icon" }, icon("warning", 22)),
        h("p", { class: "t-h3" }, "분석할 수 없는 배치예요"),
        h("ul", { class: "fail-list" }, problems.map((p) => h("li", {}, p.text))),
        h("div", { class: "row-gap" },
          h("a", { class: "btn btn-primary btn-sm", href: `#/seller/editor?layout=${S.activeLayout}` }, "배치 편집에서 고치기"),
          h("button", { class: "btn btn-ghost btn-sm", onclick: hideOverlay }, "닫기"),
        ),
      ));
    }
  }
  function hideOverlay() { stageOverlay.hidden = true; stageOverlay.replaceChildren(); }

  function renderAll() {
    renderLeft();
    renderStageTop();
    renderTimeline();
    renderRight();
    renderLegend();
  }

  // ── 키보드: 스페이스 재생/정지, ←/→ 30초 이동 ──
  const onKey = (e) => {
    if (e.target.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey) return;
    const r = currentResult();
    if (!r?.ok) return;
    if (e.code === "Space" && !e.target.closest("button")) { e.preventDefault(); togglePlay(); }
    if (e.key === "ArrowRight" && e.target === document.body) { ui.t = Math.min(r.duration, ui.t + 30); lastFrame = -1; syncScrub(); }
    if (e.key === "ArrowLeft" && e.target === document.body) { ui.t = Math.max(0, ui.t - 30); lastFrame = -1; syncScrub(); }
  };
  document.addEventListener("keydown", onKey);
  cleanups.push(() => document.removeEventListener("keydown", onKey));
  cleanups.push(on((topic, slot) => {
    if (topic === "layout-changed") { renderLeft(); renderStageTop(); }
    if (topic === "server-sim" && slot === S.activeLayout && ui.tab === "result") {
      const y = right.scrollTop, py = panelBody.scrollTop;
      renderRight();
      right.scrollTop = y; panelBody.scrollTop = py;
    }
  }));
  const onResize = () => { const r = currentResult(); if (r?.ok) drawSpark(r); };
  window.addEventListener("resize", onResize);
  cleanups.push(() => window.removeEventListener("resize", onResize));
  const onVis = () => (document.hidden ? stage.stop() : stage.start());
  document.addEventListener("visibilitychange", onVis);
  cleanups.push(() => document.removeEventListener("visibilitychange", onVis));

  // ── 시작 ──
  if (!S.results[S.activeLayout] && !params.run) {
    // 처음 들어오면 A안의 지난 결과가 있는 상태로 시작한다 (데모: 기본 설정으로 미리 계산)
    ui.tab = "result";
    buildScene();
    preload();
  } else {
    buildScene();
    if (params.run) runSim();
  }

  async function preload() {
    const id = S.activeLayout;
    if (!S.serverRuns[id]) runServerSim(id);
    ui.running = { id, progress: 0 };
    renderAll();
    const result = await simulate(S.layouts[id], S.settings, { onProgress: (p) => { const b = panelBody.querySelector(".run-bar"); if (b) b.style.width = `${Math.round(p * 100)}%`; const t = panelBody.querySelector(".run-pct"); if (t) t.textContent = `${Math.round(p * 100)}%`; } });
    if (!root.isConnected) return;
    S.results[id] = { result, settingsKey: settingsKey(S.settings), layoutVersion: S.layoutVersion[id], at: Date.now() - 86400000 };
    ui.running = null;
    ui.t = result.ok ? result.summary.entrancePeakFrame * result.rec : 0; // 가장 눈여겨볼 시점에서 멈춰 둔다
    buildScene();
  }

  return () => {
    for (const c of cleanups) c();
    for (const layer of [heat, visitors, flow]) layer?.dispose();
    stage.dispose();
  };
}

// 방문객 일부의 지나온 길을 선으로 — "어디로 흘러가는지"를 보는 레이어
function createFlow(model, result) {
  const group = new THREE.Group();
  const off = model.toWorld(0, 0, 0.05);
  const sample = result.agents.filter((_, i) => i % Math.max(1, Math.round(result.agents.length / 90)) === 0);
  const lines = sample.map((a) => {
    const n = a.track.length / 2;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = a.track[i * 2] + off.x; pos[i * 3 + 1] = off.y; pos[i * 3 + 2] = a.track[i * 2 + 1] + off.z; }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setDrawRange(0, 0);
    const line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: PERSONAS[a.persona].color, transparent: true, opacity: 0.55 }));
    line.frustumCulled = false;
    group.add(line);
    return { a, line, n };
  });
  model.root.add(group);
  return {
    update(t) {
      const fr = t / result.rec;
      for (const { a, line, n } of lines) line.geometry.setDrawRange(0, Math.max(0, Math.min(n, Math.floor(fr - a.spawnFrame) + 1)));
    },
    set visible(v) { group.visible = v; },
    dispose() { model.root.remove(group); group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); },
  };
}

// 한 유형 비율을 바꾸면 나머지를 기존 비율대로 나눠 합계 100을 유지한다.
function rebalance(mix, key, value) {
  const others = Object.keys(mix).filter((k) => k !== key);
  const rest = 100 - value;
  const sum = others.reduce((s, k) => s + mix[k], 0);
  mix[key] = value;
  let acc = 0;
  others.forEach((k, i) => {
    if (i === others.length - 1) mix[k] = rest - acc;
    else { mix[k] = sum ? Math.round(((mix[k] / sum) * rest) / 5) * 5 : Math.round(rest / others.length / 5) * 5; acc += mix[k]; }
  });
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose?.();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) if (m.map) m.map.dispose();
  });
}
