// 구매자 · 인기 순위 — 저장 수와 후기 수만으로 매기는 순위. 방문자 수·혼잡도는 수집하지 않으므로
// 순위 기준에 넣지 않는다. 개인화 추천은 순위와 섞지 않고 따로 보여준다.
// 1~3위는 사진을 크게, 4위부터는 1위 대비 점수 막대와 함께 줄로 보여 준다.
// 연결 지점: GET /popups/ranking?region=&period=&category= (저장·후기 집계)

import { POPUPS, CATEGORIES, REGIONS, TODAY } from "./data.js";
import { store } from "./store.js";
import { h, icon, emptyState, fmtNum, segmented } from "./ui.js";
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
  const board = h("div", { class: "rk-board", "aria-live": "polite" });
  const recoEl = h("div", { class: "rk-reco-list" });

  const score = (p) => (st.period === "week" ? p.savesWeek + p.reviewsWeek * 3 : p.saves + p.reviews * 3);
  const stat = (p) => (st.period === "week"
    ? [["주간 저장", fmtNum(p.savesWeek)], ["주간 후기", fmtNum(p.reviewsWeek)], ["별점", p.reviews ? p.rating.toFixed(1) : "–"]]
    : [["저장", fmtNum(p.saves)], ["후기", fmtNum(p.reviews)], ["별점", p.reviews ? p.rating.toFixed(1) : "–"]]);

  function changeOf(p, rank, prevOrder) {
    if (st.period === "month") return null; // 지난달 순위는 수집하지 않아 표시하지 않는다
    const prev = prevOrder.indexOf(p.id);
    if (prev < 0) return { cls: "new", text: "NEW", sr: "이번 주 새로 진입" };
    if (prev + 1 > rank) return { cls: "up", ic: "arrow-up", text: `${prev + 1 - rank}`, sr: `지난주보다 ${prev + 1 - rank}계단 상승` };
    if (prev + 1 < rank) return { cls: "down", ic: "arrow-down", text: `${rank - prev - 1}`, sr: `지난주보다 ${rank - prev - 1}계단 하락` };
    return { cls: "same", text: "–", sr: "지난주와 같은 순위" };
  }
  const changeEl = (c) => (c
    ? h("span", { class: `rk-change is-${c.cls}` }, c.ic ? icon(c.ic, 12) : null, h("span", { "aria-hidden": "true" }, c.text), h("span", { class: "sr-only" }, c.sr))
    : null);

  function paint() {
    criteria.replaceChildren(
      h("b", {}, st.period === "week" ? "최근 7일 저장 수 + 후기 수 × 3" : "누적 저장 수 + 후기 수 × 3"),
      "으로 매겨요. 방문자 수나 현장 혼잡도는 수집하지 않아 순위에 쓰지 않아요.",
    );

    if (st.region !== "전체" && st.region !== "성수") {
      board.replaceChildren(emptyState({
        icon: "map", title: `${st.region}은(는) 아직 준비 중이에요`,
        body: "지금은 성수 구역의 팝업만 볼 수 있어요.",
        action: { label: "전체 지역 보기", onClick: () => { regionSel.value = "전체"; st.region = "전체"; paint(); } },
      }));
      return;
    }
    const pool = POPUPS.filter((p) => p.end >= TODAY && (st.category === "전체" || p.category === st.category));
    const ranked = [...pool].sort((a, b) => score(b) - score(a));
    // 지난 순위: 데이터의 rankPrev를 같은 필터 안에서 다시 줄 세운다 (없으면 신규 진입)
    const prevOrder = pool.filter((p) => p.rankPrev != null).sort((a, b) => a.rankPrev - b.rankPrev).map((p) => p.id);
    if (!ranked.length) {
      board.replaceChildren(emptyState({ icon: "filter", title: "이 조건에 해당하는 팝업이 없어요", body: "카테고리를 넓히면 다른 팝업을 볼 수 있어요.", action: { label: "전체 카테고리 보기", onClick: () => { catSel.value = "전체"; st.category = "전체"; paint(); } } }));
      return;
    }
    const max = score(ranked[0]) || 1;

    const podium = ranked.slice(0, 3).map((p, i) => {
      const rank = i + 1;
      return h("li", { class: `rk-pod is-${rank}`, style: { "--i": i } },
        h("button", { type: "button", class: "rk-pod-main", onclick: () => open(p.id), "aria-label": `${rank}위 ${p.name}, 지도에서 보기` },
          thumbImg(p, "rk-pod-img", { width: 960, height: 720 }),
          h("span", { class: "rk-pod-shade", "aria-hidden": "true" }),
          h("span", { class: "rk-pod-rank num", "aria-hidden": "true" }, String(rank)),
          h("span", { class: "rk-pod-text" },
            changeEl(changeOf(p, rank, prevOrder)),
            h("b", { class: "rk-pod-name" }, p.name),
            h("span", { class: "rk-pod-cat" }, `${p.category} · ${p.brand}`),
            h("span", { class: "rk-pod-stats" }, ...stat(p).map(([k, v]) => h("span", {}, h("i", {}, k), h("b", { class: "num" }, v)))),
          ),
        ),
        saveButton(p, { label: false, className: "rk-pod-save" }),
      );
    });

    const rest = ranked.slice(3).map((p, i) => {
      const rank = i + 4;
      return h("li", { class: "rk-row", style: { "--i": i } },
        h("span", { class: "rk-rank num", "aria-label": `${rank}위` }, String(rank)),
        h("span", { class: "rk-change-cell" }, changeEl(changeOf(p, rank, prevOrder))),
        h("button", { type: "button", class: "rk-main", onclick: () => open(p.id), "aria-label": `${rank}위 ${p.name}, 지도에서 보기` },
          thumbImg(p, "rk-thumb"),
          h("span", { class: "rk-text" },
            h("b", { class: "rk-name" }, p.name),
            h("span", { class: "bx-card-cat" }, catDot(p.category), `${p.category} · ${p.brand}`),
            h("span", { class: "rk-period" }, statusBadge(p), h("span", { class: "t-tiny num" }, periodText(p))),
          ),
        ),
        h("span", { class: "rk-score", "aria-label": `점수 ${fmtNum(score(p))}점` },
          h("span", { class: "rk-score-bar" }, h("i", { style: { width: `${Math.max(4, Math.round((score(p) / max) * 100))}%` } })),
          h("span", { class: "rk-score-num num", "aria-hidden": "true" }, fmtNum(score(p))),
        ),
        h("dl", { class: "rk-stats" }, ...stat(p).map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", { class: "num" }, v)))),
        saveButton(p, { label: false, className: "rk-save" }),
      );
    });

    // replaceChildren은 null을 "null" 글자로 찍으므로, 4위 이하가 없을 때는 아예 넣지 않는다.
    board.replaceChildren(
      h("ol", { class: `rk-podium n-${podium.length}` }, ...podium),
      ...(rest.length ? [
        h("div", { class: "rk-list-head", "aria-hidden": "true" }, h("span", {}, "순위"), h("span", {}), h("span", {}, "팝업"), h("span", {}, "점수 (1위 대비)"), h("span", {}), h("span", {})),
        h("ol", { class: "rk-list", start: "4" }, ...rest),
      ] : []),
    );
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
          h("span", { class: "tr-reason" }, reason),
        ),
      );
    }));
  }

  root.append(
    h("header", { class: "tr-head rk-head" },
      h("div", {},
        h("p", { class: "tr-eyebrow" }, "성수 · 저장·후기 기준"),
        h("h1", { class: "tr-title" }, "인기 순위"),
        criteria,
      ),
      h("div", { class: "rk-filters", role: "group", "aria-label": "순위 조건" }, periodSeg, regionSel, catSel),
    ),
    h("div", { class: "rk-layout" },
      h("section", { class: "rk-main-col", "aria-labelledby": "rk-h" }, h("h2", { class: "sr-only", id: "rk-h" }, "인기 순위 목록"), board),
      h("aside", { class: "rk-side", "aria-labelledby": "rk-reco-h" },
        h("h2", { class: "tr-sec-title", id: "rk-reco-h" }, "내 취향에 맞는 곳"),
        h("p", { class: "tr-sec-note" }, "순위와는 별개로, 고른 카테고리와 저장한 팝업을 바탕으로 골라요."),
        recoEl,
      ),
    ),
    h("p", { class: "tr-foot" }, "팝업 이름·기간은 실제 정보(12/16 확인)이고, 저장·후기 수는 데모 데이터, 사진은 AI 생성 이미지예요."),
  );
  paint();
  paintReco();
  return () => {};
}
