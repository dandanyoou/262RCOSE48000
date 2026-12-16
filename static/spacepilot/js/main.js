// 앱 셸 — 해시 라우팅(#/seller/..., #/buyer/...)과 판매자/구매자 모드 전환.
// 각 화면 모듈은 mount(root, params) → unmount 함수를 내보낸다.

import { $, $$, h, icon, storage, toast } from "./ui.js";
import { hydrate, on, store } from "./store.js";
import { initTour } from "./tour.js";

const ROUTES = {
  seller: { load: () => import("./seller.js"), label: "대시보드", mode: "seller" },
  "seller/editor": { load: () => import("./editor.js"), label: "배치 편집", mode: "seller" },
  "seller/compare": { load: () => import("./compare.js"), label: "배치 비교", mode: "seller" },
  "seller/scan": { load: () => import("./scan.js"), label: "동선 스캔", mode: "seller" },
  "seller/insight": { load: () => import("./insight.js"), label: "배치 추천", mode: "seller" },
  buyer: { load: () => import("./buyer.js"), label: "팝업 탐색", mode: "buyer" },
  "buyer/trending": { load: () => import("./trending.js"), label: "요즘 뜨는", mode: "buyer" },
  "buyer/ranking": { load: () => import("./ranking.js"), label: "인기 순위", mode: "buyer" },
};

const main = $("#main");
const lastRoute = storage.get("lastRoute", { seller: "seller", buyer: "buyer" });
let unmount = null;
let token = 0;

$("#brand").append(icon("logo", 22), h("span", {}, "SpacePilot"));

function parse() {
  const raw = location.hash.replace(/^#\/?/, "") || "seller";
  const [path, query = ""] = raw.split("?");
  return { path: ROUTES[path] ? path : "seller", params: Object.fromEntries(new URLSearchParams(query)) };
}

export function go(path, params) {
  const q = params ? `?${new URLSearchParams(params)}` : "";
  location.hash = `#/${path}${q}`;
}

function renderNav(route) {
  const mode = ROUTES[route].mode;
  $("#subnav").replaceChildren(
    ...Object.entries(ROUTES)
      .filter(([, r]) => r.mode === mode)
      .map(([path, r]) => h("a", { href: `#/${path}`, "aria-current": path === route ? "page" : null }, r.label)),
  );
  for (const b of $$("#mode-switch button")) b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  document.body.dataset.mode = mode;
  $("#brand").setAttribute("href", `#/${mode}`);
}

let shownPath = null;
async function route() {
  const { path, params } = parse();
  const my = ++token;
  renderNav(path);
  lastRoute[ROUTES[path].mode] = path;
  storage.set("lastRoute", lastRoute);
  const mod = await ROUTES[path].load();
  if (my !== token) return;
  try { unmount?.(); } catch (e) { console.error(e); }
  unmount = null;
  main.replaceChildren();
  // 다른 화면으로 넘어갈 때만 맨 위로 올리고 부드럽게 나타낸다(같은 화면에서 선택만 바뀔 때는 그대로).
  const moved = path !== shownPath;
  shownPath = path;
  const page = h("div", { class: `page page-${path.replace("/", "-")}` });
  main.append(page);
  if (moved) window.scrollTo(0, 0);
  unmount = mod.mount(page, params) || null;
  document.title = `${ROUTES[path].label} · SpacePilot`;
}

$("#mode-switch").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-mode]");
  if (!b) return;
  const mode = b.dataset.mode;
  if (document.body.dataset.mode === mode) return;
  go(lastRoute[mode] || mode);
});
$("#mode-switch").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  const other = $$("#mode-switch button").find((b) => b.getAttribute("aria-selected") !== "true");
  other?.click();
  other?.focus();
});

// 상단 상태 표시: 서버에 연결됐는지, 배치안이 저장됐는지.
const pill = $(".demo-pill");
function renderSync() {
  const { state, error } = store.seller.sync;
  const text = { offline: "서버 미연결 · 데모 데이터", saving: "서버에 저장 중…", saved: "서버 연결됨 · 저장됨", error: "저장 실패" }[state];
  pill.textContent = text;
  pill.dataset.sync = state;
  pill.title = state === "error" ? `서버에 저장하지 못했어요: ${error}` : state === "offline"
    ? "Flask 서버(python app.py)로 열면 배치안 저장·서버 시뮬레이션·동선 스캔이 실제로 동작해요"
    : "배치안은 서버 DB에 자동 저장돼요. 구매자 화면의 팝업 정보는 아직 시연용 예시예요";
}
on((topic) => topic === "sync" && renderSync());
renderSync();

window.addEventListener("hashchange", route);
hydrate().catch((e) => console.error(e)).finally(() => { route(); initTour($("#tour-btn")); });

// ── 앱(설치형) ──
// 홈 화면에 설치하면 주소창 없이 앱처럼 열린다. 설치할 수 있는 브라우저에서만 버튼을 보인다.
// 홈 화면에 설치해 열었거나, 네이티브 앱(SpacePilotApp)의 웹 화면 안에서 열렸을 때
const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true || /SpacePilotApp\//.test(navigator.userAgent);
document.documentElement.dataset.app = standalone ? "installed" : "web";
if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol) && !new URLSearchParams(location.search).has("nosw")) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch((err) => console.warn("앱 설치 준비에 실패했어요", err)); });
}
{
  const btn = $("#install-btn");
  let deferred = null;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  btn.prepend(icon("download", 15));
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; btn.hidden = false; });
  window.addEventListener("appinstalled", () => { deferred = null; btn.hidden = true; toast("홈 화면에 SpacePilot을 설치했어요."); });
  if (ios && !standalone) btn.hidden = false; // iOS는 설치 창을 띄울 수 없어 방법을 알려 준다
  btn.addEventListener("click", async () => {
    if (deferred) { deferred.prompt(); await deferred.userChoice.catch(() => null); deferred = null; btn.hidden = true; return; }
    toast("Safari 아래의 공유 버튼을 누르고 ‘홈 화면에 추가’를 고르면 앱으로 설치돼요.", { duration: 6000 });
  });
}
