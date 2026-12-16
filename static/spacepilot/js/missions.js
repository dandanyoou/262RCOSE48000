// 구매자 · 방문 미션 이벤트 — 팝업 내부 지도(내부 구성)의 구역마다 미션을 걸어
// 방문객이 게임을 하면서 자연스럽게 매장 전체를 돌게 만든다.
// 미션 문구·리워드는 전부 데모다. 연결 지점: 판매자가 등록한 이벤트(GET /popups/{id}/event)와
// 현장 인증(구역 QR·AR 마커 스캔 → POST /popups/{id}/missions/{zone}/verify).

import { store, persistBuyer, emit } from "./store.js";

// 미션 유형. verify는 현장에서 인증하는 방법.
export const MISSION_TYPES = {
  find: { label: "찾기", icon: "search", verify: "AR 마커 스캔" },
  code: { label: "체험", icon: "key", verify: "비밀 코드 입력" },
  quiz: { label: "퀴즈", icon: "quiz", verify: "퀴즈 풀기" },
  photo: { label: "포토", icon: "photo", verify: "QR 스캔" },
  pick: { label: "취향 선택", icon: "sparkle", verify: "상품 태그 스캔" },
};

// 구역 자리(slot)별 미션: [유형, 제목, 설명, 숨은 구역 여부]. {z}는 그 팝업의 구역 이름으로 바뀐다.
// 숨은 구역 = 방문객 발길이 덜 닿는 곳. 일부러 찾기 미션을 걸어 동선을 끌어온다.
const EVENTS = {
  패션: {
    kind: "스타일링 미션", title: "나만의 룩을 완성하라",
    goal: "구역마다 아이템을 하나씩 골라 나만의 스타일링 카드를 완성해요.",
    reward: "스타일링 카드 + 10% 할인 쿠폰",
    slots: {
      main: ["pick", "메인 아이템 고르기", "{z}에서 마음에 드는 아이템의 태그를 스캔해요."],
      wall: ["find", "숨은 레이어드 아이템 찾기", "{z} 어딘가에 숨은 별 표시 아이템을 찾아요.", true],
      exp: ["code", "체험하고 비밀 코드 받기", "{z}에서 체험을 마치면 직원이 코드를 알려 줘요."],
      exp2: ["pick", "포인트 아이템 고르기", "{z}에서 룩에 더할 아이템을 하나 골라요."],
      photo: ["photo", "완성한 룩 인증샷", "{z}에서 디지털 프레임으로 한 장 남겨요."],
    },
  },
  "뷰티·향": {
    kind: "취향 레시피 미션", title: "나만의 향 레시피 찾기",
    goal: "구역마다 끌리는 향과 제형을 고르면 나만의 레시피 카드가 만들어져요.",
    reward: "샘플 키트 + 10% 할인 쿠폰",
    slots: {
      main: ["pick", "끌리는 향 3가지 고르기", "{z}에서 시향하고 마음에 드는 향을 골라요."],
      exp: ["code", "직접 써 보고 비밀 코드 받기", "{z}에서 제품을 사용해 보면 코드가 나와요."],
      wall: ["find", "숨은 레시피 카드 찾기", "{z}에 숨겨진 레시피 카드를 찾아 스캔해요.", true],
      photo: ["photo", "레시피 카드 인증샷", "{z}에서 완성한 레시피 카드와 함께 찍어요."],
    },
  },
  푸드: {
    kind: "추리 미션", title: "비밀 레시피 탐정",
    goal: "맛·향·원재료 힌트를 모아 시그니처 메뉴의 비밀 재료를 맞혀요.",
    reward: "시그니처 시음권 + 한정 메뉴 쿠폰",
    slots: {
      main: ["quiz", "원재료 힌트 퀴즈", "{z}에서 만드는 과정을 보고 퀴즈를 풀어요."],
      exp: ["code", "맛보고 힌트 코드 받기", "{z}에서 시식을 마치면 맛 힌트 코드를 받아요."],
      exp2: ["find", "숨은 향 힌트 카드 찾기", "{z} 주변에 숨겨진 향 힌트 카드를 찾아요.", true],
      photo: ["photo", "단서 보드 인증샷", "{z}에서 모은 단서를 맞춰 보고 한 장 남겨요."],
    },
  },
  라이프스타일: {
    kind: "스탬프 랠리", title: "숨은 보물 스탬프 랠리",
    goal: "구역을 체험할 때마다 전자 스탬프가 찍혀요. 다 모으면 보물상자가 열려요.",
    reward: "미니 샘플 + 한정 굿즈",
    slots: {
      main: ["quiz", "브랜드 이야기 퀴즈", "{z}의 안내 카드를 읽고 퀴즈를 풀어요."],
      exp: ["code", "직접 써 보고 비밀 코드 받기", "{z}에서 제품을 사용해 보면 코드가 나와요."],
      exp2: ["code", "체험 완료 스탬프", "{z}에서 체험을 마치면 스탬프가 찍혀요."],
      wall: ["find", "숨은 캐릭터 찾기", "{z}에 숨어 있는 브랜드 캐릭터를 찾아요.", true],
      photo: ["photo", "보물상자 인증샷", "{z}에서 디지털 프레임으로 한 장 남겨요."],
    },
  },
  "아트·전시": {
    kind: "스토리 미션", title: "브랜드 미스터리",
    goal: "전시 구역마다 단서를 찾아 브랜드에 숨은 이야기를 풀어요.",
    reward: "한정 포스터 + 굿즈 10% 쿠폰",
    slots: {
      exp: ["quiz", "첫 번째 단서 퀴즈", "{z}의 전시를 보고 퀴즈를 풀어요."],
      exp2: ["find", "숨은 단서 찾기", "{z} 안에 숨겨진 단서 카드를 찾아요.", true],
      wall: ["find", "숨은 심볼 찾기", "{z} 사이에 숨은 심볼을 찾아 스캔해요.", true],
      photo: ["photo", "엔딩 프레임 획득", "{z}에서 엔딩 프레임으로 한 장 남겨요."],
      main: ["code", "마지막 비밀 코드", "{z}에서 모은 단서를 보여 주면 코드를 받아요."],
    },
  },
  "캐릭터·굿즈": {
    kind: "캐릭터 수집 미션", title: "숨은 캐릭터를 찾아라",
    goal: "매장 곳곳에 숨은 캐릭터 조각을 모아 비밀 일러스트를 완성해요.",
    reward: "한정 스티커 팩 + 완성 일러스트 카드",
    slots: {
      main: ["find", "심볼 조각 찾기", "{z} 진열 사이에 숨은 심볼을 찾아 스캔해요."],
      wall: ["find", "숨은 캐릭터 찾기", "{z}에 숨어 있는 캐릭터를 찾아요.", true],
      exp: ["code", "체험하고 비밀 코드 받기", "{z}에서 체험을 마치면 코드가 나와요."],
      photo: ["photo", "디지털 프레임 획득", "{z}에서 캐릭터 프레임으로 한 장 남겨요."],
    },
  },
};

// p01은 판매자 화면의 배치(A안)를 그대로 써서 구역 id가 다르다.
const SLOT_IDS = { p01: { photo: "a-photo", main: "a-new", exp: "a-scent", exp2: "a-engrave", wall: "a-goods" } };

const cache = new Map();
// 팝업의 미션 이벤트. 미션은 둘러보는 순서대로 정렬된다. 이벤트가 없으면 null.
export function popupEvent(p, layout) {
  if (cache.has(p.id)) return cache.get(p.id);
  const def = EVENTS[p.category];
  let event = null;
  if (def) {
    const ids = SLOT_IDS[p.id] || {};
    const bySlot = new Map(Object.entries(def.slots).map(([slot, m]) => [ids[slot] || slot, m]));
    const missions = layout.stops.filter((st) => bySlot.has(st.e.id)).map((st) => {
      const [type, title, desc, hidden = false] = bySlot.get(st.e.id);
      return { id: st.e.id, e: st.e, type: MISSION_TYPES[type], title, desc: desc.replace("{z}", st.e.label), hidden };
    });
    if (missions.length) event = { kind: def.kind, title: def.title, goal: def.goal, reward: def.reward, missions };
  }
  cache.set(p.id, event);
  return event;
}

// 이 브라우저에 저장된 진행 상태. 지금 이벤트에 없는 구역 id는 버린다.
export function missionsDone(p, event) {
  const ids = new Set((event?.missions || []).map((m) => m.id));
  return new Set((store.buyer.missions[p.id] || []).filter((id) => ids.has(id)));
}
// 미션 하나를 완료(또는 취소)로 바꾸고 저장한다. 바뀐 뒤의 완료 집합을 돌려준다.
export function markMission(p, event, id, ok = true) {
  const next = missionsDone(p, event);
  if (ok) next.add(id); else next.delete(id);
  store.buyer.missions[p.id] = [...next];
  persistBuyer();
  emit("missions", p.id);
  return next;
}
