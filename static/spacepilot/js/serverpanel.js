// 서버 엔진(Flask simulation.py) 결과 요약 — 대시보드와 배치 비교가 같이 쓴다.
// 브라우저 엔진은 애니메이션·체류 시간을, 서버 엔진은 DB에 남는 혼잡도 점수와
// 병목 순위를 낸다. 두 엔진은 모델이 달라 숫자가 서로 일치하지 않는다.

import { h, icon, badge } from "./ui.js";
import { api } from "./api.js";
import { store } from "./store.js";

export function serverResultSection(slot, { compact = false } = {}) {
  if (!api.online) return null;
  const S = store.seller;
  const run = S.serverRuns[slot];
  const head = h("div", { class: "section-head" },
    h("h3", { class: "t-h3" }, "서버 엔진 결과"),
    run?.status === "done" && run.layoutVersion !== S.layoutVersion[slot] ? badge("배치 바뀜 · 다시 실행 필요", "warn", "warning") : badge("DB 기록", "outline", "info"),
  );
  let body;
  if (!run) {
    body = h("p", { class: "t-small" }, "시뮬레이션을 실행하면 같은 배치를 서버 엔진으로도 계산해 기록해요.");
  } else if (run.status === "pending" || run.status === "running" || (run.status === "done" && !run.result)) {
    body = h("div", { class: "running" }, h("div", { class: "spinner" }), h("p", { class: "t-small" }, run.status === "pending" ? "서버에 요청했어요…" : "서버에서 계산 중이에요…"));
  } else if (run.status === "failed") {
    body = h("div", { class: "alert alert-danger", role: "alert" }, icon("warning", 15), h("div", {}, h("b", {}, "서버 시뮬레이션 실패"), h("p", { class: "t-small" }, run.error || "알 수 없는 오류")));
  } else {
    const r = run.result;
    const top = (r.bottleneck_ranking || []).slice(0, compact ? 3 : 5);
    body = h("div", {},
      h("dl", { class: "kv-list" },
        h("div", { class: "kv" }, h("dt", {}, "전체 혼잡도 점수"), h("dd", { class: "num" }, r.overall_congestion_score.toFixed(2))),
        h("div", { class: "kv" }, h("dt", {}, "방문자 수"), h("dd", { class: "num" }, `${r.visitor_count}명`)),
      ),
      top.length ? h("ol", { class: "srv-rank" }, ...top.map((b) => h("li", {}, h("span", {}, b.name), h("span", { class: "num t-small" }, b.congestion_score.toFixed(2))))) : null,
      run.pageUrl ? h("a", { class: "btn btn-ghost btn-sm", href: run.pageUrl, target: "_blank", rel: "noopener" }, "서버 결과 자세히 (히트맵)", icon("arrow-right", 14)) : null,
    );
  }
  return h("div", { class: "section srv-section" }, head, body);
}
