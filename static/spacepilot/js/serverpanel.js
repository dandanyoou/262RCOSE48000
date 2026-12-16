// 서버 엔진(Flask simulation.py) 결과 요약 — 대시보드와 배치 비교가 같이 쓴다.
// 브라우저 엔진은 애니메이션·체류 시간을, 서버 엔진은 DB에 남는 혼잡도 점수와
// 병목 순위를 낸다. 두 엔진은 모델이 달라 숫자가 서로 일치하지 않는다.

import { h, icon, badge } from "./ui.js";
import { api } from "./api.js";
import { store } from "./store.js";

// 점수는 소수가 의미 없으면 정수로 보여 준다 (80.00 → 80).
const fmtScore = (v) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));

export function serverResultSection(slot, { compact = false } = {}) {
  if (!api.online) return null;
  const S = store.seller;
  const run = S.serverRuns[slot];
  const head = h("div", { class: "section-head" },
    h("h3", { class: "t-h3" }, "정밀 계산 결과"),
    run?.status === "done" && run.layoutVersion !== S.layoutVersion[slot] ? badge("배치 바뀜 · 다시 실행 필요", "warn", "warning") : badge("저장됨", "outline", "check"),
  );
  let body;
  if (!run) {
    body = h("p", { class: "t-small" }, "시뮬레이션을 실행하면 같은 배치를 한 번 더 정밀하게 계산해 저장해요.");
  } else if (run.status === "pending" || run.status === "running" || (run.status === "done" && !run.result)) {
    body = h("div", { class: "running" }, h("div", { class: "spinner" }), h("p", { class: "t-small" }, run.status === "pending" ? "계산을 요청했어요…" : "정밀 계산 중이에요…"));
  } else if (run.status === "failed") {
    body = h("div", { class: "alert alert-danger", role: "alert" }, icon("warning", 15), h("div", {}, h("b", {}, "정밀 계산을 마치지 못했어요"), h("p", { class: "t-small" }, run.error || "잠시 뒤 시뮬레이션을 다시 실행해 주세요.")));
  } else {
    const r = run.result;
    const top = (r.bottleneck_ranking || []).slice(0, compact ? 3 : 5);
    body = h("div", {},
      h("dl", { class: "kv-list" },
        h("div", { class: "kv" }, h("dt", {}, "전체 혼잡도 점수 (낮을수록 여유)"), h("dd", { class: "num" }, `${fmtScore(r.overall_congestion_score)}점`)),
        h("div", { class: "kv" }, h("dt", {}, "방문자 수"), h("dd", { class: "num" }, `${r.visitor_count}명`)),
      ),
      top.length ? h("p", { class: "t-tiny srv-rank-cap" }, "가장 붐비는 곳 · 혼잡도 점수") : null,
      top.length ? h("ol", { class: "srv-rank" }, ...top.map((b) => h("li", {}, h("span", {}, b.name), h("span", { class: "num t-small" }, fmtScore(b.congestion_score))))) : null,
      run.pageUrl ? h("a", { class: "btn btn-ghost btn-sm", href: run.pageUrl, target: "_blank", rel: "noopener" }, "혼잡 지도로 자세히 보기", icon("arrow-right", 14)) : null,
    );
  }
  return h("div", { class: "section srv-section" }, head, body);
}
