// 구매자 · 인기 순위 — 저장 수와 후기 수만으로 매기는 순위. 방문자 수·혼잡도는 수집하지 않으므로
// 순위 기준에 넣지 않는다. 개인화 추천은 순위와 섞지 않고 따로 보여준다.
// 연결 지점: GET /popups/ranking?region=&period=&category= (저장·후기 집계)

import { POPUPS, CATEGORIES, REGIONS, TODAY } from "./data.js";
import { store } from "./store.js";
import { h, icon, badge, emptyState, fmtNum, segmented } from "./ui.js";
import { periodText, statusBadge, thumbImg, catDot, saveButton } from "./buyer.js";

const open = (id) => { location.hash = `#/buyer?select=${id}`; };

const PERIODS = [
  { value: "week", label: "이번 주" },
  { value: "month", label: "이번 달" },
];

export function mount(root) {
  root.classList.add("rk");
  const st = { region: "전체", period: "week", category: "전체" };

  const regionSel = h("select", { class: "select", "aria-label": "지역" }, ...["전체", ...REGIONS].map((r) => h("option", { value: r }, r === "전체" ? "전체 지역" : r)));
  const catSel = h("select", { class: "select", "aria-label": "카테고리" }, ...["전체", ...CATEGORIES].map((c) => h("option", { value: c }, c === "전체" ? "전체 카테고리" : c)));
  const periodSeg = segmented(PERIODS, st.period, (v) => { st.period = v; paint(); }, { label: "기간", size: "sm" });
  regionSel.addEventListener("change", () => { st.region = regionSel.value; paint(); });
  catSel.addEventListener("change", () => { st.category = catSel.value; paint(); });

  const criteria = h("p", { class: "rk-criteria" });
  const listEl = h("ol", { class: "rk-list" });
  const listWrap = h("div", { class: "rk-list-wrap" });
  const recoEl = h("div", { class: "rk-reco-list" });

  const score = (p) => (st.period === "week" ? p.savesWeek + p.reviewsWeek * 3 : p.saves + p.reviews * 3);

  function paint() {
    criteria.replaceChildren(icon("info", 15), h("span", {},
      h("b", {}, "순위 기준 "),
      st.period === "week" ? "최근 7일 저장 수 + 최근 7일 후기 수 × 3" : "누적 저장 수 + 누적 후기 수 × 3",
      ". 방문자 수나 현장 혼잡도는 수집하지 않아 순위에 쓰지 않아요.",
    ));

    if (st.region !== "전체" && st.region !== "성수") {
      listWrap.replaceChildren(emptyState({
        icon: "map", title: `${st.region}은(는) 데모 데이터가 없어요`,
        body: "이 프로토타입은 성수 구역의 예시 팝업만 담고 있어요.",
        action: { label: "전체 지역 보기", onClick: () => { regionSel.value = "전체"; st.region = "전체"; paint(); } },
      }));
      return;
    }
    const pool = POPUPS.filter((p) => p.end >= TODAY && (st.category === "전체" || p.category === st.category));
    const ranked = [...pool].sort((a, b) => score(b) - score(a));
    // 지난 순위: 데이터의 rankPrev를 같은 필터 안에서 다시 줄 세운다 (없으면 신규 진입)
    const prevOrder = pool.filter((p) => p.rankPrev != null).sort((a, b) => a.rankPrev - b.rankPrev).map((p) => p.id);
    if (!ranked.length) {
      listWrap.replaceChildren(emptyState({ icon: "filter", title: "이 조건에 해당하는 팝업이 없어요", action: { label: "전체 카테고리", onClick: () => { catSel.value = "전체"; st.category = "전체"; paint(); } } }));
      return;
    }
    listEl.replaceChildren(...ranked.map((p, i) => {
      const rank = i + 1;
      let change;
      if (st.period === "month") change = { cls: "same", ic: "minus", text: "", sr: "지난달 순위 정보 없음" };
      else {
        const prev = prevOrder.indexOf(p.id);
        if (prev < 0) change = { cls: "new", ic: "sparkle", text: "NEW", sr: "이번 주 새로 진입" };
        else if (prev + 1 > rank) change = { cls: "up", ic: "arrow-up", text: `${prev + 1 - rank}`, sr: `지난주보다 ${prev + 1 - rank}계단 상승` };
        else if (prev + 1 < rank) change = { cls: "down", ic: "arrow-down", text: `${rank - prev - 1}`, sr: `지난주보다 ${rank - prev - 1}계단 하락` };
        else change = { cls: "same", ic: "minus", text: "", sr: "지난주와 같은 순위" };
      }
      return h("li", { class: `rk-row ${rank <= 3 ? "is-top" : ""}` },
        h("span", { class: "rk-rank num", "aria-label": `${rank}위` }, String(rank)),
        h("span", { class: `rk-change is-${change.cls}` }, icon(change.ic, 12), h("span", { "aria-hidden": "true" }, change.text), h("span", { class: "sr-only" }, change.sr)),
        h("button", { type: "button", class: "rk-main", onclick: () => open(p.id), "aria-label": `${rank}위 ${p.name}, 지도에서 보기` },
          thumbImg(p, "rk-thumb"),
          h("span", { class: "rk-text" },
            h("b", { class: "rk-name" }, p.name),
            h("span", { class: "bx-card-cat" }, catDot(p.category), `${p.category} · ${p.brand}`),
            h("span", { class: "rk-period" }, statusBadge(p), h("span", { class: "t-tiny num" }, periodText(p))),
          ),
        ),
        h("dl", { class: "rk-stats" },
          h("div", {}, h("dt", {}, st.period === "week" ? "주간 저장" : "저장"), h("dd", { class: "num" }, fmtNum(st.period === "week" ? p.savesWeek : p.saves))),
          h("div", {}, h("dt", {}, st.period === "week" ? "주간 후기" : "후기"), h("dd", { class: "num" }, fmtNum(st.period === "week" ? p.reviewsWeek : p.reviews))),
          h("div", {}, h("dt", {}, "별점"), h("dd", { class: "num" }, p.reviews ? p.rating.toFixed(1) : "–")),
        ),
        saveButton(p, { label: false, className: "rk-save" }),
      );
    }));
    listWrap.replaceChildren(listEl);
  }

  function paintReco() {
    const interests = store.buyer.interests;
    const savedCats = new Map();
    for (const id of store.buyer.saved) { const p = POPUPS.find((q) => q.id === id); if (p) savedCats.set(p.category, p); }
    const picks = POPUPS
      .filter((p) => p.end >= TODAY && !store.buyer.saved.has(p.id) && (interests.has(p.category) || savedCats.has(p.category)))
      .sort((a, b) => (savedCats.has(b.category) - savedCats.has(a.category)) || b.rating - a.rating)
      .slice(0, 4);
    if (!picks.length) {
      recoEl.replaceChildren(emptyState({
        icon: "sparkle", title: "아직 추천할 근거가 없어요",
        body: "관심 카테고리를 고르거나 팝업을 저장하면 취향에 맞춰 골라 드려요.",
        action: { label: "관심 카테고리 고르기", onClick: () => { location.hash = "#/buyer/trending"; } },
      }));
      return;
    }
    recoEl.replaceChildren(...picks.map((p) => {
      const reason = savedCats.has(p.category)
        ? `저장한 '${savedCats.get(p.category).name}'과(와) 같은 ${p.category}`
        : `관심 카테고리 '${p.category}'`;
      return h("button", { type: "button", class: "tr-reco", onclick: () => open(p.id) },
        thumbImg(p, "tr-reco-thumb"),
        h("span", { class: "tr-reco-text" },
          h("b", {}, p.name),
          h("span", { class: "t-tiny num" }, `${p.brand} · ${periodText(p)}`),
          h("span", { class: "tr-reason" }, icon("sparkle", 12), reason),
        ),
      );
    }));
  }

  root.append(
    h("header", { class: "tr-head" },
      h("div", {}, h("p", { class: "t-overline" }, "저장·후기 기준"), h("h1", { class: "t-title" }, "인기 순위")),
      badge("데모 데이터", "outline", "info"),
    ),
    h("div", { class: "rk-layout" },
      h("section", { class: "rk-main-col panel", "aria-labelledby": "rk-h" },
        h("div", { class: "rk-filters" },
          h("h2", { class: "sr-only", id: "rk-h" }, "인기 순위 목록"),
          regionSel, periodSeg, catSel,
        ),
        criteria,
        listWrap,
      ),
      h("aside", { class: "rk-side panel", "aria-labelledby": "rk-reco-h" },
        h("div", { class: "tr-sec-head" },
          h("div", {},
            h("h2", { class: "t-h2", id: "rk-reco-h" }, "내 취향 추천"),
            h("p", { class: "t-tiny" }, "개인화 추천 · 인기 순위와 별개로, 관심 카테고리와 저장한 팝업을 바탕으로 골랐어요"),
          ),
          badge("개인화", "accent"),
        ),
        recoEl,
      ),
    ),
  );
  paint();
  paintReco();
  return () => {};
}
