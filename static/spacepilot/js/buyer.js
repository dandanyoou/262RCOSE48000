// 구매자 · 팝업 탐색 — 미니어처 도시(또는 단순 지도)와 팝업 목록이 서로 연동되는 화면.
// 지도는 실제 지도 SDK가 아니라 데모 구역 모형이다. 연결 지점: 카카오/네이버 지도 SDK로
// 지도 보기를 바꾸고, 팝업 목록은 GET /popups?bbox=&date=&category= 같은 API로 받는다.

import { createStage } from "./miniature.js";
import { buildCity, cityLayout, renderThumbnail, popupColor } from "./city.js";
import { CITY, POPUPS, CATEGORIES, CATEGORY_COLORS, REGIONS, SAMPLE_REVIEWS, TODAY, daysBetween } from "./data.js";
import { store, persistBuyer, on } from "./store.js";
import { h, $, $$, icon, segmented, emptyState, badge, fmtDate, toISODate, fmtNum, reducedMotion, toast } from "./ui.js";
import { openReviewModal } from "./review.js";
import { interiorView, openInteriorModal, popupInterior } from "./interiors.js";
import { popupEvent, missionsDone, markMission } from "./missions.js";
import { createWalkWorld } from "./walkworld.js";
import { WORLD_CLIP, WORLD_INTRO, WORLD_SEGS } from "./worlddata.js";
import { createSeongsuWalk } from "./seongsuwalk.js";
import { track } from "./cloud.js";
import { buildRealMap } from "./realmap.js";
import { SEONGSU } from "./seongsudata.js";
import { createCloudFx } from "./cloudfx.js";
import { createSkyView } from "./skyview.js";
import { SKY_VIEWS, SKY_ORBITS } from "./skydata.js";
import { STREET_FACADES, STREET_GROUND } from "./streetdata.js";
import { createStoreGame } from "./storegame.js";

// 팝업 건물을 눌렀을 때 틀어 줄 "매장으로 걸어 들어가는" 입장 영상 (데모용 AI 생성). 영상이 준비된 팝업만 적는다.
// 거리 걷기(스크롤월드)에 쓰는 실사 영상과, 길 위의 구간. 지금은 곰돌이 문방구 앞 골목 한 구간만 있다.
const WALK = {
  clip: { src: "media/entry/p08_walk.mp4", poster: "media/entry/p08.jpg", duration: 9.29 },
  stops: [
    { from: 3.6, to: 5.6, popupId: "p08", title: POPUPS.find((x) => x.id === "p08")?.name, label: "입구 · ↑ 키로 들어가기", mark: true },
    { from: 7.6, to: 99, popupId: "p08", title: POPUPS.find((x) => x.id === "p08")?.name, label: "매장 안", action: "매장 둘러보기 · 미션 보기", inside: true, mark: true },
  ],
};
// 실사 스크롤월드: 하늘에서 본 성수 전경 → 상점마다 (내려가기 → 입구 → 매장 안 → 빠져나와 다음 상점 하늘로). 구간 시각은 worlddata.js에서 온다.
const WORLD = {
  clip: WORLD_CLIP,
  segs: WORLD_SEGS,
  stops: [
    ...(WORLD_INTRO ? [{ from: 0, to: WORLD_INTRO, title: "성수 팝업 지구", label: "스크롤해서 상점으로 내려가기" }] : []),
    ...WORLD_SEGS.flatMap((g) => {
      const title = POPUPS.find((p) => p.id === g.id)?.name || "성수 팝업";
      return [
        { from: g.t0, to: g.door, popupId: g.id, title, label: "하늘에서 내려가는 중" },
        { from: g.door, to: g.inside, popupId: g.id, title, label: "입구 · 스크롤해서 들어가기", mark: true },
        { from: g.inside, to: g.leave, popupId: g.id, title, label: "매장 안", action: "매장 안 걸어 다니기 · 미션 하기", inside: true },
        { from: g.leave, to: g.t1, popupId: g.id, title, label: "빠져나와 다음 팝업으로 날아가는 중" },
      ];
    }),
    { from: WORLD_SEGS.at(-1).t1, to: 1e9, title: "성수 팝업 지구", label: "한 바퀴 다 돌았어요" },
  ],
};
// 매장 안 장면에서 미션(구역 id)마다 누를 수 있는 지점. [상점 구간 시작부터의 시각, x, y] — x·y는 영상 화면 기준 0~1이고 카메라 움직임을 따라간다.
WORLD.spots = {
  p08: {
    from: 7.5, to: 9.75,
    wall: [[7.6, 0.582, 0.51], [8.6, 0.574, 0.517], [9.5, 0.574, 0.51]],   // 선반 위 곰 인형
    main: [[7.6, 0.21, 0.21], [8.6, 0.222, 0.19], [9.5, 0.21, 0.18]],       // 벽의 일러스트 액자
    exp: [[7.6, 0.453, 0.53], [8.6, 0.426, 0.555], [9.5, 0.406, 0.54]],     // 가운데 엽서 회전대
    photo: [[7.6, 0.37, 0.75], [8.6, 0.332, 0.8], [9.5, 0.3, 0.82]],        // 앞쪽 일러스트 진열대
  },
};
const ENTRY_CLIPS = { p08: { src: "media/entry/p08.mp4", poster: "media/entry/p08.jpg" } };

// ── 다른 구매자 화면(요즘 뜨는·인기 순위)과 같이 쓰는 도우미 ──────────────────

export const byId = (id) => POPUPS.find((p) => p.id === id);
export const periodText = (p) => `${fmtDate(p.start)} – ${fmtDate(p.end)}`;

// 날짜 기준 상태. 색만으로 구분하지 않도록 항상 문구가 함께 간다.
export function popupStatus(p, date = TODAY) {
  if (date < p.start) {
    const d = daysBetween(date, p.start);
    return { key: "upcoming", label: d === 0 ? "오늘 오픈" : `오픈 예정 · D-${d}`, tone: "outline" };
  }
  if (date > p.end) return { key: "ended", label: "운영 종료", tone: "neutral" };
  const left = daysBetween(date, p.end);
  if (left <= 4) return { key: "ending", label: left === 0 ? "오늘 종료" : `곧 종료 · D-${left}`, tone: "warn" };
  if (daysBetween(p.start, date) <= 3) return { key: "new", label: "새로 오픈", tone: "accent" };
  return { key: "open", label: `D-${left}`, tone: "neutral" };
}
export const statusBadge = (p, date) => {
  const s = popupStatus(p, date);
  return badge(s.label, s.tone, s.key === "ending" ? "clock" : s.key === "new" ? "sparkle" : null);
};

export function ratingText(p) {
  const mine = store.buyer.myReviews[p.id];
  const count = p.reviews + (mine ? 1 : 0);
  if (!count) return h("span", { class: "bx-rating is-empty" }, "후기 없음");
  const avg = mine ? (p.rating * p.reviews + mine.rating) / count : p.rating;
  return h("span", { class: "bx-rating", "aria-label": `평균 별점 ${avg.toFixed(1)}점, 후기 ${count}개` },
    icon("star-fill", 13), h("b", { class: "num" }, avg.toFixed(1)), h("span", { class: "num" }, `(${fmtNum(count)})`));
}

// 대표 이미지: 판매자가 올린 사진이 있으면 첫 장, 없으면 외관 미니어처 렌더.
export function thumbImg(p, cls = "bx-thumb", size) {
  const img = h("img", { class: cls, alt: "", loading: "lazy", decoding: "async" });
  img.src = p.photos?.length ? (size?.width > 400 ? p.photos[0].src : p.photos[0].thumb || p.photos[0].src) : renderThumbnail(p, size);
  return img;
}

// 입장 방식·대기. 오늘 운영 중일 때만 지금 대기 인원을 보여 준다(다른 날짜는 방식만).
export const ENTRY_LABEL = { onsite: "현장 대기만", pre: "사전 예약만", both: "현장 대기 · 사전 예약", free: "대기 없이 입장" };
export function queueSummary(p, date = TODAY) {
  const q = p.queue;
  if (!q) return null;
  const s = popupStatus(p, date);
  const today = daysBetween(TODAY, date) === 0 && s.key !== "upcoming" && s.key !== "ended";
  if (!today) return q.entry === "pre" || q.entry === "both" ? { text: "사전 예약 가능", tone: "outline", icon: "calendar" } : null;
  if (q.entry === "free") return { text: "대기 없음 · 바로 입장", tone: "sage", icon: "check" };
  if (q.entry === "pre") return q.slotsLeft ? { text: `사전 예약 · 오늘 ${q.slotsLeft}자리`, tone: "accent", icon: "calendar" } : { text: "오늘 예약 마감", tone: "neutral", icon: "calendar" };
  return { text: `대기 ${q.waiting}명 · 약 ${q.waitMin}분`, tone: q.waitMin >= 45 ? "warn" : "neutral", icon: "users" };
}
export const queueBadge = (p, date) => { const q = queueSummary(p, date); return q ? badge(q.text, q.tone, q.icon) : null; };

// 저장 버튼 — 같은 팝업의 모든 저장 버튼이 함께 바뀐다.
export function saveButton(p, { label = true, size = 16, className = "" } = {}) {
  const b = h("button", { type: "button", class: `bx-save ${className}`, "data-save": p.id });
  const paint = () => {
    const on = store.buyer.saved.has(p.id);
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", on ? `${p.name} 저장 취소` : `${p.name} 저장`);
    b.replaceChildren(...[icon(on ? "bookmark-fill" : "bookmark", size), label ? h("span", {}, on ? "저장됨" : "저장") : null].filter(Boolean));
  };
  paint();
  b._paint = paint;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    const on = !store.buyer.saved.has(p.id);
    if (on) store.buyer.saved.add(p.id); else store.buyer.saved.delete(p.id);
    persistBuyer();
    for (const other of $$(`[data-save="${p.id}"]`)) other._paint?.();
    toast(on ? `${p.name}을(를) 저장했어요` : "저장을 취소했어요", { duration: 2000 });
  });
  return b;
}

export const catDot = (cat) => h("span", { class: "cat-dot", style: { "--c": CATEGORY_COLORS[cat] }, "aria-hidden": "true" });

// ── 팝업 탐색 화면 ──────────────────────────────────────────────────────────

const SORTS = [
  { value: "saves", label: "저장 많은 순" },
  { value: "ending", label: "종료 임박 순" },
  { value: "new", label: "최근 오픈 순" },
];

export function mount(root, params = {}) {
  root.classList.add("bx");
  const cleanup = [];
  const st = {
    q: "", region: "성수", date: new Date(TODAY), openOnly: true, cats: new Set(), sort: "saves",
    view: (store.buyer.view === "world" ? "mini" : store.buyer.view) || "mini", // 예전 "world"(영상만 보던 미니어처)는 미니어처로 합쳐졌다
    style: store.buyer.worldStyle === "mini" ? "mini" : "real", // 미니어처 보기의 두 모습: "real"(실사 스크롤월드, 기본) | "mini"(3D 모형)
    night: store.buyer.timeOfDay === "night",
    selected: null, hovered: null, detailOpen: false, ready: false, sheet: "half",
  };

  // ── 필터 바 ──
  const searchInput = h("input", {
    type: "search", class: "bx-search-input", placeholder: "지역, 팝업 이름, 브랜드 검색", autocomplete: "off",
    role: "combobox", "aria-expanded": "false", "aria-controls": "bx-suggest", "aria-autocomplete": "list", "aria-label": "지역 또는 팝업 검색",
  });
  const suggest = h("ul", { class: "bx-suggest", id: "bx-suggest", role: "listbox", hidden: true });
  const searchBox = h("div", { class: "bx-search" }, icon("search", 16), searchInput, suggest);

  const dateInput = h("input", { type: "date", class: "bx-date-input", value: toISODate(st.date), "aria-label": "방문 날짜" });
  const dateField = h("label", { class: "bx-date" }, icon("calendar", 16), h("span", { class: "sr-only" }, "방문 날짜"), dateInput);

  const catChips = CATEGORIES.map((c) => h("button", { type: "button", class: "chip", "aria-pressed": "false", "data-cat": c },
    icon("check", 13, "chip-check"), h("span", { class: "swatch", style: { background: CATEGORY_COLORS[c] } }), c));
  const openChip = h("button", { type: "button", class: "chip", "aria-pressed": "true" }, icon("check", 13, "chip-check"), "이 날짜에 운영 중");
  const resetBtn = h("button", { type: "button", class: "btn btn-ghost btn-sm bx-reset", hidden: true }, icon("restart", 14), "초기화");
  const filters = h("div", { class: "bx-filters" },
    h("div", { class: "bx-filters-main" }, searchBox, dateField),
    h("div", { class: "bx-cats", role: "group", "aria-label": "카테고리" }, ...catChips),
    h("div", { class: "bx-filters-end" }, openChip, resetBtn),
  );

  // ── 지도 영역 ──
  const stageEl = h("div", { class: "stage bx-stage" });
  const svgWrap = h("div", { class: "bx-svgmap", hidden: true });
  const tooltip = h("div", { class: "bx-tooltip", role: "tooltip", hidden: true });
  const viewSeg = segmented([{ value: "walk", label: "거리 걷기", icon: "route" }, { value: "mini", label: "하늘에서 보기", icon: "cube" }, { value: "map", label: "지도", icon: "map" }], st.view, (v) => setView(v), { label: "보기 방식", size: "sm" });
  // 하늘에서 보기의 두 모습 — 낮/밤처럼 골라 본다. 실사가 기본.
  const styleSeg = segmented([{ value: "real", label: "실사", icon: "photo" }, { value: "mini", label: "미니어처", icon: "cube" }], st.style, (v) => setStyle(v), { label: "실사와 미니어처", size: "sm" });
  // 시간대: 오전 · 낮 · 노을 · 밤. 거리 걷기와 하늘에서 보기는 네 가지를 다 그리고, 미니어처·지도는 밤만 따로 그린다.
  st.tod = ["morning", "day", "sunset", "night"].includes(store.buyer.timeOfDay) ? store.buyer.timeOfDay : st.night ? "night" : "day";
  const timeSeg = segmented([{ value: "morning", label: "오전", icon: "sunrise" }, { value: "day", label: "낮", icon: "sun" }, { value: "sunset", label: "노을", icon: "sunset" }, { value: "night", label: "밤", icon: "moon" }], st.tod, (v) => setTime(v), { label: "시간대", size: "sm" });
  const homeBtn = h("button", { type: "button", class: "btn btn-secondary btn-sm bx-home", "aria-label": "전체 보기", title: "전체 보기" }, icon("home", 14), h("span", {}, "전체 보기"));
  const zoomIn = h("button", { type: "button", class: "icon-btn is-bordered", "aria-label": "확대" }, icon("plus", 16));
  const zoomOut = h("button", { type: "button", class: "icon-btn is-bordered", "aria-label": "축소" }, icon("minus", 16));
  const regionNotice = h("div", { class: "bx-region-notice", hidden: true });
  const hint = h("p", { class: "bx-hint" }, "팝업 이름·기간·주소는 실제 정보(12/16 확인) · 건물 외관은 AI 이미지");
  const walkEl = h("div", { class: "bx-walk", hidden: true });
  let walk = null; // 거리 걷기는 처음 열 때 만든다 (영상 14MB를 그때 받는다)
  const worldEl = h("div", { class: "bx-walk", hidden: true });
  const skyEl = h("div", { class: "bx-walk", hidden: true });
  let sky = null; // 실사 전경(동서남북)도 처음 열 때 만든다
  let realMode = "sky"; // 실사에서 지금 보는 것: "sky" 성수 전경 | "world" 상점으로 내려간 스크롤월드
  const gameEl = h("div", { class: "bx-game", hidden: true });
  const tour = { order: [], s: 0, to: 0, driving: false, at: null };
  const tourPrev = h("button", { type: "button", class: "icon-btn", "aria-label": "이전 상점" }, icon("chevron-left", 16));
  const tourNext = h("button", { type: "button", class: "icon-btn", "aria-label": "다음 상점" }, icon("chevron-right", 16));
  const tourText = h("div", { class: "bx-tour-text", "aria-live": "polite" });
  const tourEnter = h("button", { type: "button", class: "bx-tour-enter", hidden: true }, icon("door-in", 16), "매장 안으로 들어가기");
  const tourReal = h("button", { type: "button", class: "bx-tour-real", hidden: true }, icon("photo", 15), "실사로 보기");
  const tourBar = h("div", { class: "bx-tour" }, h("div", { class: "bx-tour-actions" }, tourEnter, tourReal), h("div", { class: "bx-tour-nav" }, tourPrev, tourText, tourNext));
  // 실사 월드에서 상점 사이를 건너뛰는 버튼 (스크롤로도 이어서 갈 수 있다)
  const worldPrev = h("button", { type: "button", class: "icon-btn", "aria-label": "이전 상점" }, icon("chevron-left", 16));
  const worldNext = h("button", { type: "button", class: "icon-btn", "aria-label": "다음 상점" }, icon("chevron-right", 16));
  const worldText = h("div", { class: "bx-tour-text", "aria-live": "polite" });
  const worldUp = h("button", { type: "button", class: "bx-world-up" }, icon("chevron-left", 14), "성수 전경으로");
  const worldNav = h("div", { class: "bx-tour-nav bx-world-nav" }, worldPrev, worldText, worldNext);
  let worldAt = -1; // 지금 보고 있는 상점 구간 번호 (-1: 성수 전경)
  function renderWorldNav() {
    const n = WORLD.segs.length, p = worldAt >= 0 ? byId(WORLD.segs[worldAt].id) : null;
    worldText.replaceChildren(...(p
      ? [h("span", { class: "num" }, `${worldAt + 1} / ${n}`), h("b", {}, p.name)]
      : [h("span", {}, `팝업 ${n}곳 · 스크롤하면 상점으로 내려가요`), h("b", {}, "성수 팝업 지구")]));
    worldPrev.disabled = worldAt < 0;
    worldNext.disabled = worldAt >= n - 1;
  }
  const worldJump = (i) => { if (i < 0) world?.jumpTo(0); else if (WORLD.segs[i]) world?.jumpTo(WORLD.segs[i].t0 + 0.05); };
  worldPrev.addEventListener("click", () => worldJump(worldAt - 1));
  worldNext.addEventListener("click", () => worldJump(worldAt + 1));
  worldUp.addEventListener("click", () => showSky());
  let game = null; // 매장 안 걸어 다니기 — 열 때 만들고 나가면 없앤다 (WebGL 컨텍스트를 돌려준다)
  let world = null; // 미니어처(스크롤월드)도 처음 열 때 만든다
  // 스크롤월드 매장 안에서 하는 미션: 상세 패널의 미션과 같은 진행 상태를 쓴다.
  const worldGame = (() => {
    const p = byId("p08"); if (!p) return null;
    const event = popupEvent(p, popupInterior(p)); if (!event) return null;
    const t0 = WORLD.segs.find((g) => g.id === "p08")?.t0; if (t0 == null) return null;
    return { p, event, t0, spots: WORLD.spots.p08, findType: event.missions.find((m) => m.hidden)?.type };
  })();
  const worldHud = h("div", { class: "wk-hud", hidden: true, role: "status" });
  function renderWorldHud() {
    if (!worldGame) return;
    const { p, event } = worldGame, done = missionsDone(p, event), all = done.size === event.missions.length;
    worldHud.classList.toggle("is-complete", all);
    worldHud.replaceChildren(
      h("span", { class: "wk-hud-kind" }, icon(all ? "gift" : "sparkle", 13), event.kind),
      h("b", { class: "wk-hud-title" }, all ? "미션 완료 · 리워드가 열렸어요" : event.title),
      h("div", { class: "wk-hud-row" },
        h("ol", { class: "mx-stamps" }, ...event.missions.map((m) => h("li", { class: done.has(m.id) ? "is-done" : "", title: m.title }, icon(done.has(m.id) ? "check" : m.type.icon, 14)))),
        h("span", { class: "mx-count num" }, h("b", {}, String(done.size)), ` / ${event.missions.length}`)),
      h("span", { class: "wk-hud-tip" }, all ? event.reward : "화면 속 물건을 눌러 찾아보세요"),
    );
    world?.setFound(done);
  }
  const offMissions = on((topic, id) => { if (topic === "missions" && id === worldGame?.p.id) renderWorldHud(); });
  const mapWrap = h("section", { class: "bx-map", "aria-label": "팝업 지도", "data-time": st.night ? "night" : "day", "data-tod": st.tod, "data-view": st.view, "data-style": st.style },
    stageEl, svgWrap, walkEl, worldEl, skyEl, gameEl, tourBar,
    h("div", { class: "bx-map-tl" }, viewSeg, h("span", { class: "bx-place" }, icon("pin", 14), "성수동 · 실제 도로와 건물 위치")),
    h("div", { class: "bx-map-tr" }, styleSeg, timeSeg, homeBtn),
    h("div", { class: "bx-map-br" }, h("div", { class: "bx-zoom" }, zoomIn, zoomOut)),
    h("div", { class: "bx-map-bl" }, hint, h("p", { class: "bx-caption" }, h("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener noreferrer" }, "© OpenStreetMap contributors · ODbL"))),
    regionNotice, tooltip,
  );

  // ── 목록 / 상세 ──
  const listTitle = h("h2", { class: "t-h2" });
  const listSub = h("p", { class: "t-small bx-list-sub" });
  const sortSel = h("select", { class: "select bx-sort", "aria-label": "정렬" }, ...SORTS.map((s) => h("option", { value: s.value }, s.label)));
  const listEl = h("div", { class: "bx-list", role: "list" });
  const detailEl = h("section", { class: "bx-detail", "aria-label": "팝업 상세", hidden: true });
  const handle = h("button", { type: "button", class: "bx-handle", "aria-label": "목록 크기 바꾸기" }, h("span"));
  const side = h("aside", { class: "bx-side", "aria-label": "팝업 목록", "data-sheet": st.sheet },
    handle,
    h("header", { class: "bx-list-head" },
      h("div", {}, listTitle, listSub),
      h("div", { class: "bx-list-tools" }, badge("실제 팝업 · 수치는 데모", "outline"), sortSel),
    ),
    listEl, detailEl,
  );

  root.append(filters, h("div", { class: "bx-body" }, mapWrap, side));

  // ── 3D 장면 ──
  const aspect = Math.max(0.4, stageEl.clientWidth / Math.max(1, stageEl.clientHeight));
  const fov = 28, tan = Math.tan(((fov / 2) * Math.PI) / 180);
  const dist = Math.max(((CITY.radius + .8) * 1.12) / (tan * aspect), ((CITY.radius + .8) * 0.82) / tan);
  const dir = [0.72, 0.84, 1], dl = Math.hypot(...dir);
  const homePos = dir.map((v) => (v / dl) * dist);
  const stage = createStage(stageEl, { orthographic: true, orthoSpan: (CITY.radius + .8)*2, fov, position: homePos, target: [0, 0, 0], minDistance: 18, maxDistance: Math.max(140, dist * 1.25), minPolar: 0.42, maxPolar: 1.18, parallax: 0.35 });
  // 모바일에서는 바텀시트가 장면 아래쪽을 덮는다 — 덮인 만큼 투영 중심을 위로 올려 도시가 보이는 영역 가운데 오게 한다.
  let lastCover = -1;
  stage.frameHooks.add(() => {
    const mobile = matchMedia("(max-width: 760px)").matches;
    let cover = 0;
    if (mobile && typeof side !== "undefined") {
      const sr = stageEl.getBoundingClientRect(), pr = side.getBoundingClientRect();
      cover = Math.round(Math.min(sr.height * 0.7, Math.max(0, sr.bottom - pr.top)));
    }
    if (cover === lastCover) return;
    lastCover = cover;
    const w = stageEl.clientWidth, hh = stageEl.clientHeight;
    if (cover > 0 && w && hh) stage.camera.setViewOffset(w, hh, 0, cover / 2, w, hh);
    else stage.camera.clearViewOffset();
  });
  const city = buildCity(stage);
  if (new URLSearchParams(location.search).has("debug")) window.__bx = { stage, city, get walk() { return walk; }, get sky() { return sky; }, get map() { return map; } }; // 개발용: 콘솔에서 장면을 들여다볼 때만
  stage.labels.cull = true;
  if (st.night) city.setTimeOfDay(1);

  // 팝업 라벨 (키보드로도 고를 수 있는 버튼)
  const labels = new Map();
  for (const p of POPUPS) {
    const entry = city.popups.get(p.id);
    if (!entry) continue;
    const el = h("button", { type: "button", class: "bx-pin-label", "data-id": p.id, "data-model-source": entry.group.userData.assetArchetype || "procedural", "data-company-sign": entry.lot.companySign || null, "aria-pressed": "false", "aria-label": `${p.name}, ${periodText(p)}` },
      h("span", { class: "bx-pin-dot", style: { "--c": popupColor(p) }, "aria-hidden": "true" }, ({"패션":"♧","뷰티·향":"❀","푸드":"♨","라이프스타일":"♧","아트·전시":"✧","캐릭터·굿즈":"♡"})[p.category] || "✧"), h("span", { class: "bx-pin-name" }, p.name));
    el.addEventListener("click", () => select(p.id));
    el.addEventListener("mouseenter", () => setHover(p.id, "label"));
    el.addEventListener("mouseleave", () => setHover(null, "label"));
    el.addEventListener("focus", () => setHover(p.id, "label"));
    el.addEventListener("blur", () => setHover(null, "label"));
    stage.labels.add(p.id, el, entry.anchor, { priority: 1 });
    labels.set(p.id, el);
  }

  // ── 입장 영상: 3D 지도에서 팝업을 누르면 지도 위에 "문 열고 들어가는" 영상을 한 번 틀고, 끝나면 지도로 돌아온다 ──
  let entryClose = null;
  function playEntry(id) {
    const clip = ENTRY_CLIPS[id], p = byId(id);
    if (!clip || !p || st.view !== "mini" || reducedMotion()) return;
    entryClose?.(true);
    const video = h("video", { class: "bx-entry-video", src: clip.src, poster: clip.poster, preload: "auto", playsinline: "", "aria-hidden": "true" });
    video.muted = true;
    const skip = h("button", { type: "button", class: "bx-entry-skip" }, "건너뛰기");
    const box = h("div", { class: "bx-entry", role: "group", "aria-label": `${p.name} 입장 영상` },
      video,
      h("div", { class: "bx-entry-cap" }, h("b", {}, p.name), h("span", {}, "매장으로 들어가는 중")),
      h("span", { class: "bx-entry-note" }, "데모용 AI 생성 영상"),
      skip);
    let done = false;
    const onKey = (e) => { if (e.key === "Escape") close(); };
    const close = (now) => {
      if (done) return;
      done = true; entryClose = null;
      document.removeEventListener("keydown", onKey);
      video.pause();
      if (now === true) { box.remove(); return; }
      box.classList.add("is-leaving");
      setTimeout(() => box.remove(), 450);
    };
    entryClose = close;
    video.addEventListener("ended", () => setTimeout(close, 350));
    video.addEventListener("error", () => close(true));
    skip.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    mapWrap.append(box);
    tooltip.hidden = true;
    video.play().catch(() => close(true)); // 자동 재생이 막힌 환경이면 그냥 넘어간다
  }

  // 캔버스 위 마우스: 건물 위면 띄우고 툴팁, 클릭(드래그 아님)이면 선택
  let raf = 0, lastEvt = null, down = null;
  const canvas = stage.renderer.domElement;
  const onMove = (e) => {
    lastEvt = e;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      if (stage.dragging || !lastEvt) return;
      const id = city.pick(lastEvt);
      const ok = id && visibleIds.has(id);
      setHover(ok ? id : null, "canvas");
      if (ok) showTooltip(byId(id), lastEvt); else tooltip.hidden = true;
      canvas.style.cursor = ok ? "pointer" : "";
    });
  };
  const onLeave = () => { tooltip.hidden = true; if (hoverSrc === "canvas") setHover(null, "canvas"); };
  const onDown = (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; };
  const onUp = (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 6) return;
    const id = city.pick(e);
    if (id && visibleIds.has(id)) select(id);
  };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);

  function showTooltip(p, e) {
    const r = mapWrap.getBoundingClientRect();
    const s = popupStatus(p, st.date);
    tooltip.replaceChildren(
      h("b", {}, p.name),
      h("span", {}, `${periodText(p)} · ${p.hours}`),
      h("span", { class: "bx-tooltip-status" }, s.label),
    );
    tooltip.hidden = false;
    const x = Math.min(r.width - 220, e.clientX - r.left + 14), y = Math.max(8, e.clientY - r.top - 12);
    tooltip.style.transform = `translate(${x}px, ${y}px) translateY(-100%)`;
  }

  // ── 단순 지도(SVG) ──
  // 실제 성수동 도로·건물(OpenStreetMap) 위에, 거리 걷기와 같은 좌표(가게 문 위치)로 핀을 올린다.
  const map = buildRealMap(svgWrap, {
    popups: SEONGSU.lots.filter((l) => l.pop && byId(l.k)).map((l) => ({ id: l.k, name: byId(l.k).name, color: popupColor(byId(l.k)), x: l.door[0], z: l.door[1] })),
    insets: () => {
      // 휴대폰에서는 아래 시트가 지도를 덮는다: 덮인 만큼을 빼고 가운데를 잡는다
      const mobile = matchMedia("(max-width: 760px)").matches;
      if (!mobile || typeof side === "undefined") return { top: 104, right: 30, bottom: 60, left: 30 };
      const mr = svgWrap.getBoundingClientRect(), pr = side.getBoundingClientRect();
      return { top: 104, right: 14, left: 14, bottom: Math.round(Math.min(mr.height * 0.7, Math.max(0, mr.bottom - pr.top))) + 10 };
    },
    onSelect: (id) => select(id),
    onHover: (id) => setHover(id, "map"),
    onViewport: () => { if (st.view === "map") renderList(); },
    onDescend: (id) => descendToStreet(id),
    nameOf: (id) => byId(id)?.name,
  });

  // ── 상태 반영 ──
  let visibleIds = new Set();
  let hoverSrc = null;

  function matches(p) {
    if (st.region !== "성수") return false;
    if (st.q) {
      const q = st.q.toLowerCase();
      if (![p.name, p.brand, p.category, p.address].some((v) => v.toLowerCase().includes(q))) return false;
    }
    if (st.cats.size && !st.cats.has(p.category)) return false;
    if (st.openOnly && (st.date < p.start || st.date > p.end)) return false;
    return true;
  }

  function sorted(list) {
    const by = {
      saves: (a, b) => b.savesWeek - a.savesWeek,
      ending: (a, b) => a.end - b.end,
      new: (a, b) => b.start - a.start,
    }[st.sort];
    return [...list].sort(by);
  }

  // ── 미니어처 투어: 스크롤하면 카메라가 상점으로 내려갔다가, 빠져나와 지도 위를 날아 다음 상점으로 간다 ──
  // s: 0 = 지구 전체, k = k번째 상점 앞. 상점 순서는 가까운 곳끼리 이어 지도를 한 바퀴 돈다.
  const ZIN = 2.7, ZFLY = 1.15;
  const smooth = (u) => u * u * (3 - 2 * u);
  function tourRebuild() {
    const pt = (id) => city.popups.get(id).lot;
    const rest = new Set(POPUPS.filter((p) => visibleIds.has(p.id) && city.popups.get(p.id)).map((p) => p.id));
    const order = [];
    let cur = null;
    for (const id of rest) if (cur == null || pt(id).x + pt(id).z * 0.4 < pt(cur).x + pt(cur).z * 0.4) cur = id;
    while (cur != null) {
      order.push(cur); rest.delete(cur);
      let best = null, bd = Infinity;
      for (const id of rest) { const d = Math.hypot(pt(id).x - pt(cur).x, pt(id).z - pt(cur).z); if (d < bd) { bd = d; best = id; } }
      cur = best;
    }
    const keep = tour.at ? order.indexOf(tour.at) + 1 : 0;
    tour.order = order; tour.s = tour.to = keep; if (!keep) tour.at = null;
    renderTour();
  }
  function tourPose(s) {
    const n = tour.order.length, pt = (k) => city.popups.get(tour.order[k - 1]).lot;
    if (!n || s <= 0) return { x: 0, z: 0, zoom: 1 };
    const k = Math.min(n, Math.floor(s)), u = smooth(Math.min(1, Math.max(0, (s - k - 0.1) / 0.8))); // 상점 앞에서는 잠깐 머문다
    if (k === 0) { const b = pt(1); return { x: b.x * u, z: b.z * u, zoom: 1 + (ZIN - 1) * u }; }
    if (k >= n) return { x: pt(n).x, z: pt(n).z, zoom: ZIN };
    const a = pt(k), b = pt(k + 1), far = Math.min(1, Math.hypot(b.x - a.x, b.z - a.z) / 7);
    return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, zoom: ZIN + (ZFLY - ZIN) * Math.sin(Math.PI * u) * far }; // 빠져나왔다가 다시 내려간다
  }
  function tourGo(k) {
    tour.to = Math.max(0, Math.min(tour.order.length, k));
    tour.driving = true;
    renderTour();
  }
  function tourArrive() {
    const k = Math.round(tour.s), id = k ? tour.order[k - 1] : null;
    tour.at = id;
    if (id && st.selected !== id) select(id, { fly: false, from: "tour" });
    renderTour();
  }
  function renderTour() {
    const n = tour.order.length, k = Math.round(tour.to), p = k ? byId(tour.order[k - 1]) : null;
    tourText.replaceChildren(...(p
      ? [h("span", { class: "num" }, `${k} / ${n}`), h("b", {}, p.name)]
      : [h("span", {}, n ? `팝업 ${n}곳 · 스크롤하면 상점으로 내려가요` : "조건에 맞는 팝업이 없어요"), h("b", {}, "성수 팝업 지구")]));
    tourPrev.disabled = k <= 0;
    tourNext.disabled = k >= n;
    const here = !tour.driving && p && tour.at === p.id;
    tourEnter.hidden = !here;
    tourReal.hidden = !(here && WORLD.stops.some((s) => s.popupId === p.id));
  }
  tourPrev.addEventListener("click", () => tourGo(Math.round(tour.to) - 1));
  tourNext.addEventListener("click", () => tourGo(Math.round(tour.to) + 1));
  tourEnter.addEventListener("click", () => openGame(byId(tour.at)));
  tourReal.addEventListener("click", () => { const id = tour.at; realMode = "sky"; setStyle("real"); if (id) select(id, { fly: false }); });
  let wheelIdle = 0;
  stageEl.addEventListener("wheel", (e) => {
    if (st.view !== "mini" || st.style !== "mini") return;
    e.preventDefault();
    tour.to = Math.max(0, Math.min(tour.order.length, tour.to + e.deltaY * (e.deltaMode ? 0.06 : 0.0022)));
    tour.driving = true;
    renderTour();
    clearTimeout(wheelIdle);
    wheelIdle = setTimeout(() => tourGo(Math.round(tour.to)), 320); // 손을 떼면 가까운 상점 앞에 멈춘다
  }, { passive: false });
  stage.controls.enableZoom = false; // 스크롤은 투어가 쓴다 (확대·축소는 오른쪽 아래 버튼)
  stage.frameHooks.add((dt) => {
    if (!tour.driving) return;
    tour.s += (tour.to - tour.s) * (1 - Math.pow(0.004, dt));
    const settled = Math.abs(tour.to - tour.s) < 0.004;
    if (settled) tour.s = tour.to;
    const pose = tourPose(tour.s), cam = stage.camera, tg = stage.controls.target, k = 1 - Math.pow(0.0002, dt);
    const dx = (pose.x - tg.x) * k, dy = (0.6 - tg.y) * k, dz = (pose.z - tg.z) * k;
    tg.x += dx; tg.y += dy; tg.z += dz;
    cam.position.x += dx; cam.position.y += dy; cam.position.z += dz; // 드래그로 돌려 놓은 방향은 그대로 둔다
    cam.zoom += (pose.zoom - cam.zoom) * k;
    cam.updateProjectionMatrix();
    if (settled && Math.hypot(pose.x - tg.x, pose.z - tg.z) < 0.03 && Math.abs(pose.zoom - cam.zoom) < 0.01 && Number.isInteger(tour.to)) { tour.driving = false; tourArrive(); }
  });

  function applyFilters() {
    const filtered = POPUPS.filter(matches);
    visibleIds = new Set(filtered.map((p) => p.id));
    for (const [id, el] of labels) el.hidden = !visibleIds.has(id);
    map.setVisible(visibleIds);
    sky?.setVisible(visibleIds);
    tourRebuild();
    if (st.selected && !visibleIds.has(st.selected)) closeDetail();
    for (const c of catChips) c.setAttribute("aria-pressed", String(st.cats.has(c.dataset.cat)));
    openChip.setAttribute("aria-pressed", String(st.openOnly));
    const dirty = st.q || st.region !== "성수" || st.cats.size || !st.openOnly || toISODate(st.date) !== toISODate(TODAY);
    resetBtn.hidden = !dirty;
    regionNotice.hidden = st.region === "성수";
    if (st.region !== "성수") {
      regionNotice.replaceChildren(icon("info", 16), h("span", {}, `${st.region} 구역은 아직 모형이 없어요. 지금 보이는 곳은 성수예요.`));
    }
    renderList();
  }

  function renderList() {
    if (!st.ready) return;
    let list = sorted(POPUPS.filter((p) => visibleIds.has(p.id)));
    const inMap = st.view === "map";
    if (inMap) list = list.filter((p) => map.inViewport(p.id));
    listTitle.textContent = st.region === "성수" ? `성수 팝업 ${list.length}곳` : `${st.region} 팝업`;
    listSub.textContent = inMap
      ? `지도 범위 안 · ${fmtDate(st.date)} 기준`
      : `${st.openOnly ? `${fmtDate(st.date)}에 운영 중` : "기간 상관없이 전체"}${st.cats.size ? ` · ${[...st.cats].join(", ")}` : ""}`;
    if (st.region !== "성수") {
      listEl.replaceChildren(emptyState({
        icon: "map", title: `${st.region}에는 아직 데모 데이터가 없어요`,
        body: "이 프로토타입은 성수 구역만 모형으로 만들어 두었어요. 실제 서비스에서는 지역별 팝업 API를 연결합니다.",
        action: { label: "성수 보기", onClick: () => { searchInput.value = ""; st.region = "성수"; st.q = ""; applyFilters(); } },
      }));
      return;
    }
    if (!list.length) {
      listEl.replaceChildren(emptyState({
        icon: "filter",
        title: inMap ? "지도 범위 안에 맞는 팝업이 없어요" : "조건에 맞는 팝업이 없어요",
        body: inMap ? "지도를 옮기거나 축소해 보세요." : "날짜를 바꾸거나 카테고리를 줄여 보세요.",
        action: inMap ? { label: "전체 보기", onClick: () => map.reset() } : { label: "필터 초기화", onClick: resetFilters },
      }));
      return;
    }
    listEl.replaceChildren(...list.map(card));
  }

  function card(p) {
    const el = h("article", { class: "bx-card", role: "listitem", "data-id": p.id },
      h("button", { type: "button", class: "bx-card-main", "aria-label": `${p.name} 자세히 보기`, "aria-current": st.selected === p.id ? "true" : null },
        h("div", { class: "bx-thumb-wrap" }, thumbImg(p)),
        h("div", { class: "bx-card-text" },
          h("p", { class: "bx-card-cat" }, catDot(p.category), `${p.category} · ${p.brand}`),
          h("h3", { class: "bx-card-name" }, p.name),
          h("p", { class: "bx-card-period num" }, `${periodText(p)} · ${p.hours}`),
          h("div", { class: "bx-card-meta" }, statusBadge(p, st.date), queueBadge(p, st.date), ratingText(p)),
        ),
      ),
      saveButton(p, { label: false, size: 17, className: "bx-card-save" }),
    );
    el.classList.toggle("is-selected", st.selected === p.id);
    el.addEventListener("mouseenter", () => setHover(p.id, "card"));
    el.addEventListener("mouseleave", () => setHover(null, "card"));
    el.addEventListener("focusin", () => setHover(p.id, "card"));
    el.addEventListener("focusout", () => setHover(null, "card"));
    el.querySelector(".bx-card-main").addEventListener("click", () => select(p.id, { from: "list" }));
    return el;
  }

  function setHover(id, src) {
    if (id === null && src !== hoverSrc) return; // 다른 곳의 호버를 지우지 않는다
    if (st.hovered === id) { hoverSrc = id ? src : null; return; }
    if (st.hovered) {
      city.popups.get(st.hovered)?.setHover(false);
      labels.get(st.hovered)?.classList.remove("is-hover");
      stage.labels.setPriority(st.hovered, st.hovered === st.selected ? 10 : 1);
      $(`.bx-card[data-id="${st.hovered}"]`, listEl)?.classList.remove("is-hover");
      map.setHover(null);
    }
    st.hovered = id;
    hoverSrc = id ? src : null;
    if (id) {
      city.popups.get(id)?.setHover(true);
      labels.get(id)?.classList.add("is-hover");
      stage.labels.setPriority(id, 10);
      if (src !== "card") $(`.bx-card[data-id="${id}"]`, listEl)?.classList.add("is-hover");
      map.setHover(id);
    }
  }

  function select(id, { from, fly = true } = {}) {
    const p = byId(id);
    if (!p) return;
    if (st.selected && st.selected !== id) {
      city.popups.get(st.selected)?.setSelected(false);
      const old = labels.get(st.selected);
      if (old) { old.classList.remove("is-selected"); old.setAttribute("aria-pressed", "false"); old.querySelector(".bx-pin-check")?.remove(); }
      stage.labels.setPriority(st.selected, 1);
    }
    st.selected = id;
    city.popups.get(id)?.setSelected(true);
    const lab = labels.get(id);
    if (lab && !lab.classList.contains("is-selected")) {
      lab.classList.add("is-selected");
      lab.setAttribute("aria-pressed", "true");
      lab.prepend(h("span", { class: "bx-pin-check" }, icon("check", 12)));
    }
    stage.labels.setPriority(id, 10);
    stage.labels.remeasure();
    map.setSelected(id);
    for (const c of $$(".bx-card", listEl)) {
      const on = c.dataset.id === id;
      c.classList.toggle("is-selected", on);
      c.querySelector(".bx-card-main")?.setAttribute("aria-current", on ? "true" : "false"); // 로딩 중 스켈레톤 카드에는 버튼이 없다
    }
    if (from !== "list") $(`.bx-card[data-id="${id}"]`, listEl)?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    if (fly && st.view === "mini") {
      const k = tour.order.indexOf(id) + 1; // 투어의 그 상점 자리로 날아간다
      if (k) tourGo(k);
      const i = WORLD.segs.findIndex((g) => g.id === id); // 실사 월드에서는 그 상점 하늘로 건너뛴다
      if (st.style === "real" && realMode === "world" && i >= 0 && i !== worldAt) worldJump(i);
    }
    sky?.setSelected(id);
    if (st.view === "map") map.focus(id);
    if (fly && st.view === "walk" && gameEl.hidden) walk?.walkTo?.(id); // 거리 걷기에서는 그 가게 문 앞으로 걸어간다
    openDetail(p);
  }

  function clearSelection() {
    if (!st.selected) return;
    const id = st.selected;
    st.selected = null;
    city.popups.get(id)?.setSelected(false);
    const lab = labels.get(id);
    if (lab) { lab.classList.remove("is-selected"); lab.setAttribute("aria-pressed", "false"); lab.querySelector(".bx-pin-check")?.remove(); }
    stage.labels.setPriority(id, 1);
    stage.labels.remeasure();
    map.setSelected(null);
    for (const c of $$(".bx-card", listEl)) { c.classList.remove("is-selected"); c.querySelector(".bx-card-main")?.setAttribute("aria-current", "false"); }
  }

  // ── 상세 패널 ──
  let detailTimer = 0;
  let interior = null; // 상세 패널의 내부 구성(3D/평면도)
  function openDetail(p) {
    clearTimeout(detailTimer);
    renderDetail(p);
    detailEl.hidden = false;
    side.classList.add("has-detail");
    if (matchMedia("(max-width: 760px)").matches && st.sheet === "collapsed") setSheet("half");
    requestAnimationFrame(() => detailEl.classList.add("in"));
    st.detailOpen = true;
    $(".bx-detail-back", detailEl)?.focus({ preventScroll: true });
  }
  function closeDetail({ focusCard = true } = {}) {
    if (!st.detailOpen) { clearSelection(); return; }
    const id = st.selected;
    st.detailOpen = false;
    detailEl.classList.remove("in");
    side.classList.remove("has-detail");
    detailTimer = setTimeout(() => { detailEl.hidden = true; interior?.dispose(); interior = null; }, reducedMotion() ? 0 : 380);
    clearSelection();
    if (focusCard && id) $(`.bx-card[data-id="${id}"] .bx-card-main`, listEl)?.focus({ preventScroll: true });
  }

  function renderDetail(p) {
    track("view", { popup: p.id });
    const mine = store.buyer.myReviews[p.id];
    const s = popupStatus(p, st.date);
    const tags = Object.entries(p.tags).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const maxTag = tags[0]?.[1] || 1;
    const samples = SAMPLE_REVIEWS[p.id] || [];
    const reviewCount = p.reviews + (mine ? 1 : 0);
    interior?.dispose();
    interior = interiorView(p);
    const iv = interior;

    const writeBtn = h("button", { type: "button", class: "btn btn-accent" }, icon("edit", 15), mine ? "후기 다시 쓰기" : "후기 쓰기");
    writeBtn.addEventListener("click", () => openReviewModal(p, {
      onSubmitted: () => { renderDetail(p); renderList(); },
    }));

    detailEl.replaceChildren(
      h("div", { class: "bx-detail-bar" },
        h("button", { type: "button", class: "btn btn-ghost btn-sm bx-detail-back", onclick: () => closeDetail() }, icon("chevron-left", 16), "목록"),
        badge("실제 팝업 · 수치는 데모", "outline"),
      ),
      h("div", { class: "bx-detail-scroll" },
        heroGallery(p),
        h("div", { class: "bx-detail-head" },
          h("p", { class: "bx-card-cat" }, catDot(p.category), `${p.category} · ${p.brand}`),
          h("h2", { class: "t-title" }, p.name),
          h("p", { class: "t-body" }, p.desc),
          h("p", { class: "t-tiny bx-demo-note" }, "이름·기간·주소는 공개 게시물(팝가·위픽레터, 12/16 확인)의 실제 팝업 정보예요. 저장·후기·대기 수치와 사진·3D 공간은 데모용이고, 브랜드와 제휴한 서비스가 아닙니다."),
        ),
        h("div", { class: "bx-detail-actions" }, saveButton(p, { className: "btn btn-secondary" }), writeBtn),
        queueSection(p, st.date),
        h("dl", { class: "bx-facts" },
          h("div", { class: "kv" }, h("dt", {}, icon("pin", 14), "장소"), h("dd", {}, p.address)),
          h("div", { class: "kv" }, h("dt", {}, icon("calendar", 14), "운영 기간"), h("dd", { class: "num" }, `${periodText(p)}`)),
          h("div", { class: "kv" }, h("dt", {}, icon("clock", 14), "영업시간"), h("dd", { class: "num" }, p.hours)),
          h("div", { class: "kv" }, h("dt", {}, icon("info", 14), "상태"), h("dd", {}, badge(s.label, s.tone))),
        ),
        h("section", { class: "bx-interior", "aria-label": "내부 구성" },
          h("div", { class: "section-head" },
            h("h3", { class: "t-h3" }, "내부 구성"),
            h("div", { class: "bx-interior-end" },
              h("span", { class: "t-tiny" }, "데모 배치 · 이벤트"),
              h("button", { type: "button", class: "btn btn-secondary btn-sm", onclick: () => openGame(p) }, icon("person", 14), "걸어서 둘러보기"),
              h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => openInteriorModal(p, { mode: iv.mode, layer: iv.layer }) }, icon("external", 14), "크게 보기"),
            ),
          ),
          iv.el,
        ),
        h("div", { class: "bx-route" },
          h("button", { type: "button", class: "btn btn-secondary btn-sm", disabled: true }, icon("route", 14), "길찾기"),
          h("p", { class: "t-tiny" }, "지도 서비스 연동 후 제공 — 연결 지점: 카카오/네이버 지도 SDK"),
        ),
        h("section", { class: "bx-reviews" },
          h("div", { class: "section-head" },
            h("h3", { class: "t-h3" }, "후기 요약"),
            h("span", { class: "t-tiny" }, "데모 데이터"),
          ),
          reviewCount
            ? h("div", { class: "bx-review-summary" },
              h("div", { class: "bx-review-score" }, h("b", { class: "num" }, (mine ? (p.rating * p.reviews + mine.rating) / reviewCount : p.rating).toFixed(1)), stars(mine ? Math.round(((p.rating * p.reviews + mine.rating) / reviewCount)) : Math.round(p.rating)), h("span", { class: "t-tiny num" }, `후기 ${fmtNum(reviewCount)}개`)),
              h("ul", { class: "bx-tagbars" }, ...tags.map(([t, n]) => h("li", {},
                h("span", { class: "bx-tagbar-label" }, t),
                h("span", { class: "bx-tagbar-track", "aria-hidden": "true" }, h("span", { style: { width: `${Math.max(6, (n / maxTag) * 100)}%` } })),
                h("span", { class: "bx-tagbar-n num" }, `${n}`),
              ))),
            )
            : null,
          mine ? reviewItem({ ...mine, author: "나", mine: true }) : null,
          samples.length
            ? h("div", { class: "bx-review-list" }, ...samples.map((r) => reviewItem(r)))
            : (!mine ? emptyState({ icon: "edit", title: "아직 후기가 없어요", body: "다녀왔다면 첫 후기를 남겨 주세요." }) : null),
        ),
      ),
    );
  }

  // ── 필터 이벤트 ──
  let suggestIdx = -1, suggestItems = [];
  function renderSuggest() {
    const q = searchInput.value.trim();
    const regions = REGIONS.filter((r) => !q || r.includes(q));
    const pops = q ? POPUPS.filter((p) => [p.name, p.brand, p.category].some((v) => v.toLowerCase().includes(q.toLowerCase()))).slice(0, 5) : [];
    suggestItems = [
      ...regions.map((r) => ({ type: "region", value: r, label: r, note: r === "성수" ? "데모 구역" : "데이터 없음" })),
      ...pops.map((p) => ({ type: "popup", value: p.id, label: p.name, note: `${p.category} · ${p.brand}` })),
    ];
    suggestIdx = -1;
    if (!suggestItems.length) { suggest.hidden = true; searchInput.setAttribute("aria-expanded", "false"); return; }
    let lastType = null;
    const nodes = [];
    suggestItems.forEach((it, i) => {
      if (it.type !== lastType) {
        nodes.push(h("li", { class: "bx-suggest-group", role: "presentation" }, it.type === "region" ? "지역" : "팝업"));
        lastType = it.type;
      }
      nodes.push(h("li", { role: "option", id: `bx-sg-${i}`, class: "bx-suggest-item", "aria-selected": "false", onmousedown: (e) => { e.preventDefault(); pick(i); } },
        icon(it.type === "region" ? "pin" : "sparkle", 14), h("span", {}, it.label), h("span", { class: "t-tiny" }, it.note)));
    });
    suggest.replaceChildren(...nodes);
    suggest.hidden = false;
    searchInput.setAttribute("aria-expanded", "true");
  }
  function markSuggest() {
    $$(".bx-suggest-item", suggest).forEach((n) => n.setAttribute("aria-selected", String(n.id === `bx-sg-${suggestIdx}`)));
    searchInput.setAttribute("aria-activedescendant", suggestIdx >= 0 ? `bx-sg-${suggestIdx}` : "");
  }
  function pick(i) {
    const it = suggestItems[i];
    suggest.hidden = true;
    searchInput.setAttribute("aria-expanded", "false");
    if (it.type === "region") { st.region = it.value; st.q = ""; searchInput.value = it.value; applyFilters(); }
    else { searchInput.value = ""; st.q = ""; st.region = "성수"; applyFilters(); select(it.value); }
  }
  function commitSearch() {
    const v = searchInput.value.trim();
    if (REGIONS.includes(v)) { st.region = v; st.q = ""; } else { st.region = "성수"; st.q = v; }
    applyFilters();
  }
  searchInput.addEventListener("input", () => { renderSuggest(); clearTimeout(searchInput._t); searchInput._t = setTimeout(commitSearch, 220); });
  searchInput.addEventListener("focus", renderSuggest);
  searchInput.addEventListener("blur", () => setTimeout(() => { suggest.hidden = true; searchInput.setAttribute("aria-expanded", "false"); }, 120));
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (suggest.hidden) renderSuggest();
      e.preventDefault();
      suggestIdx = (suggestIdx + (e.key === "ArrowDown" ? 1 : -1) + suggestItems.length) % suggestItems.length;
      markSuggest();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (suggestIdx >= 0) pick(suggestIdx); else { suggest.hidden = true; commitSearch(); }
    } else if (e.key === "Escape") { suggest.hidden = true; searchInput.setAttribute("aria-expanded", "false"); }
  });
  dateInput.addEventListener("change", () => {
    const [y, m, d] = dateInput.value.split("-").map(Number);
    st.date = dateInput.value ? new Date(y, m - 1, d) : new Date(TODAY);
    applyFilters();
  });
  for (const c of catChips) c.addEventListener("click", () => { const k = c.dataset.cat; if (st.cats.has(k)) st.cats.delete(k); else st.cats.add(k); applyFilters(); });
  openChip.addEventListener("click", () => { st.openOnly = !st.openOnly; applyFilters(); });
  function resetFilters() {
    st.q = ""; st.region = "성수"; st.cats.clear(); st.openOnly = true; st.date = new Date(TODAY);
    searchInput.value = ""; dateInput.value = toISODate(TODAY);
    applyFilters();
  }
  resetBtn.addEventListener("click", resetFilters);
  sortSel.addEventListener("change", () => { st.sort = sortSel.value; renderList(); });

  // ── 보기 전환 ──
  // 매장 안 걸어 다니기: 지도 자리에 3D 매장을 띄우고, 뒤에서 돌던 영상·도시 장면은 멈춘다.
  function openGame(p) {
    track("enter", { popup: p?.id });
    if (!p) return;
    closeGame(false);
    if (st.selected !== p.id) select(p.id, { fly: false });
    walk?.stop(); world?.stop(); sky?.stop(); stage.stop(); entryClose?.(true);
    gameEl.hidden = false;
    mapWrap.classList.add("is-gaming");
    try { game = createStoreGame(gameEl, p, { onExit: () => closeGame(), color: popupColor(p) }); }
    catch (err) { console.warn("매장 안 3D 장면을 만들 수 없어요", err); closeGame(); toast("이 기기에서는 3D 매장을 열 수 없어요. 내부 구성에서 미션을 확인해 주세요.", { duration: 3200 }); }
  }
  function closeGame(restore = true) {
    if (!game && gameEl.hidden) return;
    game?.dispose(); game = null;
    gameEl.replaceChildren(); gameEl.hidden = true;
    mapWrap.classList.remove("is-gaming");
    if (restore) setView(st.view);
  }
  // 실사 스크롤월드: 하늘에서 보기의 기본 모습. 처음 열 때 만들고(영상을 그때 받는다) 다른 보기로 가면 멈춘다.
  function ensureWorld() {
    if (world) return world;
    world = createWalkWorld(worldEl, {
        clip: WORLD.clip, look: false, speed: 2.4, wheel: 0.0075,
        caption: { title: "성수 팝업 지구", sub: "스크롤해서 상점으로 내려가기" },
        hints: ["내려가기", "돌아가기"], loadingText: "성수를 불러오는 중…",
        label: "성수 실사 월드. 스크롤이나 방향키 위아래로 상점에 들어갔다 나와 다음 상점으로 날아가요.",
        stops: WORLD.stops.map((s) => ({ ...s, onAction: () => openGame(byId(s.popupId)) })),
        onStop: (s) => {
          worldHud.hidden = !(s?.inside && s.popupId === worldGame?.p.id);
          const i = s?.popupId ? WORLD.segs.findIndex((g) => g.id === s.popupId) : -1;
          if (i !== worldAt) { worldAt = i; renderWorldNav(); }
          if (s?.inside && st.selected !== s.popupId) select(s.popupId, { fly: false });
        },
        hotspots: worldGame ? worldGame.event.missions.filter((m) => worldGame.spots[m.id]).map((m) => ({ id: m.id, from: worldGame.t0 + worldGame.spots.from, to: worldGame.t0 + worldGame.spots.to, keys: worldGame.spots[m.id].map(([t, x, y]) => [worldGame.t0 + t, x, y]), label: m.title, icon: m.type.icon, hidden: m.type === worldGame.findType })) : [],
        onHotspot: (s) => {
          const { p, event } = worldGame;
          if (missionsDone(p, event).has(s.id)) { toast(`이미 찾았어요 · ${s.label}`, { duration: 1400 }); return; }
          const next = markMission(p, event, s.id, true);
          if (next.size === event.missions.length) toast(`미션 완료! 리워드가 열렸어요 — ${event.reward}`, { tone: "success", duration: 3600 });
          else toast(`찾았다! ${s.label} · 스탬프 ${next.size}/${event.missions.length}`, { tone: "success", duration: 2000 });
        },
    });
    world.el.append(worldHud, worldNav, worldUp);
    renderWorldHud(); renderWorldNav();
    return world;
  }
  // 실사 전경: 동서남북 네 방향에서 내려다본 성수. 핀을 누르면 그 상점으로 내려간다.
  function ensureSky() {
    if (sky) return sky;
    sky = createSkyView(skyEl, {
      views: SKY_VIEWS,
      orbits: SKY_ORBITS,
      popups: POPUPS.map((p) => ({ id: p.id, name: p.name, sub: p.category, color: popupColor(p) })),
      onPick: (id) => select(id, { fly: false }),
      onDive: (id) => diveTo(id),
      onDescend: (id) => descendToStreet(id),
      onDescendStart: () => { cameFrom = "sky"; ensureFx().cover(1); },
      onDescProgress: (d) => { if (!landing && st.view !== "walk") ensureFx().hint(d * 0.9, 1); },
      onTour: WORLD.segs.length > 1 ? () => { realMode = "world"; setView("mini"); worldJump(-1); } : null,
    });
    sky.setTimeOfDay?.(st.tod);
    sky.setVisible(visibleIds);
    if (st.selected) sky.setSelected(st.selected);
    return sky;
  }
  // 전경에서 상점으로 내려간다: 그 상점의 스크롤월드 구간이 있으면 거기로, 없으면 바로 매장 안으로.
  function diveTo(id) {
    const i = WORLD.segs.findIndex((g) => g.id === id);
    if (i < 0) { openGame(byId(id)); return; }
    realMode = "world";
    setView("mini");
    worldJump(i);
  }
  // 전경(또는 지도)에서 계속 확대해 내려왔을 때: 구름을 뚫고 내려가 그 가게 앞 거리에 내려앉는다.
  // 거리에서 다시 축소하면(아래로 스크롤·두 손가락 오므리기) 구름 위로 올라가 떠났던 화면으로 돌아온다.
  let landing = false, cameFrom = "sky", fx = null;
  const ensureFx = () => { fx ??= createCloudFx(mapWrap); fx.setTone(st.tod); return fx; };
  function descendToStreet(id) {
    if (landing || st.view === "walk") return;
    landing = true;
    if (st.view === "map") cameFrom = "map";
    ensureFx().cover(1).then(() => {
      select(id, { fly: false });
      setView("walk");
      walk?.landAt?.(id, { sky: true });
      setTimeout(() => ensureFx().reveal().then(() => { landing = false; }), 140); // 건물 사진이 올라올 틈을 조금 준다
    });
  }
  function ascendToSky(id) {
    if (landing) return;
    landing = true;
    ensureFx().cover(-1).then(() => {
      if (cameFrom === "map") { if (id) select(id, { fly: false }); setView("map"); }
      else {
        realMode = "sky"; st.style = "real"; store.buyer.worldStyle = "real"; styleSeg.set("real");
        if (id) select(id, { fly: false });
        setView("mini");
        sky?.arrive?.(id);
      }
      setTimeout(() => ensureFx().reveal().then(() => { landing = false; }), 120);
    });
  }
  function showSky() {
    realMode = "sky";
    if (st.view === "mini" && st.style === "real") setView("mini");
    sky?.reset();
  }
  function setStyle(v) {
    st.style = v === "mini" ? "mini" : "real";
    store.buyer.worldStyle = st.style;
    persistBuyer();
    styleSeg.set(st.style);
    setView(st.view);
  }
  function setView(v) {
    closeGame(false);
    st.view = v;
    store.buyer.view = v;
    mapWrap.dataset.view = v;
    viewSeg.set(v);
    const skyTab = v === "mini", real = skyTab && st.style === "real", mini = skyTab && !real, walking = v === "walk";
    mapWrap.dataset.style = st.style;
    styleSeg.hidden = !skyTab;
    stageEl.hidden = !mini;
    const inWorld = real && realMode === "world", inSky = real && !inWorld;
    worldEl.hidden = !inWorld;
    skyEl.hidden = !inSky;
    mapWrap.dataset.real = real ? realMode : "";
    if (inWorld) { ensureWorld().start(); if (!reducedMotion()) world.el.focus({ preventScroll: true }); } else world?.stop();
    if (inSky) { try { ensureSky().start(); } catch (err) { console.warn("성수 전경을 만들 수 없어요", err); } } else sky?.stop();
    svgWrap.hidden = v !== "map";
    walkEl.hidden = !walking;
    tooltip.hidden = true;
    entryClose?.(true);
    hint.textContent = walking || real ? "" : mini ? "스크롤하면 다음 상점으로 날아가요 · 드래그로 돌려 보기 · 외관은 추정" : "드래그로 옮기고, 스크롤이나 두 손가락으로 확대해요";
    if (walking) {
      // 거리 걷기: 실사 건물(정면 사진 + 깊이로 만든 요철)이 늘어선 골목을 1인칭으로 직접 걷는다. 문으로 들어가면 매장 안 걸어 다니기가 열린다.
      try {
        walk ??= createSeongsuWalk(walkEl, {
          data: SEONGSU,
          facades: STREET_FACADES.filter((f) => byId(f.id)).map((f) => ({ ...f, name: byId(f.id).name, sub: byId(f.id).category, color: popupColor(byId(f.id)) })),
          ground: STREET_GROUND,
          onEnter: (id) => openGame(byId(id)),
          onRise: (p) => { if (!landing) ensureFx().hint(p * 0.9, -1); },
          onAscend: (id) => ascendToSky(id),
          hunt: { found: store.buyer.hunt, onChange: (ids) => { store.buyer.hunt = ids; persistBuyer(); }, onFound: (it) => track("treasure", { item: it.id, street: it.street }) },
        });
      } catch (err) { console.warn("거리 3D 장면을 만들 수 없어요", err); toast("이 기기에서는 거리 걷기를 열 수 없어요.", { duration: 3200 }); setView("mini"); return; }
      walk.setTimeOfDay?.(st.tod, true);
      walk.start();
      walk.el.focus({ preventScroll: true });
    } else walk?.stop();
    if (mini) stage.start(); else { stage.stop(); if (v === "map") { map.resize(); if (st.selected) map.focus(st.selected); } }
    // 모바일: 걸어 다니거나 투어를 볼 때는 목록을 내려 화면을 넓게 쓴다
    if ((walking || inWorld) && st.sheet !== "collapsed" && matchMedia("(max-width: 760px)").matches) setSheet("collapsed");
    renderList();
  }
  function setTime(t) {
    const on = t === "night";
    st.tod = t; st.night = on;
    store.buyer.timeOfDay = t;
    mapWrap.dataset.time = on ? "night" : "day";
    mapWrap.dataset.tod = t;
    city.setTimeOfDay(on ? 1 : 0);
    walk?.setTimeOfDay?.(t); sky?.setTimeOfDay?.(t);
  }
  homeBtn.addEventListener("click", () => {
    if (st.view !== "mini") map.reset(); else if (st.style === "real") showSky(); else tourGo(0);
  });
  zoomIn.addEventListener("click", () => zoomBy(0.8));
  zoomOut.addEventListener("click", () => zoomBy(1.25));
  function zoomBy(k) {
    if (st.view === "map") { map.zoom(k); return; }
    if(stage.camera.isOrthographicCamera){stage.camera.zoom=Math.min(3,Math.max(.65,stage.camera.zoom/k));stage.camera.updateProjectionMatrix();return;}
    const off = stage.camera.position.clone().sub(stage.controls.target).multiplyScalar(k);
    const len = Math.min(stage.controls.maxDistance, Math.max(stage.controls.minDistance, off.length()));
    off.setLength(len);
    const t = stage.controls.target.toArray();
    stage.flyTo(t, [t[0] + off.x, t[1] + off.y, t[2] + off.z], 260);
  }

  // ── 모바일 바텀시트 ──
  const SHEETS = ["collapsed", "half", "full"];
  function setSheet(s) {
    st.sheet = s;
    side.dataset.sheet = s;
    side.style.transform = "";
    handle.setAttribute("aria-label", s === "full" ? "목록 줄이기" : "목록 펼치기");
    handle.setAttribute("aria-expanded", String(s !== "collapsed"));
  }
  // 모바일: 지도를 만지면 목록을 내려 지도를 넓게 쓴다
  mapWrap.addEventListener("pointerdown", (e) => {
    if (st.sheet !== "collapsed" && matchMedia("(max-width: 760px)").matches && !e.target.closest(".bx-map-tl, .bx-map-tr")) setSheet("collapsed");
  }, true);
  handle.addEventListener("click", () => { if (!handle._dragged) setSheet(SHEETS[(SHEETS.indexOf(st.sheet) + 1) % 3]); handle._dragged = false; });
  handle.addEventListener("keydown", (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); setSheet(SHEETS[Math.min(2, SHEETS.indexOf(st.sheet) + 1)]); }
    if (e.key === "ArrowDown") { e.preventDefault(); setSheet(SHEETS[Math.max(0, SHEETS.indexOf(st.sheet) - 1)]); }
  });
  let drag = null;
  const currentY = () => new DOMMatrixReadOnly(getComputedStyle(side).transform).m42 || 0;
  handle.addEventListener("pointerdown", (e) => {
    if (!matchMedia("(max-width: 760px)").matches) return;
    drag = { y: e.clientY, base: currentY(), h: side.offsetHeight };
    handle._dragged = false;
    handle.setPointerCapture(e.pointerId);
    side.classList.add("is-dragging");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 4) handle._dragged = true;
    const y = Math.min(drag.h - 96, Math.max(0, drag.base + dy));
    side.style.transform = `translateY(${y}px)`;
  });
  const endDrag = () => {
    if (!drag) return;
    side.classList.remove("is-dragging");
    const frac = currentY() / drag.h;
    drag = null;
    if (!handle._dragged) { side.style.transform = ""; return; }
    setSheet(frac > 0.6 ? "collapsed" : frac > 0.2 ? "half" : "full");
  };
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);
  setSheet(st.sheet);

  // Esc: 상세 닫기 (모달이 떠 있으면 모달이 먼저 처리)
  const onKey = (e) => {
    if (e.key === "Escape" && st.detailOpen && !$(".overlay")) { e.preventDefault(); closeDetail(); }
    // 미니어처: 방향키로도 다음·이전 상점으로 넘어간다 (목록·입력창을 쓰는 중이면 건드리지 않는다)
    if (st.view === "mini" && st.style === "mini" && gameEl.hidden && !$(".overlay") && (document.activeElement === document.body || stageEl.contains(document.activeElement))) {
      const d = { ArrowDown: 1, ArrowRight: 1, PageDown: 1, ArrowUp: -1, ArrowLeft: -1, PageUp: -1 }[e.key];
      if (d) { e.preventDefault(); tourGo(Math.round(tour.to) + d); }
    }
  };
  window.addEventListener("keydown", onKey);

  // ── 첫 로딩: 썸네일을 굽는 동안 목록 자리에 스켈레톤 ──
  listTitle.textContent = "성수 팝업";
  listSub.textContent = "불러오는 중…";
  listEl.replaceChildren(...Array.from({ length: 5 }, () => h("div", { class: "bx-card is-skeleton", "aria-hidden": "true" },
    h("div", { class: "skeleton bx-sk-thumb" }), h("div", { class: "bx-sk-lines" }, h("div", { class: "skeleton" }), h("div", { class: "skeleton" }), h("div", { class: "skeleton" })))));
  listEl.setAttribute("aria-busy", "true");
  let alive = true;
  const started = performance.now();
  (async () => {
    try { await Promise.race([document.fonts?.ready, new Promise((r) => setTimeout(r, 900))]); } catch { /* 글꼴 로드 실패해도 계속 */ }
    for (const p of POPUPS) {
      if (!alive) return;
      renderThumbnail(p);
      await new Promise((r) => setTimeout(r, 0)); // rAF를 기다리면 3D 장면 렌더에 밀려 느려진다
    }
    const wait = Math.max(0, 450 - (performance.now() - started));
    await new Promise((r) => setTimeout(r, wait));
    if (!alive) return;
    st.ready = true;
    listEl.removeAttribute("aria-busy");
    applyFilters();
    if (params.select && byId(params.select)) select(params.select);
  })();

  applyFilters();
  stage.labels.update();
  setView(st.view);

  return () => {
    alive = false;
    window.removeEventListener("keydown", onKey);
    cancelAnimationFrame(raf);
    clearTimeout(detailTimer);
    interior?.dispose();
    map.dispose();
    walk?.dispose(); fx?.dispose();
    world?.dispose();
    game?.dispose();
    offMissions();
    city.dispose();
    stage.dispose();
    for (const fn of cleanup) fn();
  };
}

// ── 후기 표시 ──
export function stars(n, size = 14) {
  return h("span", { class: "bx-stars", "aria-label": `별점 ${n}점` }, ...[1, 2, 3, 4, 5].map((i) => icon(i <= n ? "star-fill" : "star", size, i <= n ? "is-on" : "")));
}

export function reviewItem(r) {
  let date;
  if (typeof r.date === "number") date = new Date(TODAY.getTime() + r.date * 86400000);
  else { const [y, m, d] = String(r.date).split("-").map(Number); date = new Date(y, m - 1, d); }
  return h("article", { class: `bx-review ${r.mine ? "is-mine" : ""}` },
    h("header", {},
      h("span", { class: "bx-review-author" }, r.author, r.mine ? badge("내 후기", "accent") : null),
      stars(r.rating, 12),
      h("span", { class: "t-tiny num" }, `${fmtDate(date)} 방문`),
    ),
    h("p", { class: "bx-review-title" }, r.title),
    h("p", { class: "bx-review-body" }, r.body),
    r.tags?.length ? h("div", { class: "bx-review-tags" }, ...r.tags.map((t) => h("span", { class: "bx-tag" }, t))) : null,
    r.photos ? h("p", { class: "t-tiny" }, icon("image", 13), ` 사진 ${r.photos}장 (프로토타입: 이 기기에만 이름 저장)`) : null,
  );
}

// ── 단순 지도: 미니어처와 같은 필지·길을 위에서 본 SVG ──────────────────────
const SVGNS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
};

function buildSvgMap(host, { onSelect, onHover, onViewport, onDescend, nameOf }) {
  const { lots, streets, radius } = cityLayout();
  const RIM = radius + 0.8;
  const home = { cx: 0, cy: 0, w: RIM * 2.3 };
  const vb = { ...home, h: home.w };
  const svg = s("svg", { class: "bx-svg", role: "group", "aria-label": "성수역 주변 지도" });
  const defs = s("defs", {}, s("clipPath", { id: "bx-clip" }, s("circle", { cx: 0, cy: 0, r: RIM })));
  const ground = s("circle", { class: "m-ground", cx: 0, cy: 0, r: RIM });
  const content = s("g", { "clip-path": "url(#bx-clip)" });
  for (const st of streets) {
    const points = st.points.map(p => p.join(",")).join(" ");
    content.append(s("polyline", { points, fill: "none", stroke: "#F5F0E7", "stroke-width": st.width + .18, "stroke-linejoin": "round" }));
    content.append(s("polyline", { points, fill: "none", stroke: st.main ? "#BFC4C2" : "#D4D5CD", "stroke-width": st.width, "stroke-linejoin": "round" }));
  }
  const lotNodes = new Map();
  for (const l of lots) {
    if (l.landmark) { content.append(s("text", {x:l.x,y:l.z,fill:"#287447","font-size":.6},l.landmark === "station" ? `② ${l.ref}` : "BUS")); continue; }
    const r = s("polygon", { points: l.polygon.map(p => p.join(",")).join(" "), class: `m-lot ${l.popupId ? "is-popup" : ""}`, x: l.x - l.w / 2 + 0.12, y: l.z - l.d / 2 + 0.12, width: l.w - 0.24, height: l.d - 0.24, rx: 0.15 });
    if (l.popupId) { r.style.setProperty("--c", popupColor(POPUPS.find((p) => p.id === l.popupId))); lotNodes.set(l.popupId, r); }
    content.append(r);
  }
  const named = new Set();
  for (const st of streets) {
    if (!st.name || named.has(st.name)) continue; named.add(st.name);
    const mid = st.points[Math.floor(st.points.length / 2)];
    content.append(s("text", {class:"m-street-name",x:mid[0],y:mid[1],"text-anchor":"middle"},st.name));
  }
  const rim = s("circle", { class: "m-rim", cx: 0, cy: 0, r: RIM });
  const pinsLayer = s("g", { class: "m-pins" });
  const pins = new Map();
  for (const l of lots.filter((q) => q.popupId)) {
    const p = POPUPS.find((q) => q.id === l.popupId);
    const label = p.name;
    const fs = 1.05;
    const tw = [...label].reduce((sum, ch) => sum + (/[가-힣]/.test(ch) ? fs * 0.98 : fs * 0.56), 0);
    const inner = s("g", { class: "m-pin-inner" },
      s("path", { class: "m-pin-shape", d: "M0 0 C -0.9 -1.2 -1.5 -1.9 -1.5 -2.7 A 1.5 1.5 0 1 1 1.5 -2.7 C 1.5 -1.9 0.9 -1.2 0 0 Z", style: `--c:${popupColor(p)}` }),
      s("circle", { class: "m-pin-hole", cx: 0, cy: -2.75, r: 0.55 }),
      s("rect", { class: "m-pin-label-bg", x: 1.9, y: -3.85, width: tw + 1.4, height: 2.2, rx: 0.5 }),
      s("text", { class: "m-pin-label", x: 2.6, y: -2.7, "dominant-baseline": "central" }, label),
    );
    const g = s("g", { class: "m-pin", tabindex: "0", role: "button", "aria-label": `${p.name}, ${periodText(p)}`, "data-id": p.id }, inner);
    g.addEventListener("click", (e) => { if (moved) { e.preventDefault(); return; } onSelect(p.id); });
    g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(p.id); } });
    g.addEventListener("mouseenter", () => onHover(p.id));
    g.addEventListener("mouseleave", () => onHover(null));
    g.addEventListener("focus", () => onHover(p.id));
    g.addEventListener("blur", () => onHover(null));
    pins.set(p.id, { g, inner, x: l.x, y: l.z });
    pinsLayer.append(g);
  }
  svg.append(defs, ground, content, rim, pinsLayer);
  host.append(svg);

  const apply = () => {
    const cw = host.clientWidth || 1, ch = host.clientHeight || 1;
    vb.h = vb.w * (ch / cw);
    svg.setAttribute("viewBox", `${vb.cx - vb.w / 2} ${vb.cy - vb.h / 2} ${vb.w} ${vb.h}`);
    const k = Math.max(0.35, Math.min(1.4, vb.w / (cw / 14))); // 핀이 화면에서 비슷한 크기로 보이게
    for (const pin of pins.values()) pin.g.setAttribute("transform", `translate(${pin.x} ${pin.y}) scale(${(k * 0.55).toFixed(3)})`);
    clearTimeout(apply._t);
    apply._t = setTimeout(onViewport, 120);
  };
  const clampVB = () => {
    vb.w = Math.min(RIM * 3, Math.max(10, vb.w));
    const r = Math.hypot(vb.cx, vb.cy);
    if (r > RIM) { vb.cx *= RIM / r; vb.cy *= RIM / r; }
  };
  const toWorld = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    return [vb.cx - vb.w / 2 + ((clientX - r.left) / r.width) * vb.w, vb.cy - vb.h / 2 + ((clientY - r.top) / r.height) * vb.h];
  };
  const zoomAt = (k, cx, cy) => {
    const [wx, wy] = cx == null ? [vb.cx, vb.cy] : toWorld(cx, cy);
    const nw = Math.min(RIM * 3, Math.max(10, vb.w * k));
    const kk = nw / vb.w;
    vb.cx = wx + (vb.cx - wx) * kk;
    vb.cy = wy + (vb.cy - wy) * kk;
    vb.w = nw;
    clampVB();
    apply();
  };
  let animStop = null;
  const animateTo = (cx, cy, w) => {
    animStop?.();
    if (reducedMotion()) { vb.cx = cx; vb.cy = cy; vb.w = w; clampVB(); apply(); return; }
    const from = { ...vb }, start = performance.now();
    let stop = false;
    animStop = () => { stop = true; };
    const step = () => {
      if (stop) return;
      const t = Math.min(1, (performance.now() - start) / 420), e = 1 - Math.pow(1 - t, 3);
      vb.cx = from.cx + (cx - from.cx) * e; vb.cy = from.cy + (cy - from.cy) * e; vb.w = from.w + (w - from.w) * e;
      apply();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // 드래그 이동, 휠·핀치 확대
  const ptrs = new Map();
  let moved = false, pinch = null, dragStart = null;
  svg.addEventListener("pointerdown", (e) => {
    animStop?.();
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    svg.setPointerCapture(e.pointerId);
    moved = false;
    if (ptrs.size === 1) dragStart = { x: e.clientX, y: e.clientY, cx: vb.cx, cy: vb.cy };
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), w: vb.w };
    }
  });
  svg.addEventListener("pointermove", (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const r = svg.getBoundingClientRect();
    if (ptrs.size === 2 && pinch) {
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      vb.w = pinch.w * (pinch.d / Math.max(1, d));
      clampVB(); apply(); moved = true;
    } else if (dragStart) {
      const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
      if (Math.hypot(dx, dy) > 4) { moved = true; svg.classList.add("is-panning"); }
      vb.cx = dragStart.cx - (dx / r.width) * vb.w;
      vb.cy = dragStart.cy - (dy / r.height) * vb.h;
      clampVB(); apply();
    }
  });
  const endPtr = (e) => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (!ptrs.size) { dragStart = null; svg.classList.remove("is-panning"); }
  };
  svg.addEventListener("pointerup", endPtr);
  svg.addEventListener("pointercancel", endPtr);
  // 끝까지 확대한 뒤에도 계속 스크롤하면, 화면 가운데에서 가장 가까운 팝업 앞 거리로 내려간다
  let visible = new Set(pins.keys());
  let desc = 0, descTimer = 0, stuckAt = 0;
  const descText = h("span", {});
  const descChip = h("button", { type: "button", class: "sky-desc", hidden: true }, icon("door-in", 15), descText, h("i", { class: "sky-desc-bar", "aria-hidden": "true" }));
  host.append(descChip);
  const nearestPin = () => { let best = null, bd = Infinity; for (const [id, pin] of pins) { if (!visible.has(id)) continue; const d = Math.hypot(pin.x - vb.cx, pin.y - vb.cy); if (d < bd) { bd = d; best = id; } } return best; };
  const setDesc = (v) => { desc = Math.max(0, Math.min(1, v)); descChip.style.setProperty("--sky-desc", desc.toFixed(3)); };
  const showDesc = (on) => {
    if (descChip.hidden === !on) return;
    descChip.hidden = !on;
    if (on) { const name = nameOf?.(nearestPin()); descText.textContent = name ? `계속 스크롤하면 ${name} 앞 거리로 내려가요` : "계속 스크롤하면 거리로 내려가요"; }
  };
  const descend = () => { const id = nearestPin(); clearTimeout(descTimer); setDesc(0); showDesc(false); stuckAt = 0; if (id) onDescend?.(id); };
  descChip.addEventListener("click", descend);
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const before = vb.w, now = performance.now();
    zoomAt(Math.exp(e.deltaY * 0.0015), e.clientX, e.clientY);
    if (!onDescend) return;
    if (e.deltaY < 0 && Math.abs(vb.w - before) < 1e-6) {
      stuckAt ||= now; showDesc(true);
      if (desc > 0 || now - stuckAt > 420) { // 확대하던 손길이 그대로 이어져 내려가지 않게 잠깐 뜸을 둔다
        setDesc(desc - e.deltaY * 0.0016);
        clearTimeout(descTimer); descTimer = setTimeout(() => setDesc(0), 900);
        if (desc >= 1) descend();
      }
    } else { stuckAt = 0; clearTimeout(descTimer); setDesc(0); showDesc(false); }
  }, { passive: false });
  svg.addEventListener("pointerdown", () => { stuckAt = 0; setDesc(0); showDesc(false); });
  const ro = new ResizeObserver(() => apply());
  ro.observe(host);

  return {
    resize: apply,
    reset: () => animateTo(home.cx, home.cy, home.w),
    zoom: (k) => zoomAt(k),
    focus(id) {
      const pin = pins.get(id);
      if (!pin) return;
      const inView = Math.abs(pin.x - vb.cx) < vb.w * 0.38 && Math.abs(pin.y - vb.cy) < vb.h * 0.38;
      if (!inView) animateTo(pin.x, pin.y, Math.min(vb.w, RIM * 1.4));
    },
    inViewport(id) {
      const pin = pins.get(id);
      return !!pin && Math.abs(pin.x - vb.cx) <= vb.w / 2 && Math.abs(pin.y - vb.cy) <= vb.h / 2;
    },
    setVisible(ids) {
      visible = ids;
      for (const [id, pin] of pins) {
        pin.g.classList.toggle("is-hidden", !ids.has(id));
        pin.g.setAttribute("tabindex", ids.has(id) ? "0" : "-1");
        lotNodes.get(id)?.classList.toggle("is-dim", !ids.has(id));
      }
    },
    setSelected(id) {
      for (const [pid, pin] of pins) {
        pin.g.classList.toggle("is-selected", pid === id);
        pin.g.setAttribute("aria-pressed", String(pid === id));
      }
      // 선택된 핀을 맨 위로
      if (id && pins.get(id)) pinsLayer.append(pins.get(id).g);
    },
    setHover(id) { for (const [pid, pin] of pins) pin.g.classList.toggle("is-hover", pid === id); },
    dispose() { ro.disconnect(); animStop?.(); clearTimeout(apply._t); },
    get visible() { return visible; },
  };
}

// ── 상세: 사진 갤러리 (상품·공간 분위기 사진 + 외관 미니어처) ──
function heroGallery(p) {
  const slides = [...(p.photos || []), { render: true, caption: "외관 · 미니어처 모형" }];
  let i = 0;
  const img = h("img", { class: "bx-detail-img", alt: "", decoding: "async" });
  const cap = h("figcaption", {});
  const count = h("span", { class: "bx-gal-count num" });
  const thumbs = h("div", { class: "bx-gal-thumbs", role: "tablist", "aria-label": "사진 고르기" });
  const show = (n) => {
    i = (n + slides.length) % slides.length;
    const sl = slides[i];
    img.src = sl.render ? renderThumbnail(p) : sl.src;
    img.alt = sl.render ? `${p.name} 외관 미니어처` : `${p.name} — ${sl.caption}`;
    cap.textContent = sl.caption;
    count.textContent = `${i + 1} / ${slides.length}`;
    [...thumbs.children].forEach((t, k) => t.setAttribute("aria-selected", String(k === i)));
  };
  slides.forEach((sl, k) => {
    const t = h("button", { type: "button", class: "bx-gal-thumb", role: "tab", "aria-label": sl.caption, onclick: () => show(k) });
    const ti = h("img", { alt: "", loading: "lazy", decoding: "async" });
    ti.src = sl.render ? renderThumbnail(p) : (sl.thumb || sl.src);
    t.append(ti);
    if (sl.render) t.append(h("span", { class: "bx-gal-thumb-tag" }, icon("cube", 12)));
    thumbs.append(t);
  });
  const nav = slides.length > 1
    ? [h("button", { type: "button", class: "bx-gal-nav is-prev", "aria-label": "이전 사진", onclick: () => show(i - 1) }, icon("chevron-left", 18)),
      h("button", { type: "button", class: "bx-gal-nav is-next", "aria-label": "다음 사진", onclick: () => show(i + 1) }, icon("chevron-right", 18))]
    : [];
  const fig = h("figure", { class: "bx-detail-hero bx-gal" }, img, cap, slides.length > 1 ? count : null, ...nav);
  show(0);
  return h("div", { class: "bx-gal-wrap" }, fig, slides.length > 1 ? thumbs : null,
    p.photos?.length ? h("p", { class: "t-tiny bx-gal-note" }, "사진은 데모용 AI 생성 이미지 · 실제 서비스에서는 판매자가 올린 사진") : null);
}

// ── 상세: 입장 방식과 지금 대기 ──
function queueSection(p, date) {
  const q = p.queue;
  if (!q) return null;
  const s = popupStatus(p, date);
  const today = daysBetween(TODAY, date) === 0 && s.key !== "upcoming" && s.key !== "ended";
  const onsite = q.entry === "onsite" || q.entry === "both";
  const pre = q.entry === "pre" || q.entry === "both";
  const mode = (on, label, sub) => h("li", { class: on ? "is-on" : "is-off" },
    icon(on ? "check" : "x", 14), h("span", {}, label), h("span", { class: "t-tiny" }, sub));
  let now;
  if (!today) now = h("p", { class: "bx-queue-off" }, s.key === "upcoming" ? "아직 오픈 전이에요. 오픈하면 지금 대기 인원이 보여요." : s.key === "ended" ? "운영이 끝났어요." : "지금 대기 인원은 오늘 날짜에서만 보여요.");
  else if (q.entry === "free") now = h("div", { class: "bx-queue-now is-free" }, h("b", {}, "대기 없음"), h("span", {}, "줄 없이 바로 들어갈 수 있어요"));
  else if (q.entry === "pre") now = h("div", { class: "bx-queue-now" }, h("b", { class: "num" }, q.slotsLeft ? `${q.slotsLeft}자리` : "마감"), h("span", {}, q.slotsLeft ? "오늘 남은 사전 예약" : "오늘 사전 예약이 모두 찼어요"));
  else now = h("div", { class: `bx-queue-now${q.waitMin >= 45 ? " is-long" : ""}` },
    h("b", { class: "num" }, `${q.waiting}명`), h("span", { class: "num" }, `지금 대기 · 예상 약 ${q.waitMin}분`));
  const preBtn = pre ? h("button", { type: "button", class: "btn btn-secondary btn-sm", disabled: today && q.entry === "pre" && !q.slotsLeft ? true : null,
    onclick: () => toast("데모라 실제 예약은 되지 않아요 — 연결 지점: 예약 API", { duration: 2600 }) }, icon("calendar", 14), "사전 예약") : null;
  return h("section", { class: "bx-queue", "aria-label": "입장 방식과 대기" },
    h("div", { class: "section-head" }, h("h3", { class: "t-h3" }, "입장 · 대기"), h("span", { class: "t-tiny" }, today && q.entry !== "free" ? "데모 데이터 · 2분 전 기준" : "데모 데이터")),
    h("div", { class: "bx-queue-body" }, now, preBtn),
    h("ul", { class: "bx-queue-modes" },
      mode(onsite, "현장 대기", onsite ? "현장 태블릿에서 번호표" : "현장 줄서기 없음"),
      mode(pre, "사전 예약", pre ? "방문 시간 미리 예약" : "예약 없이 방문"),
    ),
  );
}
