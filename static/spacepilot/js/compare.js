// 배치 비교 — A안과 B안을 같은 설정·같은 시점·같은 카메라로 나란히 본다.
// 추천은 점수가 아니라 시뮬레이션 수치 차이에서 바로 나오는 변화 설명으로만 보여준다.

import { h, icon, badge, copyText, fmtDur, fmtClock, fmtNum, reducedMotion } from "./ui.js";
import { store, settingsKey, resultStatus, on, runServerSim } from "./store.js";
import { serverResultSection } from "./serverpanel.js";
import { api } from "./api.js";
import { ARRIVAL_OPTIONS, PROJECT } from "./data.js";
import { createStage, buildStore, addStudioLights, storeView } from "./miniature.js";
import { simulate, levelOf } from "./sim.js";
import { createHeatOverlay, createVisitors, metricsAt } from "./simview.js";

const IDS = ["A", "B"];
const PLAY_RATE = 40; // 재생 1초 = 시뮬레이션 40초

const fmtD = (v) => v.toFixed(v < 1 ? 2 : 1);
const levelChip = (d) => {
  const l = levelOf(d);
  return h("span", { class: `level level-${l.key}` }, icon(l.icon, 14), l.label);
};
const pct = (v) => `${Math.round(v * 100)}%`;
const short = (id) => `${id}안`;
const fmtScore = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const ZONE_TOP = 6; // 구역별 방문 비율은 차이가 큰 곳부터 이만큼만 먼저 보여 준다

// 두 결과의 수치 차이로 추천과 이유를 만든다. 차이가 작으면 추천하지 않는다.
export function recommend(ra, rb) {
  const A = ra.summary, B = rb.summary;
  let wa = 0, wb = 0;
  const entDiff = A.entrancePeak - B.entrancePeak;
  const entRel = Math.abs(entDiff) / Math.max(A.entrancePeak, B.entrancePeak, 0.01);
  const entMeaningful = Math.abs(entDiff) >= 0.12 && entRel >= 0.2;
  if (entMeaningful) entDiff > 0 ? (wb += 2) : (wa += 2);
  const abDiff = A.totalAbandon - B.totalAbandon;
  const abMeaningful = Math.abs(abDiff) >= Math.max(10, 0.12 * Math.max(A.totalAbandon, B.totalAbandon));
  if (abMeaningful) abDiff > 0 ? (wb += 1) : (wa += 1);
  const outDiff = A.peakOutside - B.peakOutside;
  const outMeaningful = Math.abs(outDiff) >= 5;
  if (outMeaningful) outDiff > 0 ? (wb += 1) : (wa += 1);

  if (wa === wb) return { pick: null, gains: [], costs: [] };
  const pick = wa > wb ? "A" : "B";
  const R = pick === "A" ? A : B, O = pick === "A" ? B : A;
  const other = pick === "A" ? "B" : "A";
  const gains = [], costs = [];
  const push = (good, item) => (good ? gains : costs).push(item);

  if (entMeaningful) {
    const better = R.entrancePeak < O.entrancePeak;
    push(better, { title: better ? "입구 주변 혼잡이 줄어듭니다" : "입구 주변이 더 붐빕니다", detail: `입구 반경 3m 평균 최대 ${fmtD(O.entrancePeak)} → ${fmtD(R.entrancePeak)}명/㎡${levelOf(O.entrancePeak).key !== levelOf(R.entrancePeak).key ? ` (${levelOf(O.entrancePeak).label} → ${levelOf(R.entrancePeak).label})` : ""}` });
  }
  if (outMeaningful) {
    const better = R.peakOutside < O.peakOutside;
    push(better, { title: better ? "밖에서 입장을 기다리는 줄이 짧아집니다" : "입장 대기 줄이 길어집니다", detail: `입장 대기 최대 ${O.peakOutside} → ${R.peakOutside}명` });
  }
  if (abMeaningful) {
    const better = R.totalAbandon < O.totalAbandon;
    push(better, { title: better ? "줄이 길어 그냥 지나치는 경우가 줄어듭니다" : "대기를 포기하는 경우가 늘어납니다", detail: `대기 포기 ${fmtNum(O.totalAbandon)} → ${fmtNum(R.totalAbandon)}회` });
  }
  if (Math.abs(R.avgStay - O.avgStay) >= 30) {
    const longer = R.avgStay > O.avgStay;
    push(longer, { title: longer ? "공간에 머무는 시간이 늘어납니다" : "평균 체류 시간이 짧아집니다", detail: `평균 체류 ${fmtDur(O.avgStay)} → ${fmtDur(R.avgStay)}` });
  }
  // 구역별 변화 — 라벨이 같은 구역끼리 비교 (배치안마다 id가 다르다)
  for (const z of R.zones) {
    const o = O.zones.find((x) => x.label === z.label);
    if (!o) continue;
    const dv = z.visitRatio - o.visitRatio;
    if (z.kind === "experience" && Math.abs(dv) >= 0.04) {
      push(dv > 0, { title: dv > 0 ? `${z.label} 접근성이 높아집니다` : `${z.label} 방문이 줄어듭니다`, detail: `방문 비율 ${pct(o.visitRatio)} → ${pct(z.visitRatio)}` });
    }
    const dq = z.peakQueue - o.peakQueue;
    if (Math.abs(dq) >= 4) {
      push(dq < 0, { title: dq < 0 ? `${z.label} 앞 대기가 줄어듭니다` : `${z.label} 대기가 조금 늘어납니다`, detail: `최대 대기 ${o.peakQueue} → ${z.peakQueue}명` });
    }
  }
  return { pick, other, gains: gains.slice(0, 4), costs: costs.slice(0, 2) };
}

export function mount(root, params = {}) {
  const S = store.seller;
  let alive = true;
  let syncCams = true;
  let t = 0;
  let playing = false;
  let raf = 0;
  let zonesAll = false; // 구역별 방문 비율 전체 펼침
  const views = {};
  const cleanups = [];

  const arrivalLabel = ARRIVAL_OPTIONS.find((o) => o.value === S.settings.arrival)?.label || S.settings.arrival;
  const staleBadge = h("span", { class: "cmp-stale", hidden: true }, badge("다시 실행 필요", "warn", "warning"));
  const rerunBtn = h("button", { class: "btn btn-secondary btn-sm", hidden: true, onclick: () => runMissing(true) }, icon("restart", 15), "다시 실행");
  const syncChip = h("button", { class: "chip", "aria-pressed": "true", onclick: () => {
    syncCams = !syncCams;
    syncChip.setAttribute("aria-pressed", String(syncCams));
    if (syncCams) copyCam(views.A, views.B);
  } }, h("span", { class: "chip-check" }, icon("check", 14)), "카메라 함께 움직이기");

  // 광고주에게 그대로 보낼 수 있는 글 요약 — 화면에 있는 수치만 쓴다.
  function summaryText() {
    const ra = views.A.result, rb = views.B.result;
    if (!ra?.ok || !rb?.ok) return null;
    const A = ra.summary, B = rb.summary;
    const rec = recommend(ra, rb);
    const lines = [
      `[${PROJECT.name}] 배치안 비교 요약`,
      `조건: 방문자 ${fmtNum(S.settings.visitors)}명 · ${arrivalLabel} · ${S.settings.durationMin}분`,
    ];
    if (rec.pick) {
      lines.push(`추천: ${short(rec.pick)} (${S.layouts[rec.pick].name})`);
      for (const g of rec.gains) lines.push(`- ${g.title} (${g.detail})`);
      for (const c of rec.costs) lines.push(`- 함께 생기는 변화: ${c.title} (${c.detail})`);
    } else {
      lines.push("결과: 두 배치안의 차이가 크지 않아요. 운영하기 편한 쪽을 고르셔도 됩니다.");
    }
    lines.push(`주요 수치 (A안 → B안): 입구 주변 최대 혼잡 ${fmtD(A.entrancePeak)} → ${fmtD(B.entrancePeak)}명/㎡ · 최대 동시 체류 ${fmtNum(A.peakInside)} → ${fmtNum(B.peakInside)}명 · 평균 체류 ${fmtDur(A.avgStay)} → ${fmtDur(B.avgStay)} · 대기 포기 ${fmtNum(A.totalAbandon)} → ${fmtNum(B.totalAbandon)}회`);
    lines.push("※ 실측이 아닌 시뮬레이션 예상치입니다. 절대 수치보다 두 배치안의 차이로 봐 주세요.");
    return lines.join("\n");
  }
  const copyBtn = h("button", { class: "btn btn-secondary btn-sm", disabled: true, onclick: () => { const t = summaryText(); if (t) copyText(t, "요약을 복사했어요"); } }, icon("copy", 15), "광고주에게 보낼 요약 복사");

  const head = h("header", { class: "cmp-head" },
    h("div", {},
      h("p", { class: "t-overline" }, `${PROJECT.name} · 배치 비교`),
      h("h1", { class: "t-title" }, "A안과 B안을 같은 조건에서 비교해요"),
      h("p", { class: "t-small cmp-cond" },
        badge("시뮬레이션 예상치", "outline", "info"),
        h("span", {}, `방문자 ${fmtNum(S.settings.visitors)}명 · ${arrivalLabel} · ${S.settings.durationMin}분`),
        h("a", { href: "#/seller", class: "cmp-link" }, "설정 바꿔 다시 비교"),
        staleBadge, rerunBtn,
      ),
    ),
    h("div", { class: "cmp-head-actions" }, copyBtn, syncChip),
  );

  // ── 공유 타임라인 ──
  const playBtn = h("button", { class: "icon-btn is-bordered", "aria-label": "재생", onclick: () => setPlaying(!playing) }, icon("play", 16));
  const range = h("input", { type: "range", min: 0, max: S.settings.durationMin * 60, step: 2, value: 0, "aria-label": "비교 시점", class: "cmp-range", oninput: (e) => { setPlaying(false); setTime(+e.target.value); } });
  const clock = h("span", { class: "cmp-clock num" });
  const jumpRow = h("div", { class: "cmp-jumps" });
  const timebar = h("div", { class: "cmp-timebar panel", role: "group", "aria-label": "두 배치안 공통 시점" },
    playBtn,
    h("div", { class: "cmp-range-wrap" }, range, jumpRow),
    clock,
    h("div", { class: "heat-legend cmp-legend", "aria-label": "혼잡도 범례" },
      ...[["여유", "var(--heat-1)"], ["보통", "var(--heat-2)"], ["혼잡", "var(--heat-3)"], ["매우 혼잡", "var(--heat-4)"]].map(([l, c]) => h("span", { class: "sw" }, h("i", { style: { background: c } }), l)),
    ),
  );

  const grid = h("div", { class: "cmp-views" });
  const recoPanel = h("section", { class: "cmp-reco panel", "aria-live": "polite" });
  const metricsPanel = h("section", { class: "cmp-metrics panel" });
  const serverPanel = h("section", { class: "cmp-server panel", hidden: !api.online });
  root.append(h("div", { class: "cmp" }, head, grid, timebar, h("div", { class: "cmp-body" }, h("div", { class: "cmp-col" }, recoPanel, serverPanel), metricsPanel)));

  function renderServer() {
    if (!api.online) return;
    const ra = S.serverRuns.A, rb = S.serverRuns.B;
    const both = ra?.status === "done" && rb?.status === "done";
    serverPanel.replaceChildren(...[
      h("div", { class: "section-head" },
        h("h2", { class: "t-h3" }, "정밀 계산으로 다시 확인"),
        both ? h("a", { class: "btn btn-ghost btn-sm", href: `/compare?a=${ra.simrunId}&b=${rb.simrunId}`, target: "_blank", rel: "noopener" }, "혼잡 지도로 자세히 비교", icon("arrow-right", 14)) : null,
      ),
      both ? h("p", { class: "t-small" }, (() => {
        const a = ra.result.overall_congestion_score, b = rb.result.overall_congestion_score;
        if (a === b) return `정밀 계산에서는 두 배치안의 혼잡도 점수가 같아요 (${fmtScore(a)}점).`;
        const better = a < b ? "A" : "B";
        // 위 추천(움직임 시뮬레이션)과 결론이 다르면 그 사실을 숨기지 않고 알린다
        const va = views.A?.result, vb = views.B?.result;
        const pick = va?.ok && vb?.ok ? recommend(va, vb).pick : null;
        return `정밀 계산에서는 ${better}안이 덜 붐벼요 (혼잡도 ${fmtScore(a)}점 대 ${fmtScore(b)}점, 낮을수록 여유).${pick && pick !== better ? " 위 추천과 결론이 달라요. 계산 방식이 서로 달라 생기는 차이라, 점수 차이가 작으면 위 추천의 근거를 먼저 봐 주세요." : ""}`;
      })()) : h("p", { class: "t-small" }, "같은 배치를 다른 계산 방식으로 한 번 더 확인한 결과예요."),
      h("div", { class: "cmp-server-cols" }, ...IDS.map((id) => h("div", {}, h("p", { class: "t-overline" }, `${id}안`), serverResultSection(id, { compact: true })))),
    ].filter(Boolean)); // replaceChildren은 null을 "null" 글자로 넣는다
  }
  renderServer();

  // ── 두 개의 무대 ──
  for (const id of IDS) {
    const layout = S.layouts[id];
    const stageEl = h("div", { class: "stage cmp-stage" });
    const recoBadge = h("span", { class: "cmp-reco-badge", hidden: true }, badge("추천", "accent", "sparkle"));
    const live = h("p", { class: "cmp-live t-small num" });
    const overlay = h("div", { class: "cmp-overlay", hidden: true });
    const card = h("article", { class: "cmp-view panel", "aria-label": layout.name },
      h("header", { class: "cmp-view-head" },
        h("div", { class: "cmp-view-title" }, h("span", { class: `cmp-tag cmp-tag-${id}` }, id), h("h2", { class: "t-h3" }, layout.name), recoBadge),
        live,
      ),
      h("div", { class: "cmp-stage-wrap" }, stageEl, overlay),
    );
    grid.append(card);
    const view = storeView(layout.width, layout.height, { aspect: 1.5, fit: 0.74 });
    const stage = createStage(stageEl, { position: view.position, target: view.target, minDistance: view.distance * 0.45, maxDistance: view.distance * 1.6, maxPolar: 1.25 });
    addStudioLights(stage.scene, Math.max(layout.width, layout.height));
    const model = buildStore(layout, { floorImage: S.floorImages[id]?.url });
    stage.scene.add(model.root);
    const peakLabel = h("div", { class: "cmp-peak-label" });
    const peakPos = model.toWorld(0, 0, 1.9);
    stage.labels.add("peak", peakLabel, () => peakPos);
    peakLabel.hidden = true;
    views[id] = { id, layout, stage, model, card, overlay, live, recoBadge, peakLabel, peakPos, heat: null, people: null, result: null };
    stage.frameHooks.add(() => drawView(views[id]));
    stage.start();
  }

  // 카메라 동기화 — 한쪽 OrbitControls가 움직이면 다른 쪽에 그대로 복사한다
  let syncing = false;
  function copyCam(from, to) {
    if (!from || !to) return;
    syncing = true;
    to.stage.camera.position.copy(from.stage.camera.position);
    to.stage.controls.target.copy(from.stage.controls.target);
    to.stage.controls.update();
    syncing = false;
  }
  for (const id of IDS) {
    const other = views[id === "A" ? "B" : "A"];
    const fn = () => { if (syncCams && !syncing) copyCam(views[id], other); };
    views[id].stage.controls.addEventListener("change", fn);
  }

  function drawView(v) {
    if (!v.result?.ok) return;
    v.people?.update(t);
    v.heat?.update(t / v.result.rec);
  }

  function setTime(next) {
    t = Math.max(0, Math.min(+range.max, next));
    range.value = t;
    range.style.setProperty("--fill", `${(t / range.max) * 100}%`);
    clock.textContent = `${fmtClock(PROJECT.openHour, t)} · ${Math.floor(t / 60)}분 경과`;
    for (const id of IDS) {
      const v = views[id];
      if (!v.result?.ok) { v.live.textContent = ""; continue; }
      const m = metricsAt(v.result, t / v.result.rec);
      v.live.textContent = `${m.inside}명 안 · 대기 ${m.queued}명${m.outside ? ` · 입장 대기 ${m.outside}명` : ""}`;
      const show = m.level.key === "high" || m.level.key === "very";
      v.peakLabel.hidden = !show;
      if (show) {
        v.peakPos.copy(v.model.toWorld(m.peakAt[0], m.peakAt[1], 1.9));
        v.peakLabel.replaceChildren(icon("warning", 13), `${m.level.label} ${fmtD(m.peak)}명/㎡`);
        v.peakLabel.className = `cmp-peak-label cmp-peak-${m.level.key}`;
      }
    }
  }

  function setPlaying(p) {
    playing = p && IDS.every((id) => views[id].result?.ok);
    playBtn.replaceChildren(icon(playing ? "pause" : "play", 16));
    playBtn.setAttribute("aria-label", playing ? "일시정지" : "재생");
    cancelAnimationFrame(raf);
    if (!playing) return;
    if (t >= +range.max) setTime(0);
    let last = performance.now();
    const loop = (now) => {
      if (!alive || !playing) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      setTime(t + dt * PLAY_RATE);
      if (t >= +range.max) { setPlaying(false); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  }

  // ── 결과 연결 ──
  function attach(id, entry) {
    const v = views[id];
    v.heat?.dispose(); v.people?.dispose();
    v.heat = v.people = null;
    v.result = entry?.result || null;
    v.overlay.hidden = true;
    if (!v.result) return;
    if (!v.result.ok) {
      v.overlay.hidden = false;
      v.overlay.className = "cmp-overlay cmp-overlay-fail";
      v.overlay.replaceChildren(
        h("div", { class: "cmp-overlay-card" },
          h("span", { class: "empty-icon" }, icon("warning", 20)),
          h("p", { class: "empty-title" }, `${short(id)}을 분석할 수 없어요`),
          h("ul", { class: "cmp-problems" }, ...v.result.problems.map((p) => h("li", {}, p.text))),
          h("a", { class: "btn btn-secondary btn-sm", href: `#/seller/editor?layout=${id}` }, icon("edit", 14), "배치 편집에서 고치기"),
        ),
      );
      return;
    }
    v.heat = createHeatOverlay(v.model, v.result);
    v.people = createVisitors(v.model, v.result);
  }

  function showProgress(id, p) {
    const v = views[id];
    v.overlay.hidden = false;
    v.overlay.className = "cmp-overlay cmp-overlay-run";
    v.overlay.replaceChildren(
      h("div", { class: "cmp-overlay-card", role: "status" },
        h("div", { class: "spinner" }),
        h("p", { class: "t-h3" }, `${short(id)} 시뮬레이션 계산 중`),
        h("div", { class: "progress cmp-progress" }, h("span", { style: { width: `${Math.round(p * 100)}%` } })),
        h("p", { class: "t-small num" }, `${Math.round(p * 100)}%`),
      ),
    );
  }

  function refreshStale() {
    const stale = IDS.filter((id) => resultStatus(id) === "stale");
    staleBadge.hidden = !stale.length;
    rerunBtn.hidden = !stale.length;
    for (const id of IDS) views[id].card.classList.toggle("is-stale", stale.includes(id));
  }

  async function runMissing(includeStale) {
    rerunBtn.disabled = true;
    for (const id of IDS) {
      const st = resultStatus(id);
      if (st === "fresh" || (st === "stale" && !includeStale)) continue;
      views[id].result = null;
      views[id].heat?.dispose(); views[id].people?.dispose();
      views[id].heat = views[id].people = null;
      showProgress(id, 0);
    }
    renderPanels();
    for (const id of IDS) {
      const st = resultStatus(id);
      if (st === "fresh" || (st === "stale" && !includeStale)) {
        if (!S.serverRuns[id] || S.serverRuns[id].status === "failed") runServerSim(id);
        attach(id, S.results[id]);
        continue;
      }
      const layout = S.layouts[id];
      const settings = structuredClone(S.settings);
      runServerSim(id);
      const result = await simulate(layout, settings, { onProgress: (p) => alive && showProgress(id, p) });
      if (!alive) return;
      S.results[id] = { result, settingsKey: settingsKey(settings), layoutVersion: S.layoutVersion[id] };
      attach(id, S.results[id]);
    }
    rerunBtn.disabled = false;
    refreshStale();
    const dur = Math.min(...IDS.map((id) => views[id].result?.ok ? views[id].result.duration : S.settings.durationMin * 60));
    range.max = dur;
    buildJumps();
    renderPanels();
    // 처음에는 "입구가 가장 붐빈 시점"을 보여준다 — 차이가 가장 잘 보이는 순간
    const ra = views.A.result, rb = views.B.result;
    if (ra?.ok && rb?.ok) {
      const worst = ra.summary.entrancePeak >= rb.summary.entrancePeak ? ra : rb;
      setTime(worst.summary.entrancePeakFrame * worst.rec);
    } else setTime(t);
  }

  function buildJumps() {
    jumpRow.replaceChildren();
    for (const id of IDS) {
      const r = views[id].result;
      if (!r?.ok) continue;
      jumpRow.append(h("button", { class: "btn btn-ghost btn-sm", onclick: () => { setPlaying(false); setTime(r.summary.entrancePeakFrame * r.rec); } },
        icon("clock", 14), `${short(id)} 입구가 가장 붐빈 때 · ${fmtClock(PROJECT.openHour, r.summary.entrancePeakFrame * r.rec)}`));
    }
  }

  // ── 추천·지표 패널 ──
  function renderPanels() {
    const ra = views.A.result, rb = views.B.result;
    copyBtn.disabled = !(ra?.ok && rb?.ok);
    renderServer(); // 추천과 정밀 계산의 결론이 다른지 다시 본다
    for (const id of IDS) { views[id].card.classList.remove("is-reco"); views[id].recoBadge.hidden = true; }
    if (!ra || !rb) {
      recoPanel.replaceChildren(h("div", { class: "cmp-loading" }, h("div", { class: "skeleton", style: { height: "18px", width: "60%" } }), h("div", { class: "skeleton", style: { height: "12px", width: "90%" } }), h("div", { class: "skeleton", style: { height: "12px", width: "75%" } })));
      metricsPanel.replaceChildren(h("div", { class: "cmp-loading" }, ...[1, 2, 3, 4].map(() => h("div", { class: "skeleton", style: { height: "14px" } }))));
      return;
    }
    if (!ra.ok || !rb.ok) {
      const bad = [ra, rb].filter((r) => !r.ok).map((r) => short(r.layoutId)).join(", ");
      recoPanel.replaceChildren(h("div", { class: "empty" },
        h("div", { class: "empty-icon" }, icon("warning", 22)),
        h("p", { class: "empty-title" }, "비교할 수 없어요"),
        h("p", { class: "empty-body" }, `${bad}에 방문자가 지나갈 수 없는 곳이 있어 분석이 멈췄어요. 배치를 고친 뒤 다시 비교해 주세요.`),
      ));
      metricsPanel.replaceChildren();
      return;
    }
    const rec = recommend(ra, rb);
    const caveat = h("p", { class: "t-tiny cmp-caveat" }, icon("info", 13), "실측으로 검증되지 않은 시뮬레이션 예상치예요. 절대 수치보다 두 배치안의 상대적인 차이로 봐 주세요.");
    if (!rec.pick) {
      recoPanel.replaceChildren(
        h("p", { class: "t-overline" }, "비교 결과"),
        h("h2", { class: "t-h2" }, "두 배치안의 차이가 크지 않아요"),
        h("p", { class: "t-body cmp-reco-lead" }, "입구 혼잡, 입장 대기, 대기 포기 모두 의미 있는 차이가 없어요. 운영하기 편한 쪽을 고르거나, 방문자 수를 늘려 다시 비교해 보세요."),
        h("div", { class: "cmp-actions" }, h("a", { class: "btn btn-secondary", href: "#/seller" }, icon("users", 15), "설정 바꿔 다시 비교")),
        caveat,
      );
    } else {
      const v = views[rec.pick];
      v.card.classList.add("is-reco");
      v.recoBadge.hidden = false;
      const item = (it, good) => h("li", { class: `cmp-reason ${good ? "is-gain" : "is-cost"}` },
        icon(good ? "check-circle" : "info", 17),
        h("div", {}, h("p", { class: "cmp-reason-title" }, h("span", { class: "sr-only" }, good ? "좋아지는 점: " : "감수할 점: "), it.title), h("p", { class: "t-small num" }, it.detail)),
      );
      recoPanel.replaceChildren(...[
        h("p", { class: "t-overline" }, "추천 배치안"),
        h("h2", { class: "t-h2 cmp-reco-title" }, h("span", { class: `cmp-tag cmp-tag-${rec.pick}` }, rec.pick), S.layouts[rec.pick].name),
        h("p", { class: "t-body cmp-reco-lead" }, `${short(rec.other)}과 비교했을 때 이런 변화가 예상돼요.`),
        h("ul", { class: "cmp-reasons" }, ...rec.gains.map((g) => item(g, true))),
        rec.costs.length ? h("div", {}, h("p", { class: "t-overline cmp-cost-head" }, "함께 생기는 변화"), h("ul", { class: "cmp-reasons" }, ...rec.costs.map((c) => item(c, false)))) : null,
        h("div", { class: "cmp-actions" },
          h("a", { class: "btn btn-primary", href: `#/seller/editor?layout=${rec.pick}` }, icon("edit", 15), "추천안으로 편집"),
          h("a", { class: "btn btn-secondary", href: `#/seller?layout=${rec.pick}` }, icon("play", 14), "대시보드에서 재생"),
        ),
        caveat,
      ].filter(Boolean)); // replaceChildren은 null을 "null" 글자로 넣는다
    }
    renderMetrics(ra, rb, rec.pick);
  }

  function renderMetrics(ra, rb, pick) {
    const A = ra.summary, B = rb.summary;
    const rows = [
      { label: "입구 주변 최대 혼잡", hint: "입구 반경 3m 평균 밀도", a: A.entrancePeak, b: B.entrancePeak, lower: true, fmt: (v) => h("span", { class: "cmp-cell" }, h("span", { class: "num" }, `${fmtD(v)}명/㎡`), levelChip(v)) },
      { label: "최대 동시 체류 인원", a: A.peakInside, b: B.peakInside, lower: true, fmt: (v) => h("span", { class: "num" }, `${fmtNum(v)}명`) },
      { label: "평균 체류 시간", a: A.avgStay, b: B.avgStay, lower: false, neutral: true, fmt: (v) => h("span", { class: "num" }, fmtDur(v)) },
      { label: "대기 포기", hint: "줄이 길어 다음 구역으로 넘어간 횟수", a: A.totalAbandon, b: B.totalAbandon, lower: true, fmt: (v) => h("span", { class: "num" }, `${fmtNum(v)}회`) },
      { label: "입장 대기 최대", hint: "입구가 꽉 차 밖에서 기다린 인원", a: A.peakOutside, b: B.peakOutside, lower: true, fmt: (v) => h("span", { class: "num" }, `${fmtNum(v)}명`) },
    ];
    const better = (r) => {
      if (r.neutral || r.a === r.b) return null;
      const rel = Math.abs(r.a - r.b) / Math.max(Math.abs(r.a), Math.abs(r.b), 1e-6);
      if (rel < 0.08) return null;
      return (r.lower ? r.a < r.b : r.a > r.b) ? "A" : "B";
    };
    const cell = (r, id) => {
      const b = better(r) === id;
      return h("td", { class: b ? "is-better" : "" }, r.fmt(id === "A" ? r.a : r.b), b ? h("span", { class: "cmp-better" }, icon("check", 13), h("span", {}, "더 여유")) : null);
    };
    const table = h("table", { class: "cmp-table" },
      h("caption", { class: "sr-only" }, "배치안별 예상 지표"),
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, "지표"), ...IDS.map((id) => h("th", { scope: "col", class: pick === id ? "is-reco" : "" }, h("span", { class: `cmp-tag cmp-tag-${id}` }, id), pick === id ? " 추천" : "")))),
      h("tbody", {}, ...rows.map((r) => h("tr", {}, h("th", { scope: "row" }, r.label, r.hint ? h("span", { class: "t-tiny cmp-hint" }, r.hint) : null), cell(r, "A"), cell(r, "B")))),
    );

    const maxRatio = Math.max(0.01, ...A.zones.map((z) => z.visitRatio), ...B.zones.map((z) => z.visitRatio));
    // 차이가 큰 구역부터 — 한쪽에만 있는 구역이 맨 앞에 온다
    const zones = [...new Set([...A.zones, ...B.zones].map((z) => z.label))].map((label) => {
      const za = A.zones.find((z) => z.label === label), zb = B.zones.find((z) => z.label === label);
      return { label, za, zb, diff: Math.abs((za?.visitRatio || 0) - (zb?.visitRatio || 0)) };
    }).sort((x, y) => y.diff - x.diff);
    const bar = (id, z) => h("div", { class: `cmp-bar cmp-bar-${id}` },
      h("span", { class: "cmp-bar-id" }, id),
      h("span", { class: "cmp-bar-track" }, h("span", { class: "cmp-bar-fill", style: { width: `${z ? (z.visitRatio / maxRatio) * 100 : 0}%` } })),
      h("span", { class: "cmp-bar-val num" }, z ? pct(z.visitRatio) : "없음"),
    );
    const shown = zonesAll ? zones : zones.slice(0, ZONE_TOP);
    const zoneList = h("div", { class: "cmp-zones" },
      ...shown.map((z) => h("div", { class: "cmp-zone" },
        h("p", { class: "cmp-zone-label" }, h("span", {}, z.label), z.za && z.zb ? h("span", { class: `num cmp-zone-diff${z.diff >= 0.03 ? " is-big" : ""}` }, z.diff < 0.005 ? "같음" : `${z.zb.visitRatio > z.za.visitRatio ? "B" : "A"}안 +${Math.round(z.diff * 100)}%p`) : null),
        bar("A", z.za), bar("B", z.zb))),
    );
    const more = zones.length > ZONE_TOP
      ? h("button", { type: "button", class: "btn btn-ghost btn-sm cmp-zone-more", "aria-expanded": String(zonesAll), onclick: () => { zonesAll = !zonesAll; renderMetrics(ra, rb, pick); } },
        icon("chevron-down", 14, zonesAll ? "is-flipped" : ""), zonesAll ? `차이 큰 ${ZONE_TOP}곳만 보기` : `전체 ${zones.length}곳 보기`)
      : null;
    metricsPanel.replaceChildren(...[
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "지표 비교"), badge("시뮬레이션 예상치", "outline")),
      table,
      h("div", { class: "section-head cmp-zone-head" }, h("h3", { class: "t-h3" }, "구역별 방문 비율"), h("span", { class: "t-tiny" }, zonesAll || zones.length <= ZONE_TOP ? "전체 방문자 중 그 구역에 머문 비율 · 차이 큰 순" : `A·B 차이가 큰 ${ZONE_TOP}곳 · 전체 방문자 중 머문 비율`)),
      zoneList,
      more,
    ].filter(Boolean));
  }

  // 다른 화면에서 배치가 바뀌면(편집기) 오래된 결과임을 표시
  cleanups.push(on((topic) => {
    if (topic === "layout-changed") refreshStale();
    if (topic === "server-sim") renderServer();
  }));

  for (const id of IDS) if (resultStatus(id) !== "none") attach(id, S.results[id]);
  refreshStale();
  setTime(0);
  runMissing(params.rerun === "1"); // 시연 모드는 설정을 바꾼 뒤 ?rerun=1로 열어 지난 결과를 새로 계산한다
  if (reducedMotion()) syncChip.title = "모션 감소 설정: 카메라 이동은 즉시 적용돼요";

  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    for (const fn of cleanups) fn();
    for (const id of IDS) {
      views[id].heat?.dispose();
      views[id].people?.dispose();
      views[id].stage.dispose();
    }
  };
}
