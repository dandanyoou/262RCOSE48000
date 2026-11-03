// 구매자 · 요즘 뜨는 팝업 — 대표 팝업 하나를 크게, 곧 종료·새로 오픈·관심 카테고리를 그 옆과 아래에.
// 모든 수치는 데모 데이터. 실제로는 저장·후기 집계 API(예: GET /popups/trending?region=)를 쓴다.

import { POPUPS, CATEGORIES, CATEGORY_COLORS, TODAY, daysBetween } from "./data.js";
import { store, persistBuyer } from "./store.js";
import { h, icon, badge, emptyState, fmtNum } from "./ui.js";
import { periodText, statusBadge, ratingText, thumbImg, saveButton, catDot, popupStatus } from "./buyer.js";

const open = (id) => { location.hash = `#/buyer?select=${id}`; };

export function mount(root) {
  root.classList.add("tr");
  const live = POPUPS.filter((p) => p.end >= TODAY);
  const operating = live.filter((p) => p.start <= TODAY);
  const hero = [...operating].sort((a, b) => b.savesWeek - a.savesWeek)[0];
  const ending = operating.filter((p) => daysBetween(TODAY, p.end) <= 4 && p.id !== hero.id).sort((a, b) => a.end - b.end);
  const fresh = live.filter((p) => { const d = daysBetween(p.start, TODAY); return (d >= 0 && d <= 3) || (d < 0 && d >= -7); })
    .sort((a, b) => a.start - b.start);

  const heroEl = h("article", { class: "tr-hero" },
    h("button", { type: "button", class: "tr-hero-media", "aria-label": `${hero.name} 지도에서 보기`, onclick: () => open(hero.id) },
      thumbImg(hero, "tr-hero-img", { width: 960, height: 620 }),
      h("span", { class: "tr-media-note" }, hero.photos?.length ? "데모용 AI 생성 이미지" : "미니어처 렌더 · 대표 이미지 자리"),
    ),
    h("div", { class: "tr-hero-body" },
      h("p", { class: "t-overline tr-kicker" }, icon("sparkle", 14), "이번 주 주목할 팝업"),
      h("h2", { class: "tr-hero-name" }, hero.name),
      h("p", { class: "bx-card-cat" }, catDot(hero.category), `${hero.category} · ${hero.brand}`),
      h("p", { class: "t-body tr-hero-desc" }, hero.desc),
      h("p", { class: "tr-why" }, icon("arrow-up", 14), h("span", {}, `이번 주 저장 +${fmtNum(hero.savesWeek)} · 새 후기 ${hero.reviewsWeek}개`), h("span", { class: "t-tiny" }, "데모 데이터")),
      h("div", { class: "tr-hero-meta" }, statusBadge(hero), h("span", { class: "t-small num" }, `${periodText(hero)} · ${hero.hours}`), ratingText(hero)),
      h("div", { class: "tr-hero-actions" },
        h("button", { type: "button", class: "btn btn-primary", onclick: () => open(hero.id) }, icon("map", 15), "지도에서 보기"),
        saveButton(hero, { className: "btn btn-secondary" }),
      ),
    ),
  );

  const endingEl = h("section", { class: "tr-ending panel", "aria-labelledby": "tr-ending-h" },
    h("div", { class: "tr-sec-head" }, h("h2", { class: "t-h2", id: "tr-ending-h" }, "곧 종료"), h("span", { class: "t-tiny" }, "5일 안에 끝나요")),
    ending.length
      ? h("ol", { class: "tr-ending-list" }, ...ending.map((p) => {
        const left = daysBetween(TODAY, p.end);
        return h("li", {}, h("button", { type: "button", class: "tr-ending-item", onclick: () => open(p.id) },
          h("span", { class: "tr-dday num", "aria-label": left === 0 ? "오늘 종료" : `${left}일 남음` }, left === 0 ? "오늘" : `D-${left}`),
          h("span", { class: "tr-ending-text" }, h("b", {}, p.name), h("span", { class: "t-tiny num" }, `${p.category} · ~${periodText(p).split(" – ")[1]}`)),
          thumbImg(p, "tr-ending-thumb"),
        ));
      }))
      : emptyState({ icon: "clock", title: "곧 끝나는 팝업이 없어요", body: "5일 안에 종료되는 팝업이 생기면 여기에 모아 둘게요." }),
  );

  const freshEl = h("section", { class: "tr-fresh", "aria-labelledby": "tr-fresh-h" },
    h("div", { class: "tr-sec-head" }, h("h2", { class: "t-h2", id: "tr-fresh-h" }, "새로 오픈"), h("span", { class: "t-tiny" }, "최근 3일 오픈 · 일주일 안에 오픈 예정")),
    fresh.length
      ? h("div", { class: "tr-fresh-row" }, ...fresh.map((p) => h("button", { type: "button", class: "tr-fresh-card", onclick: () => open(p.id) },
        h("div", { class: "tr-fresh-media" }, thumbImg(p)),
        h("div", { class: "tr-fresh-text" }, statusBadge(p), h("b", {}, p.name), h("span", { class: "t-tiny" }, `${p.category} · ${p.brand}`)),
      )))
      : emptyState({ icon: "sparkle", title: "새로 연 팝업이 없어요" }),
  );

  // 관심 카테고리 추천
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
          h("span", { class: "t-tiny" }, `${p.brand} · ${periodText(p)}`),
          h("span", { class: "tr-reason" }, icon("sparkle", 12), reason),
        ),
        h("span", { class: "tr-reco-status" }, popupStatus(p).label),
      );
    }));
  }
  paintReco();

  const recoEl = h("section", { class: "tr-reco-sec panel", "aria-labelledby": "tr-reco-h" },
    h("div", { class: "tr-sec-head" },
      h("div", {}, h("h2", { class: "t-h2", id: "tr-reco-h" }, "관심 카테고리 추천"), h("p", { class: "t-tiny" }, "고른 카테고리와 저장한 팝업을 바탕으로 골랐어요 · 이 기기에만 저장")),
    ),
    h("div", { class: "tr-chips", role: "group", "aria-label": "관심 카테고리" }, ...chips),
    recoList,
  );

  root.append(
    h("header", { class: "tr-head" },
      h("div", {},
        h("p", { class: "t-overline" }, "성수 · 이번 주"),
        h("h1", { class: "t-title" }, "요즘 뜨는 팝업"),
      ),
      badge("데모 데이터 · 저장·후기 수 기준", "outline", "info"),
    ),
    h("div", { class: "tr-top" }, heroEl, endingEl),
    freshEl,
    recoEl,
  );
  return () => {};
}
