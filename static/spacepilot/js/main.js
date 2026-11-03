// 앱 셸 — 해시 라우팅(#/seller/..., #/buyer/...)과 판매자/구매자 모드 전환.
// 각 화면 모듈은 mount(root, params) → unmount 함수를 내보낸다.

import { $, $$, h, icon, storage } from "./ui.js";

const ROUTES = {
  seller: { load: () => import("./seller.js"), label: "대시보드", mode: "seller" },
  "seller/editor": { load: () => import("./editor.js"), label: "배치 편집", mode: "seller" },
  "seller/compare": { load: () => import("./compare.js"), label: "배치 비교", mode: "seller" },
  "seller/scan": { load: () => import("./scan.js"), label: "공간 스캔", mode: "seller" },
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
  const page = h("div", { class: `page page-${path.replace("/", "-")}` });
  main.append(page);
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

window.addEventListener("hashchange", route);
route();
