// 시연 모드 — 발표 순서대로 화면을 넘기며 "화면에서 할 일"과 "말할 내용"을 띄운다.
// 상단 '시연 모드' 버튼으로 켜고, 다음/이전(또는 발표 리모컨의 PageDown/PageUp)으로 장면을 넘긴다.
// 0번 장면은 준비 점검: A안·B안 예시 배치, 방문자 600명, 분석한 영상이 갖춰졌는지 보고 버튼으로 맞춘다.
// '자동 재생'을 켜면 장면이 정해진 시간마다 넘어가서, 사람이 없는 부스에서도 혼자 돌아간다.

import { $, h, icon, toast } from "./ui.js";
import { bumpLayout, emit, on, resultStatus, runTrackCompare, saveNow, settingsKey, store, trackCompareKey } from "./store.js";
import { simulate } from "./sim.js";
import { api } from "./api.js";

const VISITORS = 600;
const SAMPLE = { A: { key: "video-a", prefix: "A안 · 영상 매장" }, B: { key: "video-b", prefix: "B안 · 영상 분석 반영" } };

// 인식률은 테스트 영상 두 장면(3초·7초)을 손으로 센 값 (시연 대본 문서 '지금 인식률').
// 기본 모델 YOLOv8n은 약 35%, RODO_YOLO_MODEL로 YOLOv8m을 쓰면 약 43%였다 (분석은 약 6.7배 느려진다).
const RECOG = { small: "약 35%", large: "약 43%", precision: "약 90%", smallSec: 58, largeSec: 386 };

const STEPS = [
  {
    title: "시연 준비", sec: 0, prep: true,
    route: () => "seller",
    todo: "아래 항목이 모두 초록이 되면 '다음'으로 시작해요. 영상 분석은 몇 분 걸리니 미리 돌려 두세요.",
  },
  {
    title: "문제", sec: 30,
    route: () => "seller?layout=A",
    todo: "대시보드에서 A안(영상 매장)을 띄워 둔 채로 시작해요.",
    say: "팝업·매장 운영자는 손님이 어디서 막히고 어디를 그냥 지나치는지 감으로만 압니다. 저희는 매장 영상 하나로 이걸 숫자로 보여 드립니다.",
  },
  {
    title: "영상 → 사람 인식", sec: 60,
    route: (c) => (c.track ? `seller/scan?track=${c.track.id}&view=video` : "seller/scan"),
    todo: "미리 분석해 둔 영상이 재생돼요. 색 선이 한 사람이 지나온 길이에요.",
    say: "천장 카메라 영상에서 사람을 찾고, 같은 사람을 프레임마다 이어 붙여 동선을 만듭니다. 특정 색 옷을 입은 직원은 빼고 손님만 셉니다.",
    card: () => ({
      title: "사람 인식 · 같은 영상, 모델만 바꿔서",
      cols: ["기본 모델 v8n", "큰 모델 v8m"], better: 1,
      rows: [["보이는 손님 중 잡은 비율", RECOG.small, RECOG.large], ["잡은 것 중 실제 사람", RECOG.precision, RECOG.precision], ["10초 영상 분석 시간", `${RECOG.smallSec}초`, `${RECOG.largeSec}초`]],
      note: "3초·7초 장면을 손으로 센 값",
    }),
  },
  {
    title: "동선 지도", sec: 45,
    route: (c) => (c.track ? `seller/scan?track=${c.track.id}&view=map` : "seller/scan"),
    todo: "사람을 지운 빈 매장 위에 전체 동선을 겹쳐 그린 지도예요.",
    say: "사람을 지운 빈 매장 위에 모든 손님의 길을 겹쳤습니다. 영상 속 바닥의 네 점을 도면에 맞추면 이 동선이 실제 매장 도면 위로 옮겨집니다.",
    facts: (c) => (c.track?.summary ? [`${Math.round(c.track.summary.seconds)}초 영상에서 동선 ${c.track.summary.paths}개`] : []),
  },
  {
    title: "배치 추천", sec: 60,
    route: (c) => (c.track ? `seller/insight?track=${c.track.id}` : "seller/insight"),
    todo: "도면 위 동선과 '매대별 추천'을 가리키며 말해요. 멘트의 숫자는 지금 연 분석에서 가져와요.",
    say: (c) => adviceLine(c),
  },
  {
    title: "실측 vs 예측", sec: 60,
    route: (c) => (c.track ? `seller/insight?track=${c.track.id}` : "seller/insight"),
    focus: "실측과 예측 비교",
    todo: "'실측과 예측 비교'에서 '시뮬레이션 돌려서 견주기'를 눌러요. 결과까지 10초쯤 걸려요.",
    say: (c) => compareLine(c),
    card: (c) => compareCard(c),
  },
  {
    title: "A안 vs B안", sec: 120, needsPeak: true,
    route: () => `seller/compare${["A", "B"].every((id) => resultStatus(id) === "fresh") ? "" : "?rerun=1"}`,
    todo: "계산이 끝나면 아래 재생 버튼을 눌러 두 매장을 같이 움직여요. 오른쪽 추천 카드가 B안을 가리켜요.",
    say: () => abLine(),
    card: () => abCard(),
  },
  {
    title: "B2B · B2C", sec: 60,
    route: () => "buyer",
    todo: "구매자 모드의 성수 지도를 띄워 두고 마무리해요.",
    say: "운영사와 브랜드에는 영상 분석, 배치 추천, A/B 예측을 리포트로 드립니다. 손님은 이 성수 디지털 트윈 지도에서 팝업을 찾고, 그 위에 브랜드 미션이 붙습니다. 미션으로 손님을 매장 안 원하는 자리까지 데려오고, 그 효과를 다시 리포트로 측정합니다.",
  },
];

const pct = (x) => `${Math.round(x * 100)}%`;
// 이름 뒤 은/는: 받침이 있으면 '은'. 숫자로 끝나면 읽는 소리로 (영·일·삼·육·칠·팔 → 은).
const topic = (w) => {
  const c = w.trim().slice(-1);
  const code = c.charCodeAt(0) - 0xac00;
  const batchim = code >= 0 && code < 11172 ? code % 28 !== 0 : "013678".includes(c);
  return `${w}${batchim ? "은" : "는"}`;
};

// 배치 추천 멘트: 지금 연 분석에서 골든 존 1등과, 많이 지나가지만 잘 안 멈추는 매대를 고른다.
function adviceLine(c) {
  const els = c.insight?.elements?.filter((e) => e.share != null) || [];
  if (!els.length) return c.insight === undefined ? "분석 결과를 불러오는 중이에요…" : "이 분석에는 도면 위 매대 결과가 없어요. 먼저 영상과 도면을 맞춰 주세요.";
  const by = (a, b) => b.share - a.share;
  const hero = els.filter((e) => e.zone === "golden").sort(by)[0];
  const pass = els.filter((e) => e.zone === "pass");
  const weak = pass.filter((e) => e.stop_rate <= 0.2).sort(by)[0] || pass.sort((a, b) => a.stop_rate - b.stop_rate)[0];
  const parts = [];
  if (hero) parts.push(`${topic(hero.label)} 손님의 ${pct(hero.share)}가 지나가고 그중 ${pct(hero.stop_rate)}가 멈추는 골든 존이라 주력 상품을 둡니다.`);
  if (weak) parts.push(`${topic(weak.label)} ${pct(weak.share)}가 지나가지만 ${weak.stop_rate ? `${pct(weak.stop_rate)}만 멈춥니다` : "멈춘 사람이 없었어요"}. 할인·한정 상품으로 발길을 잡을 자리예요.`);
  return parts.join(" ") || "매대별 추천 카드를 가리키며 설명해요.";
}

// 실측 vs 예측 멘트: 배치 추천 화면에서 '견주기'를 누르면 받은 숫자로 채운다.
function compareLine(c) {
  const raw = currentCompare(c);
  const r = raw ? { spearman: raw.spearman, topHit: raw.top_hit } : null;
  if (!r) return "시뮬레이션을 믿을 수 있을까요? 영상 동선과 견줘 보겠습니다. ('견주기'를 누르면 이 멘트에 실제 숫자가 채워져요.)";
  const rho = r.spearman == null ? "계산할 수 없음" : r.spearman.toFixed(2);
  const base = `시뮬레이션을 믿을 수 있을까요? 영상 동선과 비교하면 매대별 방문 순위 상관이 ${rho}이고, 가장 많이 들르는 매대 ${r.topHit.k}곳 중 ${r.topHit.hit}곳이 맞습니다.`;
  const weak = (r.spearman ?? 0) < 0.65 || r.topHit.hit < Math.ceil(r.topHit.k / 2);
  return weak ? `${base} 아직 완벽하진 않아서, 매장 영상이 쌓일수록 시뮬레이션을 실제 동선에 맞춰 갑니다.` : base;
}

// ── 장면별 비교 카드 ──
const fmt1 = (x) => (Math.round(x * 100) / 100).toString();
function abResults() {
  const R = store.seller.results;
  const a = R.A?.result, b = R.B?.result;
  return a?.ok && b?.ok && resultStatus("A") === "fresh" && resultStatus("B") === "fresh" ? [a.summary, b.summary] : null;
}
function queueShifts(A, B) {
  return B.zones.map((z) => { const o = A.zones.find((x) => x.label === z.label); return o ? { label: z.label, a: o.peakQueue, b: z.peakQueue, d: z.peakQueue - o.peakQueue } : null; })
    .filter((x) => x && x.d !== 0).sort((x, y) => Math.abs(y.d) - Math.abs(x.d));
}
function abCard() {
  const r = abResults();
  if (!r) return { title: "A안 vs B안", empty: "준비 장면에서 '미리 계산'을 누르거나, 비교 화면의 계산이 끝나면 숫자가 채워져요." };
  const [A, B] = r;
  const shifts = queueShifts(A, B);
  const worse = shifts.filter((x) => x.d > 0).slice(0, 1);
  const better = shifts.filter((x) => x.d < 0).slice(0, 2);
  return {
    title: `A안 vs B안 · 방문자 ${store.seller.settings.visitors}명 시뮬레이션`,
    cols: ["A안", "B안"], lowerBetter: true,
    rows: [
      ["입구 주변 최대 혼잡 (명/㎡)", fmt1(A.entrancePeak), fmt1(B.entrancePeak)],
      ["대기 포기 (회)", A.totalAbandon, B.totalAbandon],
      ...better.map((x) => [`${x.label} 최대 대기 (명)`, x.a, x.b]),
      ...worse.map((x) => [`${x.label} 최대 대기 (명) · 감수할 점`, x.a, x.b]),
      ["최대 동시 체류 (명)", A.peakInside, B.peakInside, "neutral"],
    ],
  };
}
function abLine() {
  const r = abResults();
  const intro = "영상과 시뮬레이션에서 줄이 생긴 행거를 넓히고, 통로를 막던 박스와 마네킹을 치운 게 B안입니다.";
  if (!r) return `${intro} (계산이 끝나면 이 멘트에 숫자가 채워져요.)`;
  const [A, B] = r;
  const worse = queueShifts(A, B).find((x) => x.d > 0);
  return `${intro} 방문자 ${store.seller.settings.visitors}명을 가정하면 입구 혼잡이 ${fmt1(A.entrancePeak)}에서 ${fmt1(B.entrancePeak)}명/㎡로, 줄이 길어 포기한 횟수가 ${A.totalAbandon}회에서 ${B.totalAbandon}회로 바뀝니다.`
    + (worse ? ` 대신 ${worse.label} 앞 대기는 ${worse.a}명에서 ${worse.b}명으로 늘어납니다. 이런 맞바꿈까지 보여 주는 게 저희 도구입니다.` : "");
}
function currentCompare(c) {
  const t = c.track;
  return t?.calibration ? store.seller.trackCompares[trackCompareKey(t.id, t.calibration.slot)] || null : null;
}
function compareCard(c) {
  const r = currentCompare(c);
  if (!r?.rows?.length) return { title: "영상(실측) vs 시뮬레이션(예측)", empty: "준비 장면에서 '미리 계산'을 누르거나 화면의 '견주기'를 누르면 채워져요." };
  const top = (key) => [...r.rows].sort((a, b) => a[key] - b[key]).slice(0, r.top_hit.k).map((x) => x.label);
  const real = top("actual_rank"), sim = top("predicted_rank");
  return {
    title: `가장 많이 들른 매대 ${r.top_hit.k}곳 · 순위 상관 ${r.spearman == null ? "–" : r.spearman.toFixed(2)}`,
    cols: ["영상 (실측)", "시뮬레이션 (예측)"],
    rows: real.map((label, i) => [`${i + 1}위`, label, sim[i]]),
    match: new Set(real.filter((x) => sim.includes(x))),
    note: `${r.top_hit.k}곳 중 ${r.top_hit.hit}곳 일치 · 초록 = 양쪽 모두 상위`,
  };
}
function renderCard(card) {
  if (!card) return null;
  if (card.empty) return h("div", { class: "tour-card" }, h("p", { class: "tour-card-title" }, card.title), h("p", { class: "t-tiny tour-card-empty" }, card.empty));
  const cls = (row, i) => {
    if (card.match) return card.match.has(row[i]) ? "is-good" : "";
    if (row[3] === "neutral") return "";
    const a = parseFloat(row[1]), b = parseFloat(row[2]);
    if (card.lowerBetter && !Number.isNaN(a) && !Number.isNaN(b) && a !== b) return (i === 1) === (a < b) ? "is-good" : "is-bad";
    if (card.better && i === 1 + card.better && row[1] !== row[2]) return "is-good";
    return "";
  };
  return h("div", { class: "tour-card" },
    h("p", { class: "tour-card-title" }, card.title),
    h("table", { class: "tour-table" },
      h("thead", {}, h("tr", {}, h("th", {}, ""), ...card.cols.map((c) => h("th", {}, c)))),
      h("tbody", {}, ...card.rows.map((row) => h("tr", {}, h("th", { scope: "row" }, row[0]), h("td", { class: `num ${cls(row, 1)}` }, String(row[1])), h("td", { class: `num ${cls(row, 2)}` }, String(row[2])))))),
    card.note ? h("p", { class: "t-tiny tour-card-note" }, card.note) : null,
  );
}

const saved = (() => { try { return JSON.parse(sessionStorage.getItem("tour") || "{}"); } catch { return {}; } })();
const st = { trackId: saved.trackId || null, open: !!saved.open, step: Math.min(saved.step || 0, STEPS.length - 1), script: saved.script !== false, auto: false };
const ctx = { track: null, tracks: null, insight: undefined, compare: null };
let panel = null, autoTimer = null, autoStart = 0, autoRaf = 0;

const persist = () => sessionStorage.setItem("tour", JSON.stringify({ open: st.open, step: st.step, script: st.script, trackId: st.trackId }));
const go = (path) => { if (location.hash !== `#/${path}`) location.hash = `#/${path}`; };

on((topic) => { if (topic === "track-compare") render(); });

export function initTour(button) {
  button.addEventListener("click", () => (st.open ? close() : open()));
  document.addEventListener("keydown", (e) => {
    if (!st.open || e.target.closest?.("input, textarea, select, [contenteditable]")) return;
    if (e.key === "PageDown" || (e.altKey && e.key === "ArrowRight")) { e.preventDefault(); move(1); }
    if (e.key === "PageUp" || (e.altKey && e.key === "ArrowLeft")) { e.preventDefault(); move(-1); }
  });
  if (st.open) open(false);
}

async function loadTracks() {
  if (!api.online) { ctx.tracks = []; return; }
  try {
    const res = await api.json("/api/tracks");
    ctx.tracks = res.tracks.filter((t) => t.status === "done");
    // 시연에 쓸 분석: 준비 장면에서 고른 것 → 도면을 맞춘 가장 최근 분석 → 가장 최근 분석
    ctx.track = ctx.tracks.find((t) => t.id === st.trackId) || ctx.tracks.find((t) => t.calibration) || ctx.tracks[0] || null;
  } catch { ctx.tracks = []; }
  await loadInsight();
}

async function loadInsight() {
  ctx.insight = undefined;
  if (!ctx.track?.calibration) { ctx.insight = null; return; }
  try { ctx.insight = await api.json(`/api/tracks/${ctx.track.id}/insight`, { method: "POST", body: "{}" }); }
  catch { ctx.insight = null; }
}

async function pickTrack(id) {
  ctx.track = ctx.tracks.find((t) => t.id === id) || ctx.track;
  st.trackId = ctx.track?.id || null;
  ctx.compare = null;
  persist();
  render();
  await loadInsight();
  render();
}

async function open(navigate = true) {
  st.open = true;
  persist();
  $("#tour-btn")?.setAttribute("aria-pressed", "true");
  if (!panel) {
    panel = h("aside", { class: "tour", role: "dialog", "aria-label": "시연 모드", "aria-modal": "false" });
    document.body.append(panel);
  }
  render();
  await loadTracks();
  render();
  if (navigate) enter();
}

function close() {
  stopAuto();
  st.open = false;
  persist();
  $("#tour-btn")?.setAttribute("aria-pressed", "false");
  panel?.remove();
  panel = null;
}

function move(d) {
  const next = Math.max(0, Math.min(STEPS.length - 1, st.step + d));
  if (next === st.step) { if (st.auto && d > 0) stopAuto(); return; }
  st.step = next;
  persist();
  render();
  enter();
}

// 장면에 들어갈 때: 피크 가정이 필요한 장면이면 방문자 수를 맞추고, 그 장면 화면으로 옮긴 뒤 짚을 곳으로 스크롤한다.
function enter() {
  const s = STEPS[st.step];
  if (s.needsPeak && store.seller.settings.visitors !== VISITORS) {
    store.seller.settings.visitors = VISITORS;
    toast(`시연 조건에 맞춰 방문자를 ${VISITORS}명으로 바꿨어요`);
  }
  go(s.route(ctx));
  if (s.focus) {
    let tries = 0;
    const find = () => {
      const el = [...document.querySelectorAll("#main h2")].find((x) => x.textContent.includes(s.focus));
      if (el) el.closest("section")?.scrollIntoView({ behavior: "smooth", block: "center" });
      else if (++tries < 30) setTimeout(find, 300);
    };
    setTimeout(find, 300);
  }
  if (st.auto) scheduleAuto();
}

// ── 자동 재생 ──
function scheduleAuto() {
  clearTimeout(autoTimer);
  autoStart = performance.now();
  autoTimer = setTimeout(() => (st.step < STEPS.length - 1 ? move(1) : stopAuto()), stepMs());
  scheduleAutoBarOnly();
}
const stepMs = () => Math.max(8, STEPS[st.step].sec || 8) * 1000;
function startAuto() {
  st.auto = true;
  if (st.step === 0) { st.step = 1; persist(); }
  render();
  enter();
}
function stopAuto() {
  st.auto = false;
  clearTimeout(autoTimer);
  cancelAnimationFrame(autoRaf);
  if (panel) render();
}

// ── 준비 점검 ──
function checks() {
  const S = store.seller;
  const t = ctx.track;
  return [
    { label: "서버 연결", ok: api.online, hint: "python app.py로 서버를 켜고 이 화면을 다시 열어 주세요." },
    {
      label: "시연에 쓸 분석", ok: !!t, picker: ctx.tracks?.length > 1,
      detail: t ? `#${t.id} ${t.name}${t.calibration ? "" : " · 도면 맞추기 전"} · 동선 ${t.summary?.paths ?? "?"}개` : null,
      hint: ctx.tracks === null ? "불러오는 중…" : "동선 스캔에서 매장 영상을 미리 분석해 두세요. 몇 분 걸려요.",
      action: !t && api.online ? { label: "동선 스캔 열기", run: () => go("seller/scan") } : null,
    },
    {
      label: "영상과 도면 맞추기", ok: !!t?.calibration,
      hint: "배치 추천에서 영상과 도면의 같은 지점 4곳을 찍어 두세요.",
      action: t && !t.calibration ? { label: "배치 추천 열기", run: () => go(`seller/insight?track=${t.id}`) } : null,
    },
    ...["A", "B"].map((slot) => ({
      label: `${slot}안 = ${SAMPLE[slot].prefix.split(" · ")[1]}`, ok: S.layouts[slot].name.startsWith(SAMPLE[slot].prefix),
      detail: `지금: ${S.layouts[slot].name}`,
      action: api.online ? { label: `${slot}안 넣기`, run: () => loadSample(slot) } : null,
    })),
    {
      label: `방문자 ${VISITORS}명 (주말 피크)`, ok: S.settings.visitors === VISITORS,
      detail: `지금: ${S.settings.visitors}명 · 새로고침하면 처음 값으로 돌아가요`,
      action: { label: `${VISITORS}명으로`, run: () => { S.settings.visitors = VISITORS; render(); } },
    },
    {
      label: "A안·B안 비교 미리 계산", ok: !!abResults() && S.settings.visitors === VISITORS,
      hint: "장면 6에서 기다리지 않게 미리 돌려 둬요. 1분쯤 걸려요.",
    },
    {
      label: "실측 vs 예측 미리 계산", ok: !!currentCompare(ctx),
      hint: t?.calibration ? "장면 5에서 기다리지 않게 미리 견줘 둬요." : "영상과 도면을 먼저 맞춰야 해요.",
    },
    { label: "화면 폭 1440px 이상", ok: innerWidth >= 1440, detail: `지금 ${innerWidth}px`, hint: "배치 편집·비교는 넓은 화면에서 잘 보여요. 창을 키우거나 확대 비율을 낮춰 주세요." },
  ];
}

// 미리 계산: 방문자 600명으로 A안·B안 시뮬레이션과, 시연 영상의 실측 vs 예측을 돌려 둔다.
// 그러면 장면 5·6에서 기다리지 않고 결과가 바로 뜬다.
let prepping = null; // 진행 중이면 지금 하는 일 문구
async function precompute() {
  const S = store.seller;
  if (prepping) return;
  S.settings.visitors = VISITORS;
  try {
    for (const id of ["A", "B"]) {
      if (resultStatus(id) === "fresh") continue;
      prepping = `${id}안 시뮬레이션 계산 중… 0%`; render();
      const settings = structuredClone(S.settings);
      const result = await simulate(S.layouts[id], settings, { onProgress: (p) => { prepping = `${id}안 시뮬레이션 계산 중… ${Math.round(p * 100)}%`; const el = panel?.querySelector(".tour-prepping"); if (el) el.textContent = prepping; } });
      S.results[id] = { result, settingsKey: settingsKey(settings), layoutVersion: S.layoutVersion[id] };
    }
    const t = ctx.track;
    if (t?.calibration && !currentCompare(ctx)) {
      prepping = "영상 동선과 시뮬레이션 견주는 중… (10초쯤)"; render();
      await runTrackCompare(t.id, t.calibration.slot);
    }
    toast("미리 계산해 뒀어요. 장면 5·6이 바로 떠요.");
  } catch (e) {
    toast(`미리 계산하지 못했어요: ${e.message}`, { tone: "warn", duration: 5000 });
  } finally {
    prepping = null;
    render();
  }
}

async function loadSample(slot) {
  const S = store.seller;
  const L = S.layouts[slot];
  if (!confirm(`${slot}안 슬롯의 지금 배치("${L.name}")를 시연용 예시로 바꿔요.\n지금 배치는 되돌릴 수 없어요. 필요하면 배치 편집에서 JSON으로 먼저 내보내 두세요.\n\n바꿀까요?`)) return;
  try {
    const d = await api.json(`/api/demo/layouts/${SAMPLE[slot].key}`);
    for (const k of Object.keys(L)) if (!(k in d) && k !== "id") delete L[k];
    Object.assign(L, structuredClone(d), { id: slot, updatedAt: Date.now() });
    delete S.results[slot];
    bumpLayout(slot);
    await saveNow(slot);
    emit("layout-replaced", slot);
    toast(`${slot}안에 "${d.name}"을(를) 넣었어요`);
  } catch (e) {
    toast(`예시 배치를 넣지 못했어요: ${e.message}`, { tone: "warn", duration: 5000 });
  }
  render();
}

// ── 그리기 ──
function render() {
  if (!panel) return;
  const s = STEPS[st.step];
  const n = STEPS.length - 1; // 준비 장면은 번호에서 뺀다
  const head = h("div", { class: "tour-head" },
    h("span", { class: "tour-badge" }, icon("play", 12), "시연 모드"),
    h("span", { class: "tour-count num" }, s.prep ? "준비" : `${st.step} / ${n}`),
    h("span", { style: { flex: 1 } }),
    h("button", { class: "icon-btn tour-icon", "aria-pressed": String(!st.script), title: st.script ? "대본 숨기기 (화면 공유할 때)" : "대본 보이기", "aria-label": st.script ? "대본 숨기기" : "대본 보이기",
      onclick: () => { st.script = !st.script; persist(); render(); } }, icon(st.script ? "minus" : "plus", 16)),
    h("button", { class: "icon-btn tour-icon", "aria-label": "시연 모드 닫기", title: "시연 모드 닫기", onclick: close }, icon("x", 16)),
  );
  const title = h("h2", { class: "tour-title" }, s.title, s.sec ? h("span", { class: "tour-sec" }, s.sec >= 60 ? `${s.sec / 60}분` : `${s.sec}초`) : null);

  let main = null;
  if (st.script) {
    if (s.prep) {
      const S = store.seller;
      const list = checks();
      const missing = list.filter((c) => !c.ok && c.action && /넣기|명으로/.test(c.action.label));
      main = h("div", { class: "tour-main" },
        h("p", { class: "tour-todo" }, s.todo),
        h("ul", { class: "tour-checks" }, ...list.map((c) => h("li", { class: c.ok ? "is-ok" : "is-todo" },
          h("span", { class: "tour-check" }, icon(c.ok ? "check" : "minus", 12)),
          h("div", {},
            h("b", {}, c.label),
            c.picker
              ? h("select", { class: "select tour-select", "aria-label": "시연에 쓸 분석", onchange: (e) => pickTrack(Number(e.target.value)) },
                ...ctx.tracks.map((x) => h("option", { value: x.id, selected: x.id === ctx.track?.id }, `#${x.id} ${x.name}${x.calibration ? "" : " · 도면 맞추기 전"}`)))
              : c.detail ? h("span", { class: "t-tiny" }, c.detail) : null,
            !c.ok && c.hint ? h("span", { class: "t-tiny tour-hint" }, c.hint) : null),
          !c.ok && c.action ? h("button", { class: "btn btn-secondary btn-sm", onclick: c.action.run }, c.action.label) : null,
        ))),
        missing.length > 1 ? h("button", { class: "btn btn-secondary btn-sm btn-block", onclick: async () => {
          for (const c of missing) await c.action.run();
        } }, "한 번에 맞추기") : null,
        prepping
          ? h("p", { class: "t-small tour-prepping", role: "status" }, prepping)
          : h("button", { class: "btn btn-primary btn-sm btn-block", disabled: !api.online || (!!abResults() && !!currentCompare(ctx) && S.settings.visitors === VISITORS),
            onclick: precompute }, icon("run", 14), "결과 미리 계산해 두기 (방문자 600명)"),
      );
    } else {
      const facts = s.facts?.(ctx) || [];
      const card = s.card ? renderCard(s.card(ctx)) : null;
      main = h("div", { class: "tour-main" },
        h("p", { class: "tour-label" }, "화면에서"),
        h("p", { class: "tour-todo" }, s.todo),
        card,
        h("p", { class: "tour-label" }, "말할 내용"),
        h("blockquote", { class: "tour-say" }, typeof s.say === "function" ? s.say(ctx) : s.say),
        facts.length ? h("div", { class: "tour-facts" }, ...facts.map((f) => h("span", {}, f))) : null,
      );
    }
  }

  const dots = h("ol", { class: "tour-dots", "aria-label": "장면" }, ...STEPS.map((x, i) => h("li", {},
    h("button", { "aria-current": i === st.step ? "step" : null, "aria-label": `${i ? `${i}. ` : ""}${x.title}`, title: x.title,
      onclick: () => { st.step = i; persist(); render(); enter(); } }))));
  const nav = h("div", { class: "tour-nav" },
    h("button", { class: "btn btn-ghost btn-sm", disabled: st.step === 0, onclick: () => move(-1) }, icon("chevron-left", 15), "이전"),
    dots,
    h("button", { class: "btn btn-primary btn-sm", disabled: st.step === n, onclick: () => move(1) }, st.step === 0 ? "시작" : "다음", icon("chevron-right", 15)),
  );
  const auto = h("div", { class: "tour-auto" },
    h("button", { class: "btn btn-ghost btn-sm", "aria-pressed": String(st.auto), onclick: () => (st.auto ? stopAuto() : startAuto()) },
      icon(st.auto ? "pause" : "play", 13), st.auto ? "자동 재생 멈추기" : "자동 재생"),
    st.auto ? h("span", { class: "tour-auto-bar", "aria-hidden": "true" }, h("i")) : h("span", { class: "t-tiny" }, "리모컨: PageDown / PageUp"),
  );

  panel.classList.toggle("is-compact", !st.script);
  panel.replaceChildren(head, title, main, nav, auto);
  if (st.auto) scheduleAutoBarOnly();
}

// render()가 진행 막대를 새로 만들었을 때 타이머는 그대로 두고 막대만 이어서 그린다.
function scheduleAutoBarOnly() {
  cancelAnimationFrame(autoRaf);
  const ms = stepMs();
  const bar = panel?.querySelector(".tour-auto-bar i");
  const tick = () => {
    if (!st.auto || !bar?.isConnected) return;
    bar.style.width = `${Math.min(100, ((performance.now() - autoStart) / ms) * 100)}%`;
    autoRaf = requestAnimationFrame(tick);
  };
  tick();
}
