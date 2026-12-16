// SpacePilot 앱(설치형) 서비스 워커.
// 화면 뼈대(HTML·CSS·JS)는 항상 새 것을 먼저 받고, 못 받을 때만 저장해 둔 것을 쓴다.
// 사진은 한 번 받은 것을 다시 쓴다. 영상(구간 요청)과 서버 API는 건드리지 않는다.
const VERSION = "sp-2026-12-16f";
const SHELL = `${VERSION}-shell`, MEDIA = `${VERSION}-media`;
const CORE = ["./index.html", "./css/app.css", "./css/buyer.css", "./css/seller.css", "./css/seller-sub.css", "./js/main.js", "./manifest.webmanifest", "./media/app/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || req.headers.has("range")) return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL("./", location.href).pathname)) return;
  if (/\.(mp4|webm|glb|bin)$/i.test(url.pathname)) return;
  if (/\.(jpe?g|png|webp|svg)$/i.test(url.pathname)) {
    e.respondWith(caches.open(MEDIA).then(async (c) => (await c.match(req)) || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; })));
    return;
  }
  e.respondWith(
    fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || (req.mode === "navigate" ? caches.match("./index.html") : Response.error()))),
  );
});
