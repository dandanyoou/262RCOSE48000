// 화면 간에 공유하는 상태. 판매자 쪽(배치안·시뮬레이션 결과)은 세션 메모리에만,
// 구매자 쪽(저장·후기·관심 카테고리)은 이 브라우저의 localStorage에 남긴다.
// 판매자 배치안은 Flask가 켜져 있으면 /api/layouts에 자동 저장되고(hydrate·autosave),
// 시뮬레이션은 브라우저 엔진(애니메이션용)과 서버 엔진(/api/layouts/<slot>/simruns,
// DB에 기록)을 함께 돌린다. 구매자 쪽은 아직 회원 API가 없어 localStorage에 남는다.

import { DEFAULT_SIM, LAYOUTS } from "./data.js";
import { storage } from "./ui.js";
import { api } from "./api.js";
import { toBackendLayout } from "./geometry.js";

const listeners = new Set();

export const store = {
  seller: {
    layouts: structuredClone(LAYOUTS),
    activeLayout: "A",
    settings: structuredClone(DEFAULT_SIM),
    // layoutId → { result, settingsKey, layoutVersion }
    results: {},
    layoutVersion: { A: 1, B: 1 },
    floorImage: null, // { url, name, w, h } 업로드한 도면 (object URL)
    scan: null, // 스캔 결과를 배치 편집에 넘길 때 { width, height }
    progress: { space: true, layout: true, simulate: false, compare: false },
    // 서버 저장 상태: offline(서버 없음) | saved | saving | error
    sync: { state: "offline", error: null, at: null },
    serverId: {}, // slot → Layout.id
    // slot → { status, simrunId, layoutVersion, result, error }
    serverRuns: {},
  },
  buyer: {
    saved: new Set(storage.get("saved", ["p02"])),
    interests: new Set(storage.get("interests", ["뷰티·향", "라이프스타일"])),
    myReviews: storage.get("myReviews", {}), // popupId → review
    missions: storage.get("missions", {}), // popupId → 인증한 구역 id 목록 (방문 미션 이벤트)
    timeOfDay: "day",
    view: "mini", // "mini" | "map"
  },
};

export function emit(topic, payload) {
  for (const fn of listeners) fn(topic, payload);
}
export function on(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const settingsKey = (s) => JSON.stringify([s.visitors, s.mix.browse, s.mix.experience, s.mix.buy, s.arrival, s.durationMin]);

// 결과가 "지금 배치안 + 지금 설정"으로 만든 것인지. 아니면 화면에 '다시 실행 필요'를 띄운다.
export function resultStatus(layoutId) {
  const s = store.seller;
  const r = s.results[layoutId];
  if (!r) return "none";
  if (r.layoutVersion !== s.layoutVersion[layoutId] || r.settingsKey !== settingsKey(s.settings)) return "stale";
  return "fresh";
}

export function bumpLayout(layoutId) {
  store.seller.layoutVersion[layoutId] = (store.seller.layoutVersion[layoutId] || 0) + 1;
  store.seller.layouts[layoutId].updatedAt = Date.now();
  emit("layout-changed", layoutId);
}

export function persistBuyer() {
  const b = store.buyer;
  storage.set("saved", [...b.saved]);
  storage.set("interests", [...b.interests]);
  storage.set("myReviews", b.myReviews);
  storage.set("missions", b.missions);
}

// ── 서버 연결 ──────────────────────────────────────────────────────────

const setSync = (state, error = null) => {
  store.seller.sync = { state, error, at: Date.now() };
  emit("sync", store.seller.sync);
};

// 앱 시작 시 한 번. 서버에 저장된 배치안이 있으면 데모 배치안을 그걸로 바꾸고,
// 없으면 데모 배치안을 서버에 처음 저장해 둔다.
export async function hydrate() {
  const body = await api.probe();
  if (!api.online) return setSync("offline");
  const S = store.seller;
  const saved = body?.layouts || {};
  for (const slot of Object.keys(S.layouts)) {
    const row = saved[slot];
    if (row?.design) {
      S.layouts[slot] = { ...S.layouts[slot], ...row.design, id: slot, updatedAt: Date.parse(row.updated_at) || Date.now() };
      S.serverId[slot] = row.server_id;
      if (row.floor_image_url && slot === S.activeLayout) S.floorImage = { url: row.floor_image_url, name: row.floor_image_url.split("/").pop().replace(/^[0-9a-f]{32}_/, ""), w: 0, h: 0, server: true };
    } else {
      await saveNow(slot);
    }
  }
  if (S.sync.state !== "error") setSync("saved");
}

const timers = {};
export async function saveNow(slot) {
  if (!api.online) return;
  clearTimeout(timers[slot]);
  const L = store.seller.layouts[slot];
  setSync("saving");
  try {
    const row = await api.saveLayout(slot, L, toBackendLayout(L));
    store.seller.serverId[slot] = row.server_id;
    setSync("saved");
  } catch (e) {
    setSync("error", e.message);
  }
}

function scheduleSave(slot) {
  if (!api.online) return;
  clearTimeout(timers[slot]);
  setSync("saving");
  timers[slot] = setTimeout(() => saveNow(slot), 700);
}
on((topic, slot) => { if (topic === "layout-changed") scheduleSave(slot); });

// 서버 시뮬레이션 — 기존 Flask 엔진(simulation.py)으로 같은 배치를 돌려 DB에 기록한다.
// 브라우저 엔진 결과와 별개로 "서버 결과" 패널에 혼잡도 점수와 병목 순위를 보여준다.
export async function runServerSim(slot) {
  if (!api.online) return null;
  const S = store.seller;
  const layoutVersion = S.layoutVersion[slot];
  const set = (v) => { S.serverRuns[slot] = { ...S.serverRuns[slot], ...v, layoutVersion }; emit("server-sim", slot); };
  set({ status: "pending", result: null, error: null });
  try {
    await saveNow(slot); // 지금 화면의 배치로 돌리도록 먼저 저장
    const run = await api.startSimRun(slot, S.settings.visitors);
    set({ simrunId: run.simrun_id, pageUrl: run.page_url });
    const res = await api.poll(run.status_url, { interval: 1200, onTick: (b) => b.status !== "done" && b.status !== "failed" && set({ status: b.status }) });
    if (res.status === "failed") set({ status: "failed", error: res.error });
    else set({ status: "done", result: res });
  } catch (e) {
    set({ status: "failed", error: e.message });
  }
  return S.serverRuns[slot];
}
