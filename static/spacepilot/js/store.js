// 화면 간에 공유하는 상태. 판매자 쪽(배치안·시뮬레이션 결과)은 세션 메모리에만,
// 구매자 쪽(저장·후기·관심 카테고리)은 이 브라우저의 localStorage에 남긴다.
// 판매자 배치안은 Flask가 켜져 있으면 /api/layouts에 자동 저장되고(hydrate·autosave),
// 시뮬레이션은 브라우저 엔진(애니메이션용)과 서버 엔진(/api/layouts/<slot>/simruns,
// DB에 기록)을 함께 돌린다. 구매자 쪽은 아직 회원 API가 없어 localStorage에 남는다.

import { DEFAULT_SIM, LAYOUTS } from "./data.js";
import { storage, toast } from "./ui.js";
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
    floorImages: {}, // slot → { url, name, w, h } 배치안마다 따로 깐 도면 이미지
    progress: { space: true, layout: true, simulate: false, compare: false },
    // 서버 저장 상태: offline(서버 없음) | saved | saving | error
    sync: { state: "offline", error: null, at: null },
    serverId: {}, // slot → Layout.id
    serverVersion: {}, // slot → 이 창이 마지막으로 서버와 맞춘 버전 (저장할 때 base_version으로 보낸다)
    // slot → { status, simrunId, layoutVersion, result, error }
    serverRuns: {},
    // "트랙:슬롯:배치버전:방문자" → 실측 vs 예측 결과. 시연 준비에서 미리 계산해 두면 배치 추천 화면이 바로 보여 준다.
    trackCompares: {},
  },
  buyer: {
    saved: new Set(storage.get("saved", ["p02"])),
    interests: new Set(storage.get("interests", ["뷰티·향", "라이프스타일"])),
    myReviews: storage.get("myReviews", {}), // popupId → review
    missions: storage.get("missions", {}), // popupId → 인증한 구역 id 목록 (방문 미션 이벤트)
    hunt: storage.get("hunt", []), // 거리 보물찾기에서 찾은 보물 id 목록
    timeOfDay: "day",
    view: "mini", // "mini"(하늘에서 보기) | "walk"(거리 걷기) | "map"
    worldStyle: storage.get("worldStyle", "real"), // 하늘에서 보기의 모습: "real"(실사 스크롤월드) | "mini"(3D 모형)
  },
};

const imageLoads = (url) => new Promise((done) => {
  const im = new Image(), t = setTimeout(() => done(true), 4000);
  im.onload = () => { clearTimeout(t); done(true); };
  im.onerror = () => { clearTimeout(t); done(false); };
  im.src = url;
});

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
  storage.set("hunt", b.hunt);
  storage.set("worldStyle", b.worldStyle);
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
      S.serverVersion[slot] = row.version;
      // 서버에 기록은 있는데 파일이 사라진 도면은 깨진 그림으로 보이지 않게 건너뛴다
      if (row.floor_image_url && await imageLoads(row.floor_image_url)) S.floorImages[slot] = { url: row.floor_image_url, name: row.floor_image_url.split("/").pop().replace(/^[0-9a-f]{32}_/, ""), w: 0, h: 0, server: true };
    } else {
      await saveNow(slot);
    }
  }
  if (S.sync.state !== "error") setSync("saved");
}

const timers = {};
// 한 창의 저장은 배치안마다 하나씩 차례로 보낸다. 앞 저장의 응답(새 버전)을 받기 전에 다음 저장이 나가면
// 예전 base_version을 들고 가서 자기 자신과 충돌(409)하고, 방금 옮긴 배치를 버리게 된다.
const inflight = {}; // slot → 진행 중인 저장
const again = {};    // slot → 저장하는 사이에 또 바뀌어서, 끝나면 한 번 더 저장
export function saveNow(slot) {
  if (!api.online) return Promise.resolve();
  clearTimeout(timers[slot]);
  if (inflight[slot]) { again[slot] = true; return inflight[slot]; }
  inflight[slot] = (async () => {
    try {
      do { again[slot] = false; } while ((await saveOnce(slot)) !== "conflict" && again[slot]);
    } finally {
      inflight[slot] = null;
    }
  })();
  return inflight[slot];
}

async function saveOnce(slot) {
  const L = store.seller.layouts[slot];
  setSync("saving");
  try {
    const row = await api.saveLayout(slot, L, toBackendLayout(L), store.seller.serverVersion[slot]);
    store.seller.serverId[slot] = row.server_id;
    store.seller.serverVersion[slot] = row.version;
    setSync("saved");
  } catch (e) {
    if (e.status === 409 && e.body?.layout?.design) {
      // 다른 창이 먼저 저장했다 — 덮어쓰지 않고 서버 쪽을 받아 온다. 편집기가 같은 객체를 들고 있어서 제자리에서 바꾼다.
      const row = e.body.layout;
      for (const k of Object.keys(L)) if (!(k in row.design) && k !== "id") delete L[k];
      Object.assign(L, row.design, { id: slot, updatedAt: Date.parse(row.updated_at) || Date.now() });
      store.seller.serverVersion[slot] = row.version;
      store.seller.layoutVersion[slot] = (store.seller.layoutVersion[slot] || 0) + 1;
      emit("layout-replaced", slot);
      setSync("saved");
      toast("다른 창에서 먼저 바뀐 배치안을 불러왔어요. 이 창에서 방금 한 변경은 저장되지 않았어요.", { tone: "warn", duration: 6000 });
      return "conflict";
    }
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

// 실측 vs 예측 — 영상 동선(trackId)과 같은 배치안(slot)으로 돌린 서버 시뮬레이션을 매대마다 견준다.
export const trackCompareKey = (trackId, slot) => `${trackId}:${slot}:${store.seller.layoutVersion[slot]}:${store.seller.settings.visitors}`;
export async function runTrackCompare(trackId, slot) {
  const key = trackCompareKey(trackId, slot);
  const run = await runServerSim(slot); // 지금 배치를 먼저 저장하고 같은 모양으로 돌린다
  if (!run || run.status !== "done") throw new Error(run?.error || "시뮬레이션을 돌리지 못했어요.");
  const r = await api.json(`/api/tracks/${trackId}/compare`, { method: "POST", body: JSON.stringify({ simrun_id: run.simrunId }) });
  store.seller.trackCompares[key] = r;
  emit("track-compare", { trackId, slot, key });
  return r;
}
