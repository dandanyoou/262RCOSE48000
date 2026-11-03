// 화면 간에 공유하는 상태. 판매자 쪽(배치안·시뮬레이션 결과)은 세션 메모리에만,
// 구매자 쪽(저장·후기·관심 카테고리)은 이 브라우저의 localStorage에 남긴다.
// 실제 서비스에서는 각각 /layouts, /sim-runs, 회원별 저장/후기 API로 옮겨 간다.

import { DEFAULT_SIM, LAYOUTS } from "./data.js";
import { storage } from "./ui.js";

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
  },
  buyer: {
    saved: new Set(storage.get("saved", ["p02"])),
    interests: new Set(storage.get("interests", ["뷰티·향", "라이프스타일"])),
    myReviews: storage.get("myReviews", {}), // popupId → review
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
}
