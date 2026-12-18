// 구매자 · 요즘 뜨는 팝업 — 성수 전경 위에 이번 주 상위 다섯 곳을 찍어 보여 주고,
// 그 아래에 1위 소개 · 곧 끝나는 곳 · 새로 문 연 곳 · 관심 카테고리 추천을 차례로 둔다.
// 모든 수치는 데모 데이터. 실제로는 저장·후기 집계 API(예: GET /popups/trending?region=)를 쓴다.

import { POPUPS, CATEGORIES, CATEGORY_COLORS, TODAY, daysBetween } from "./data.js";
import { store, persistBuyer } from "./store.js";
import { h, icon, emptyState, fmtNum } from "./ui.js";
import { periodText, statusBadge, thumbImg, saveButton, catDot, popupStatus } from "./buyer.js";
import { SKY_VIEWS } from "./skydata.js";

const open = (id) => { location.hash = `#/buyer?select=${id}`; };
const ORDINAL = ["첫째", "둘째", "셋째", "넷째", "다섯째"];
const weekLabel = (d) => `${d.getMonth() + 1}월 ${ORDINAL[Math.min(4, Math.ceil(d.getDate() / 7) - 1)]} 주`;
// 곁들이는 사진: 그 팝업의 '공간 분위기' 사진 (예전에는 팝업과 상관없는 건물 외관 그림을 썼다)
const facade = (p) => p.photos?.[1]?.src || `media/street/card/${p.id}.jpg`;

// 전경 사진은 가로로 긴 띠(2.5:1)로 잘라 쓴다. 상위 다섯 곳의 핀이 오른쪽 목록 뒤에 숨지 않고
// 위아래로도 잘리지 않는 방향을 고르고, 핀들이 띠 가운데에 오도록 세로 위치(oy)를 정한다.
const BAND = 0.4 / 0.5625; // 16:9 사진 높이 중 띠에 보이는 비율
function pickView(ids) {
  let best = null;
  for (const v of SKY_VIEWS) {
    const pts = ids.map((id) => v.pins[id]).filter(Boolean);
    if (pts.length < ids.length) continue;
    const ys = pts.map((q) => q[1]);
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    const oy = Math.max(0, Math.min(1, (mid - BAND / 2) / (1 - BAND)));
    const top = oy * (1 - BAND);
    const cost = pts.reduce((s, [x, y]) => s + (x > 0.64 ? 3 : 0) + (x < 0.06 ? 2 : 0) + ((y - top) / BAND < 0.14 || (y - top) / BAND > 0.9 ? 2 : 0), 0);
    if (!best || cost < best.cost) best = { view: v, oy, cost };
  }
  return best || { view: SKY_VIEWS[0], oy: 0.5, cost: 0 };
}

export function mount(root) {
  root.classList.add("tr");
  const live = POPUPS.filter((p) => p.end >= TODAY);
  const operating = live.filter((p) => p.start <= TODAY);
  const top = [...operating].sort((a, b) => b.savesWeek - a.savesWeek).slice(0, 5);
  const hero = top[0];
  if (!hero) {
    root.append(emptyState({ icon: "sparkle", title: "지금 운영 중인 팝업이 없어요", body: "새 팝업이 문을 열면 여기에 가장 먼저 보여 드릴게요.", action: { label: "팝업 탐색으로 가기", onClick: () => { location.hash = "#/buyer"; } } }));
    return () => {};
  }
  const ending = operating.filter((p) => daysBetween(TODAY, p.end) <= 4 && p.id !== hero.id).sort((a, b) => a.end - b.end);
  const fresh = live.filter((p) => { const d = daysBetween(p.start, TODAY); return (d >= 0 && d <= 3) || (d < 0 && d >= -7); })
    .sort((a, b) => a.start - b.start);

  // ── 전경 + 상위 다섯 곳 ──
  const { view, oy } = pickView(top.map((p) => p.id));
  const pins = new Map(), rows = new Map();
  const setActive = (id) => {
    for (const [k, el] of pins) el.classList.toggle("is-active", k === id);
    for (const [k, el] of rows) el.classList.toggle("is-active", k === id);
  };
  const pinEls = top.map((p, i) => {
    const [x, y] = view.pins[p.id];
    const el = h("button", { type: "button", class: `tr-pin ${x > 0.5 ? "is-left" : ""}`, style: { left: `${x * 100}%`, top: `${y * 100}%`, "--i": i }, "aria-label": `${i + 1}위 ${p.name}, 지도에서 보기`, onclick: () => open(p.id) },
      h("span", { class: "tr-pin-num num", "aria-hidden": "true" }, String(i + 1)),
      h("span", { class: "tr-pin-name", "aria-hidden": "true" }, p.name),
    );
    el.addEventListener("pointerenter", () => setActive(p.id));
    el.addEventListener("focus", () => setActive(p.id));
    pins.set(p.id, el);
    return el;
  });
  const rowEls = top.map((p, i) => {
    const el = h("button", { type: "button", class: "tr-top-row", style: { "--i": i }, onclick: () => open(p.id) },
      h("span", { class: "tr-top-num num", "aria-hidden": "true" }, String(i + 1)),
      h("span", { class: "tr-top-text" }, h("b", {}, p.name), h("span", {}, `${p.category} · ${p.brand}`)),
      h("span", { class: "tr-top-delta num", "aria-label": `이번 주 저장 ${fmtNum(p.savesWeek)}회 늘었어요` }, `+${fmtNum(p.savesWeek)}`),
    );
    el.addEventListener("pointerenter", () => setActive(p.id));
    el.addEventListener("focus", () => setActive(p.id));
    rows.set(p.id, el);
    return h("li", {}, el);
  });
  // 큰 사진이 없으면(배포본에서 빠졌을 때) 기본 사진으로 바꿔 지도가 비지 않게 한다
  const skyImg = h("img", { src: view.src.replace(".jpg", "_2k.jpg"), alt: `${view.label}쪽 하늘에서 내려다본 성수 팝업 거리`, decoding: "async", fetchpriority: "high" });
  skyImg.addEventListener("error", () => { if (!skyImg.dataset.fallback) { skyImg.dataset.fallback = "1"; skyImg.src = view.src; } });
  const skyEl = h("section", { class: "tr-sky", "aria-label": "이번 주 저장이 많이 늘어난 다섯 곳" },
    h("div", { class: "tr-sky-photo", style: { "--oy": oy } },
      skyImg,
      ...pinEls,
    ),
    h("div", { class: "tr-sky-panel" },
      h("p", { class: "tr-sky-panel-h" }, h("b", {}, "이번 주 저장 증가"), h("span", {}, `상위 ${top.length}곳`)),
      h("ol", { class: "tr-top-list" }, ...rowEls),
      h("a", { class: "tr-sky-link", href: "#/buyer" }, "하늘에서 전부 둘러보기", icon("arrow-right", 15)),
    ),
  );
  setActive(hero.id);

  // ── 이번 주 1위 ──
  const figures = [
    ["이번 주 저장", `+${fmtNum(hero.savesWeek)}`],
    ["새 후기", fmtNum(hero.reviewsWeek)],
    ["별점", hero.reviews ? hero.rating.toFixed(1) : "–", hero.reviews ? `후기 ${fmtNum(hero.reviews)}개` : "아직 후기 없음"],
  ];
  const facadeImg = h("img", { class: "tr-feat-facade", src: facade(hero), alt: `${hero.name} 공간 분위기`, loading: "lazy", decoding: "async" });
  facadeImg.addEventListener("error", () => facadeImg.remove());
  const featEl = h("article", { class: "tr-feat", "aria-labelledby": "tr-feat-h" },
    h("button", { type: "button", class: "tr-feat-media", "aria-label": `${hero.name} 지도에서 보기`, onclick: () => open(hero.id) },
      thumbImg(hero, "tr-feat-img", { width: 960, height: 720 }),
      facadeImg,
    ),
    h("div", { class: "tr-feat-body" },
      h("p", { class: "tr-eyebrow" }, "이번 주 1위"),
      h("h2", { class: "tr-feat-name", id: "tr-feat-h" }, hero.name),
      h("p", { class: "bx-card-cat" }, catDot(hero.category), `${hero.category} · ${hero.brand}`),
      h("p", { class: "tr-feat-desc" }, hero.desc),
      h("dl", { class: "tr-figures" }, ...figures.map(([k, v, sub]) => h("div", {}, h("dt", {}, k), h("dd", { class: "num" }, v), sub ? h("span", { class: "tr-fig-sub num" }, sub) : null))),
      h("p", { class: "tr-feat-meta" }, statusBadge(hero), h("span", { class: "num" }, `${periodText(hero)} · ${hero.hours}`)),
      h("div", { class: "tr-feat-actions" },
        h("button", { type: "button", class: "btn btn-primary", onclick: () => open(hero.id) }, icon("map", 15), "지도에서 보기"),
        saveButton(hero, { className: "btn btn-secondary" }),
      ),
    ),
  );

  // ── 곧 끝나요 ──
  const endingEl = h("section", { class: "tr-sec", "aria-labelledby": "tr-ending-h" },
    h("div", { class: "tr-sec-head" }, h("h2", { class: "tr-sec-title", id: "tr-ending-h" }, "곧 끝나요"), h("p", { class: "tr-sec-note" }, "닷새 안에 문을 닫는 팝업")),
    ending.length
      ? h("ol", { class: "tr-ending" }, ...ending.map((p) => {
        const left = daysBetween(TODAY, p.end);
        return h("li", {}, h("button", { type: "button", class: `tr-end ${left <= 1 ? "is-urgent" : ""}`, onclick: () => open(p.id) },
          h("span", { class: "tr-end-day num", "aria-label": left === 0 ? "오늘 종료" : `${left}일 남음` }, ...(left === 0 ? [h("b", { class: "is-today" }, "오늘")] : [h("i", {}, "D-"), h("b", {}, String(left))])),
          h("span", { class: "tr-end-text" },
            h("b", {}, p.name),
            h("span", {}, `${p.category} · ${periodText(p).split(" – ")[1]}까지`),
          ),
          thumbImg(p, "tr-end-thumb"),
        ));
      }))
      : emptyState({ icon: "clock", title: "곧 끝나는 팝업이 없어요", body: "닷새 안에 끝나는 팝업이 생기면 여기에 모아 둘게요." }),
  );

  // ── 새로 문 연 곳 — 가게 앞모습을 거리처럼 나란히 ──
  const freshEl = h("section", { class: "tr-sec", "aria-labelledby": "tr-fresh-h" },
    h("div", { class: "tr-sec-head" }, h("h2", { class: "tr-sec-title", id: "tr-fresh-h" }, "새로 문 연 곳"), h("p", { class: "tr-sec-note" }, "최근 사흘 사이 열었거나 일주일 안에 여는 팝업")),
    fresh.length
      ? h("div", { class: "tr-street", role: "list" }, ...fresh.map((p) => {
        const img = h("img", { src: facade(p), alt: "", loading: "lazy", decoding: "async" });
        img.addEventListener("error", () => { img.replaceWith(thumbImg(p)); });
        const s = popupStatus(p);
        return h("button", { type: "button", class: "tr-shop", role: "listitem", onclick: () => open(p.id) },
          h("span", { class: "tr-shop-media" }, img, h("span", { class: `tr-shop-tag ${s.key === "upcoming" ? "is-soon" : ""}` }, s.key === "upcoming" ? s.label.replace("오픈 예정 · ", "오픈 ") : "새로 오픈")),
          h("span", { class: "tr-shop-text" }, h("b", {}, p.name), h("span", {}, `${p.category} · ${p.brand}`)),
        );
      }))
      : emptyState({ icon: "sparkle", title: "새로 연 팝업이 없어요", body: "이번 주에 문을 여는 팝업이 생기면 여기에 보여 드릴게요." }),
  );

  // ── 관심 카테고리 추천 ──
  const recoList = h("div", { class: "tr-reco-list" });
  const chips = CATEGORIES.map((c) => {
    const b = h("button", { type: "button", class: "chip", "aria-pressed": String(store.buyer.interests.has(c)) },
      icon("check", 13, "chip-check"), h("span", { class: "swatch", style: { background: CATEGORY_COLORS[c] } }), c);
    b.addEventListener("click", () => {
      if (store.buyer.interests.has(c)) store.buyer.interests.delete(c); else store.buyer.interests.add(c);
      b.setAttribute("aria-pressed", String(store.buyer.interests.has(c)));
      persistBuyer();
      paintReco();
    });
    return b;
  });
  function paintReco() {
    const interests = store.buyer.interests;
    const savedCats = new Map();
    for (const id of store.buyer.saved) { const p = POPUPS.find((q) => q.id === id); if (p) savedCats.set(p.category, p); }
    const picks = live
      .filter((p) => p.id !== hero.id && !store.buyer.saved.has(p.id) && (interests.has(p.category) || savedCats.has(p.category)))
      .sort((a, b) => b.savesWeek - a.savesWeek)
      .slice(0, 4);
    if (!interests.size && !savedCats.size) {
      recoList.replaceChildren(emptyState({ icon: "sparkle", title: "관심 카테고리를 골라 주세요", body: "위에서 하나 이상 고르면 그 카테고리의 팝업을 추천해 드려요." }));
      return;
    }
    if (!picks.length) {
      recoList.replaceChildren(emptyState({ icon: "filter", title: "고른 카테고리에 추천할 팝업이 없어요", body: "다른 카테고리를 함께 골라 보세요." }));
      return;
    }
    recoList.replaceChildren(...picks.map((p) => {
      const reason = savedCats.has(p.category) && !interests.has(p.category)
        ? `저장한 '${savedCats.get(p.category).name}'과(와) 같은 ${p.category}`
        : `관심 카테고리 '${p.category}'`;
      return h("button", { type: "button", class: "tr-reco", onclick: () => open(p.id) },
        thumbImg(p, "tr-reco-thumb"),
        h("span", { class: "tr-reco-text" },
          h("b", {}, p.name),
          h("span", { class: "t-tiny num" }, `${p.brand} · ${periodText(p)}`),
          h("span", { class: "tr-reason" }, reason),
        ),
      );
    }));
  }
  paintReco();

  const recoEl = h("section", { class: "tr-sec tr-reco-sec", "aria-labelledby": "tr-reco-h" },
    h("div", { class: "tr-sec-head" }, h("h2", { class: "tr-sec-title", id: "tr-reco-h" }, "내 취향에 맞는 곳"), h("p", { class: "tr-sec-note" }, "고른 카테고리와 저장한 팝업을 바탕으로 골라요 · 이 기기에만 저장돼요")),
    h("div", { class: "tr-chips", role: "group", "aria-label": "관심 카테고리" }, ...chips),
    recoList,
  );

  root.append(
    h("header", { class: "tr-head" },
      h("div", {},
        h("p", { class: "tr-eyebrow" }, `성수 · ${weekLabel(TODAY)}`),
        h("h1", { class: "tr-title" }, "요즘 뜨는 팝업"),
      ),
      h("p", { class: "tr-lede" }, "이번 주에 저장이 가장 많이 늘어난 다섯 곳을 성수 하늘에서 내려다봤어요. 번호를 누르면 지도에서 바로 볼 수 있어요."),
    ),
    skyEl,
    featEl,
    endingEl,
    freshEl,
    recoEl,
    h("p", { class: "tr-foot" }, "팝업 이름·기간은 실제 정보(12/16 확인)이고, 저장·후기 수는 데모 데이터, 사진은 AI 생성 이미지예요."),
  );
  return () => {};
}
