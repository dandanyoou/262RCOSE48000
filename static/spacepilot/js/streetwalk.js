// 거리 걷기 — 성수 골목을 1인칭으로 직접 걷는다. 방향키·WASD로 걷고, 마우스로 끌어 둘러보고, 문 앞에서 E(또는 클릭)로 들어간다.
// 건물은 실사 정면 사진에 깊이 사진으로 요철을 준 입체이고(streetdata.js), 바닥도 위에서 찍은 골목 사진이다.
// 돌출 간판·입간판·전봇대·전선은 장면에서 직접 만들어 걸을 때 앞뒤로 겹쳐 보인다.
import { THREE } from "./miniature.js";
import { h, icon, reducedMotion } from "./ui.js";

const EYE = 1.62;        // 눈높이(m)
const WALK = 2.6;        // 걷는 속도(m/s)
const RUN = 5.2;         // Shift를 누르면 뛴다
const TURN = 1.9;        // ←/→로 도는 속도(rad/s)
const ROAD = 5.6;        // 아스팔트 폭(m)
const SIDE = 1.5;        // 건물 앞 턱 폭(m)
const HALF = ROAD / 2 + SIDE; // 길 한가운데에서 건물 벽까지
const MARGIN = 1.2;      // 벽에서 이만큼은 떨어져 걷는다 (튀어나온 차양·화분에 파묻히지 않게)
const RELIEF_OUT = 1.0;  // 깊이 사진에서 가장 가까운 곳이 벽에서 튀어나오는 정도(m)
const RELIEF_IN = 0.45;  // 가장 먼 곳(열린 문 안)이 들어가는 정도(m)
const DOOR_REACH = 3.7;  // 문에서 이 거리 안이면 들어갈 수 있다
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight"]);

function canvasTexture(w, hgt, draw, { repeat } = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = hgt;
  draw(c.getContext("2d"), w, hgt);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
// 얼룩진 아스팔트·보도블록 — 사진 벽과 어울리게 채도를 낮추고 잔무늬를 넣는다.
function speckle(g, w, hgt, base, n, spread) {
  g.fillStyle = base; g.fillRect(0, 0, w, hgt);
  for (let i = 0; i < n; i++) {
    const v = Math.random();
    g.fillStyle = `rgba(${v > 0.5 ? 255 : 0}, ${v > 0.5 ? 250 : 0}, ${v > 0.5 ? 240 : 0}, ${(Math.random() * spread).toFixed(3)})`;
    const s = 1 + Math.random() * 2.2;
    g.fillRect(Math.random() * w, Math.random() * hgt, s, s);
  }
}
const asphaltTex = () => canvasTexture(1024, 1024, (g, w, hgt) => {
  speckle(g, w, hgt, "#56524e", 26000, 0.1);
  for (let i = 0; i < 60; i++) { // 크고 흐린 얼룩 — 멀리서도 바닥이 밋밋해 보이지 않게
    const x = Math.random() * w, y = Math.random() * hgt, r = 40 + Math.random() * 150, k = g.createRadialGradient(x, y, 0, x, y, r), dark = Math.random() < 0.6;
    k.addColorStop(0, dark ? "rgba(22, 20, 18, 0.2)" : "rgba(226, 214, 198, 0.1)"); k.addColorStop(1, "rgba(0, 0, 0, 0)");
    g.fillStyle = k; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 5; i++) { // 덧씌운 자국
    g.fillStyle = `rgba(28, 26, 24, ${0.14 + Math.random() * 0.12})`;
    g.fillRect(Math.random() * w, Math.random() * hgt, 90 + Math.random() * 200, 50 + Math.random() * 140);
  }
  g.strokeStyle = "rgba(18, 16, 14, 0.5)"; g.lineWidth = 1.4;
  for (let i = 0; i < 9; i++) { // 갈라진 금
    let x = Math.random() * w, y = Math.random() * hgt; g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 9; k++) { x += (Math.random() - 0.5) * 70; y += 18 + Math.random() * 40; g.lineTo(x, y); }
    g.stroke();
  }
}, { repeat: [1, 1] });
const skyTex = () => canvasTexture(1024, 512, (g, w, hgt) => {
  const k = g.createLinearGradient(0, 0, 0, hgt);
  k.addColorStop(0, "#557fb3"); k.addColorStop(0.3, "#8fb0d0"); k.addColorStop(0.44, "#cfd6d6"); k.addColorStop(0.5, "#f3dcb8"); k.addColorStop(0.56, "#f0c898"); k.addColorStop(1, "#e7c39a");
  g.fillStyle = k; g.fillRect(0, 0, w, hgt);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) { // 높고 얇은 저녁 구름: 옆으로 긴 흐린 덩어리를 겹친다
    const x = rnd() * w, y = hgt * (0.12 + rnd() * 0.3), rx = 60 + rnd() * 150, ry = 7 + rnd() * 16;
    g.save(); g.translate(x, y); g.scale(1, ry / rx);
    const c = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    c.addColorStop(0, `rgba(255, ${236 + Math.round(rnd() * 14)}, ${212 + Math.round(rnd() * 26)}, ${0.1 + rnd() * 0.16})`); c.addColorStop(1, "rgba(255, 240, 220, 0)");
    g.fillStyle = c; g.fillRect(-rx, -rx, rx * 2, rx * 2); g.restore();
    if (x < rx) i--, seed += 3; // 이음매(왼쪽 끝)에 걸친 구름은 다시 뽑는다
  }
});
// 해 질 녘 긴 그림자: 왼쪽 건물이 길 위에 드리우는 그늘
const shadeTex = () => canvasTexture(512, 8, (g, w, hgt) => {
  const k = g.createLinearGradient(0, 0, w, 0);
  k.addColorStop(0, "rgba(24, 20, 34, 0.62)"); k.addColorStop(0.09, "rgba(26, 22, 38, 0.44)"); k.addColorStop(0.5, "rgba(28, 24, 40, 0.38)"); k.addColorStop(0.66, "rgba(28, 24, 40, 0)");
  k.addColorStop(0.9, "rgba(24, 18, 12, 0)"); k.addColorStop(0.97, "rgba(24, 18, 12, 0.3)"); k.addColorStop(1, "rgba(24, 18, 12, 0.5)");
  g.fillStyle = k; g.fillRect(0, 0, w, hgt);
});

// 깊이 사진(가까울수록 밝다)을 읽어 벽면을 실제로 들이고 내민다: 차양·화분은 튀어나오고 열린 문 안은 들어간다.
export const SEG = 160;
export function relief(img, geo, flip) {
  const n = SEG + 1, c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (flip) { g.translate(n, 0); g.scale(-1, 1); }
  g.drawImage(img, 0, 0, n, n);
  const px = g.getImageData(0, 0, n, n).data, d = new Float32Array(n * n);
  for (let i = 0; i < d.length; i++) d[i] = px[i * 4] / 255;
  // 깊이 사진은 아래로 갈수록 가깝게 읽힌다(올려다본 기울기). 벽을 기울어진 평면으로 맞춰 빼야 1층 벽이 통째로 불룩 나오지 않는다.
  // 평면 d ≈ a + b·x + c·y 를 맞추고, 벽에서 먼 점(문 안·화분)은 빼고 다시 맞추기를 몇 번 되풀이한다.
  const res = new Float32Array(n * n); let keep = null, co = [0, 0, 0];
  for (let it = 0; it < 5; it++) {
    let s1 = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, sd = 0, sdx = 0, sdy = 0;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const i = y * n + x; if (keep && !keep[i]) continue;
      const u = x / (n - 1) - 0.5, v = y / (n - 1) - 0.5, w = d[i];
      s1++; sx += u; sy += v; sxx += u * u; sxy += u * v; syy += v * v; sd += w; sdx += w * u; sdy += w * v;
    }
    // 3×3 정규방정식을 크래머 공식으로 푼다
    const det = (a, b, c, e, f, g, h, k, l) => a * (f * l - g * k) - b * (e * l - g * h) + c * (e * k - f * h);
    const D = det(s1, sx, sy, sx, sxx, sxy, sy, sxy, syy) || 1e-9;
    co = [det(sd, sx, sy, sdx, sxx, sxy, sdy, sxy, syy) / D, det(s1, sd, sy, sx, sdx, sxy, sy, sdy, syy) / D, det(s1, sx, sd, sx, sxx, sdx, sy, sxy, sdy) / D];
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) res[y * n + x] = d[y * n + x] - (co[0] + co[1] * (x / (n - 1) - 0.5) + co[2] * (y / (n - 1) - 0.5));
    const ab = Float32Array.from(res, Math.abs).sort(), thr = ab[Math.floor(ab.length * 0.6)];
    keep = new Uint8Array(n * n); for (let i = 0; i < keep.length; i++) keep[i] = Math.abs(res[i]) <= thr ? 1 : 0;
  }
  const sorted = Float32Array.from(res).sort(), at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  // 벽면을 0으로 두고, 가장 가까운 것(화분·차양)이 RELIEF_OUT만큼 나오게 같은 비율로 편다.
  // 튀어나온 것이 거의 없는 평평한 건물은 잔 굴곡이 크게 부풀지 않게, 사진 전체의 깊이 폭에 견주어 배율을 묶는다
  const hi = at(0.985), span = at(0.999) - at(0.001), K = RELIEF_OUT / Math.max(0.05, hi, span * 0.3);
  let r = new Float32Array(n * n);
  for (let i = 0; i < d.length; i++) {
    const m = res[i] * K;
    // 벽면 근처의 잔 굴곡은 버려 벽돌 면을 평평하게 두고, 들어간 쪽(유리·실내)은 조금만 들여 창틀이 휘지 않게 한다
    r[i] = m > 0 ? Math.min(RELIEF_OUT, Math.max(0, m - 0.06)) : Math.max(-RELIEF_IN * 0.4, Math.min(0, m + 0.1) * 0.25);
  }
  // 얇게 튀어나온 것(열린 문짝·기둥·전선)은 면으로 세우면 고무처럼 늘어져 보인다. 덩어리(차양·화분·벤치)만 남긴다.
  // 가로로 얇은 것만 지운다: 세로로 얇고 가로로 긴 차양·벤치 상판은 그대로 남는다
  const sweep = (src, pick) => { const o = new Float32Array(n * n), R = 5;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let v = src[y * n + x]; for (let dx = -R; dx <= R; dx++) { const xx = x + dx; if (xx >= 0 && xx < n) v = pick(v, src[y * n + xx]); } o[y * n + x] = v; }
    return o; };
  const out = new Float32Array(n * n); for (let i = 0; i < out.length; i++) out[i] = Math.max(0, r[i]);
  const opened = sweep(sweep(out, Math.min), Math.max);
  for (let i = 0; i < r.length; i++) if (r[i] > 0) r[i] = Math.min(r[i], opened[i]);
  // 건물의 턱은 거의 다 가로·세로로 곧다: 세로줄, 가로줄 따로 가운데 값을 골라 물결치는 가장자리를 곧게 편다
  const med = (src, sx, sy) => { const o = new Float32Array(n * n), R = 4, buf = new Float32Array(2 * R + 1);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { let k = 0;
      for (let t = -R; t <= R; t++) { const xx = Math.min(n - 1, Math.max(0, x + t * sx)), yy = Math.min(n - 1, Math.max(0, y + t * sy)); buf[k++] = src[yy * n + xx]; }
      o[y * n + x] = Float32Array.from(buf).sort()[R]; }
    return o; };
  r = med(med(r, 0, 1), 1, 0);
  for (let pass = 0; pass < 0; pass++) { // (끔) 뭉개면 차양 아래 문틀이 비스듬한 면을 타고 휘어 보인다: 턱은 날카롭게 둔다
    const b = new Float32Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      let s = 0, k = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < n && yy < n) { s += r[yy * n + xx]; k++; } }
      b[y * n + x] = s / k;
    }
    r = b;
  }
  const posAttr = geo.attributes.position;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const edge = Math.min(1, Math.min(x, n - 1 - x) / 3, y / 3); // 옆 건물·지붕선과 만나는 가장자리는 평평하게
    const up = 1 - y / (n - 1), floor = up < 0.4 ? 1 : up > 0.52 ? 0.3 : 1 - ((up - 0.4) / 0.12) * 0.7; // 요철은 눈높이인 1층에 주고, 비스듬히만 보이는 위층은 조금만
    posAttr.setZ(y * n + x, r[y * n + x] * edge * floor);
  }
  posAttr.needsUpdate = true;
  geo.computeBoundingSphere();
}
// facades: [{ id, name, sub, color, src, depth(깊이 사진, 없어도 됨), ratio(가로/세로), height(m), door(0~1 가로 위치), side("L"|"R") }], ends: [src, src], ground: 바닥 사진
export function createStreetWalk(host, { facades = [], ends = [], ground = null, title = "성수 팝업 골목", onEnter, onNear } = {}) {
  const canvasWrap = h("div", { class: "sw-stage" });
  const labelLayer = h("div", { class: "sw-labels", "aria-hidden": "true" });
  const cap = h("div", { class: "wk-cap" }, h("b", {}, title), h("span", {}, "걸어서 둘러보고, 문으로 들어가요"));
  const keyHint = h("div", { class: "sg-keys", "aria-hidden": "true" },
    h("kbd", {}, "↑"), h("kbd", {}, "↓"), h("span", {}, "걷기"), h("kbd", {}, "←"), h("kbd", {}, "→"), h("span", {}, "돌기"),
    h("span", {}, "마우스로 끌어 둘러보기"), h("kbd", {}, "E"), h("span", {}, "들어가기"));
  const promptName = h("b", {});
  const promptBtn = h("button", { type: "button", class: "btn btn-primary btn-sm" }, "들어가기", h("kbd", {}, "E"));
  const prompt = h("div", { class: "sg-prompt", hidden: true }, h("span", { class: "sg-prompt-icon" }, icon("door-in", 18)), h("div", { class: "sg-prompt-text" }, promptName, h("span", {}, "문 앞이에요 · 들어가서 미션을 해 보세요")), promptBtn);
  const loading = h("div", { class: "wk-loading" }, "성수 거리를 불러오는 중…");
  const fade = h("div", { class: "sw-fade" });
  const mapDots = h("div", { class: "sw-mini-dots" });
  const mapMe = h("span", { class: "sw-mini-me" });
  const mini = h("div", { class: "sw-mini", "aria-hidden": "true" }, mapDots, mapMe);
  // 터치 화면용 방향 버튼 (누르고 있는 동안 걷는다)
  const padBtn = (code, name, label) => h("button", { type: "button", class: `sw-pad-btn is-${name}`, "aria-label": label, "data-code": code }, icon(name === "up" || name === "down" ? "chevron-right" : name === "left" ? "chevron-left" : "chevron-right", 20));
  const pad = h("div", { class: "sw-pad" }, padBtn("ArrowUp", "up", "앞으로"), padBtn("ArrowLeft", "left", "왼쪽으로 돌기"), padBtn("ArrowRight", "right", "오른쪽으로 돌기"), padBtn("ArrowDown", "down", "뒤로"));
  const root = h("div", { class: "swalk", tabindex: "0", role: "application", "aria-label": "성수 거리 걷기. 방향키로 걷고 돌고, 마우스로 끌어 둘러봐요. 문 앞에서 E 키로 들어가요." },
    canvasWrap, labelLayer, cap, mini, prompt, keyHint, pad, fade, loading);
  host.append(root);

  // ── 장면 ──
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.domElement.className = "stage-canvas";
  canvasWrap.append(renderer.domElement);
  const scene = new THREE.Scene();
  const HAZE = new THREE.Color("#e8c9a6");
  scene.fog = new THREE.Fog(HAZE, 34, 150);
  const camera = new THREE.PerspectiveCamera(66, 1.6, 0.08, 400);
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const basic = (opts) => keep(new THREE.MeshBasicMaterial(opts));
  const lit = (opts) => keep(new THREE.MeshLambertMaterial(opts)); // 사진이 아닌 것(건물 옆면·전봇대·간판)은 해를 받게 한다
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  // 해 질 녘: 왼쪽 뒤 높은 곳에서 비스듬히 드는 따뜻한 볕 + 하늘빛
  scene.add(new THREE.HemisphereLight(0xcfdcf0, 0x8a7a6a, 1.5));
  const sun = new THREE.DirectionalLight(0xffd9a8, 2.1); sun.position.set(-6, 9, -4); scene.add(sun);

  // 건물을 길 양쪽에 번갈아 세운다. z는 길을 따라가는 방향. 건물마다 조금씩 들쭉날쭉하게 물려 놓는다.
  const LEAD = 5; // 첫 가게 앞에 조금 걸어 들어갈 길을 둔다
  const cur = { L: LEAD, R: LEAD + 3.4 }; // 양쪽 건물 경계가 서로 어긋나게
  const sign = { L: -1, R: 1 };
  // 샛골목: 건물 줄 사이가 한 번씩 트여 옆 골목이 들여다보인다 (오른쪽은 세 번째 건물 뒤, 왼쪽은 다섯 번째 건물 뒤)
  const ALLEY = 5.2, ALLEY_AFTER = { R: 3, L: 5 }, count = { L: 0, R: 0 }, alleys = [];
  const lots = facades.map((f, i) => {
    const side = f.side || (i % 2 ? "R" : "L"), w = f.height * f.ratio;
    if (count[side]++ === ALLEY_AFTER[side]) { alleys.push({ side, z0: cur[side], z1: cur[side] + ALLEY }); cur[side] += ALLEY; }
    const z0 = cur[side];
    cur[side] += w;
    const set = ((i * 37) % 5) * 0.09; // 건물마다 0~0.36m 뒤로 물린다
    const door = f.door ?? 0.5;
    return { ...f, side, w, z0, zc: z0 + w / 2, set, wallX: sign[side] * (HALF + set), doorZ: z0 + w * (side === "L" ? 1 - door : door) }; // 왼쪽 벽은 사진의 왼쪽이 길 뒤쪽(z가 큰 쪽)이다
  });
  const LEN = Math.max(cur.L, cur.R, 20) + LEAD;
  const PAD = 30; // 걸을 수 있는 길 양 끝 너머로 더 이어지는 거리
  const texLoader = new THREE.TextureLoader();
  const picks = [];
  let pending = lots.length;
  const loaded = () => { if (--pending <= 0) loading.hidden = true; };

  // 사진 위쪽 벽 색을 뽑아 건물 옆면·지붕 테두리에 쓴다
  function wallTone(img) {
    const c = document.createElement("canvas"); c.width = c.height = 12;
    const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, 12, 12);
    const px = g.getImageData(0, 1, 12, 6).data; let r = 0, gg = 0, b = 0;
    for (let i = 0; i < px.length; i += 4) { r += px[i]; gg += px[i + 1]; b += px[i + 2]; }
    const k = px.length / 4;
    return new THREE.Color().setRGB(r / k / 255, gg / k / 255, b / k / 255, THREE.SRGBColorSpace);
  }
  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  const photoTex = (img) => { const t = keep(new THREE.Texture(img)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.needsUpdate = true; return t; };

  // 세로 돌출 간판: 길을 따라 걸을 때 앞뒤로 겹쳐 보여 거리의 깊이가 생긴다
  function bladeTexture(name, color) {
    return canvasTexture(160, 512, (g, w, hgt) => {
      g.fillStyle = "#f6f1e8"; g.fillRect(0, 0, w, hgt);
      g.fillStyle = color || "#3d5a4c"; g.fillRect(0, 0, w, 54); g.fillRect(0, hgt - 16, w, 16);
      g.fillStyle = "#fff"; g.font = "600 24px Pretendard, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("POP-UP", w / 2, 28);
      const chars = [...name.replace(/\s+/g, "")].slice(0, 8), step = Math.min(64, (hgt - 96) / chars.length);
      g.fillStyle = "#26221e"; g.font = `700 ${Math.min(58, step * 0.92)}px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif`;
      chars.forEach((ch, i) => g.fillText(ch, w / 2, 76 + step * (i + 0.5)));
    });
  }
  // 문 앞 입간판(A자)
  function boardTexture(name, sub, color) {
    return canvasTexture(256, 384, (g, w, hgt) => {
      g.fillStyle = "#2b2622"; g.fillRect(0, 0, w, hgt);
      g.strokeStyle = "#c9b79b"; g.lineWidth = 6; g.strokeRect(9, 9, w - 18, hgt - 18);
      g.fillStyle = color || "#d98a5f"; g.fillRect(34, 46, 44, 6);
      g.fillStyle = "#f4ecdf"; g.textBaseline = "top";
      g.font = '700 34px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif';
      const words = name.split(" "); let line = "", y = 70;
      for (const word of words) { const t = line ? `${line} ${word}` : word; if (g.measureText(t).width > w - 68 && line) { g.fillText(line, 34, y); y += 44; line = word; } else line = t; }
      g.fillText(line, 34, y);
      g.font = "500 22px Pretendard, system-ui, sans-serif"; g.fillStyle = "#c9b79b"; g.fillText(sub || "POP-UP STORE", 34, y + 58);
      g.font = "600 24px Pretendard, system-ui, sans-serif"; g.fillStyle = "#f4ecdf"; g.fillText("OPEN  →", 34, hgt - 70);
    });
  }
  const blobTex = keep(canvasTexture(64, 64, (g, w) => { const k = g.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2); k.addColorStop(0, "rgba(20, 16, 14, 0.5)"); k.addColorStop(1, "rgba(20, 16, 14, 0)"); g.fillStyle = k; g.fillRect(0, 0, w, w); }));
  const blobMat = basic({ map: blobTex, transparent: true, depthWrite: false });
  const blobGeo = keep(new THREE.PlaneGeometry(1, 1));
  const shadowBlob = (x, z, sx, sz) => { const m = new THREE.Mesh(blobGeo, blobMat); m.rotation.x = -Math.PI / 2; m.scale.set(sx, sz, 1); m.position.set(x, 0.012, z); m.renderOrder = 3; scene.add(m); };

  // 멀리 보이는 거리 사진은 위쪽(하늘)을 서서히 지워 장면의 하늘과 이어지게 한다
  const vistaFade = keep(canvasTexture(4, 256, (g, w, hgt) => { const k = g.createLinearGradient(0, 0, 0, hgt); k.addColorStop(0, "#000"); k.addColorStop(0.04, "#000"); k.addColorStop(0.22, "#555"); k.addColorStop(0.46, "#fff"); k.addColorStop(1, "#fff"); g.fillStyle = k; g.fillRect(0, 0, w, hgt); }));
  vistaFade.colorSpace = THREE.NoColorSpace;
  const BODY = 9; // 건물 깊이(m)
  const flatGeo = keep(new THREE.PlaneGeometry(1, 1));
  const pipeGeo = keep(new THREE.CylinderGeometry(0.055, 0.055, 1, 8)), pipeMat = lit({ color: 0x8b8782 });
  // 건물 한 채: 사진 정면(깊이가 있으면 들이고 내민 면) + 옆면·지붕 몸통 + 지붕 테두리 + 빗물받이 홈통
  function building({ side, w, height, zc, wallX, src, depth, real }) {
    const grp = new THREE.Group();
    grp.position.set(wallX, 0, zc);
    grp.rotation.y = side === "L" ? Math.PI / 2 : -Math.PI / 2; // 건물 안쪽 좌표: x 정면 가로, y 위, z 길 쪽
    scene.add(grp);
    const frontMat = basic({ color: side === "L" ? 0xc9c3cf : 0xffffff }); // 왼쪽은 그늘 쪽이라 조금 어둡고 차갑게
    const geo = depth ? keep(new THREE.PlaneGeometry(w, height, SEG, SEG)) : null;
    const front = new THREE.Mesh(geo || flatGeo, frontMat);
    if (!geo) front.scale.set(w, height, 1);
    front.position.y = height / 2;
    grp.add(front);
    const bodyMat = lit({ color: 0x77695f });
    // 몸통은 들어간 문·창 뒤로 물려 두고(앞면이 비치지 않게), 그 사이 옆·윗면은 얇은 판으로 막는다
    const back = RELIEF_IN + 0.06;
    const body = new THREE.Mesh(keep(new THREE.BoxGeometry(w - 0.02, height - 0.02, BODY)), bodyMat);
    body.position.set(0, height / 2, -BODY / 2 - back); grp.add(body);
    for (const sx of [-1, 1]) { const cheek = new THREE.Mesh(flatGeo, bodyMat); cheek.scale.set(back, height, 1); cheek.rotation.y = sx * Math.PI / 2; cheek.position.set(sx * (w / 2 - 0.01), height / 2, -back / 2); grp.add(cheek); }
    // 문 안쪽: 들어간 면 뒤가 비어 보이지 않게 어두운 판을 댄다
    const inner = new THREE.Mesh(flatGeo, basic({ color: 0x1d1814 })); inner.scale.set(w - 0.04, height - 0.04, 1); inner.position.set(0, height / 2, -back + 0.01); grp.add(inner);
    const capMat = lit({ color: 0x5d534c });
    const cap = new THREE.Mesh(keep(new THREE.BoxGeometry(w + 0.06, 0.22, 0.5)), capMat);
    cap.position.set(0, height + 0.05, -0.12); grp.add(cap);
    const pipe = new THREE.Mesh(pipeGeo, pipeMat); pipe.scale.y = height; pipe.position.set(w / 2 - 0.09, height / 2, 0.07); grp.add(pipe);
    const flip = real === false; // 길 끝 너머 채움 건물은 좌우를 뒤집어 같은 건물로 보이지 않게
    const done = loadImage(src).then((img) => {
      const t = photoTex(img);
      if (flip) { t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1; }
      frontMat.map = t; frontMat.needsUpdate = true;
      const tone = wallTone(img); bodyMat.color.copy(tone).multiplyScalar(0.82); capMat.color.copy(tone).multiplyScalar(0.6);
    });
    if (geo) loadImage(depth).then((img) => relief(img, geo, flip)).catch(() => {});
    return { grp, front, frontMat, done };
  }
  for (const lot of lots) {
    const b = building(lot);
    lot.b = b;
    b.done.then(loaded, loaded);
    // 눌러서 고를 때는 평평한 보이지 않는 면으로 받는다 (들쭉날쭉한 면 수만 개를 매번 검사하지 않게)
    const pick = new THREE.Mesh(flatGeo, basic({ visible: false }));
    pick.scale.set(lot.w, lot.height, 1); pick.position.set(lot.wallX, lot.height / 2, lot.zc); pick.rotation.y = b.grp.rotation.y;
    pick.userData.lot = lot; scene.add(pick); picks.push(pick);
    // 돌출 간판: 건물 모서리 쪽 2층 높이
    const blade = new THREE.Mesh(keep(new THREE.BoxGeometry(0.72, 2.3, 0.1)), [lit({ color: 0x2b2622 }), lit({ color: 0x2b2622 }), lit({ color: 0x2b2622 }), lit({ color: 0x2b2622 }), lit({ map: keep(bladeTexture(lot.name, lot.color)), emissive: 0x3a352e }), lit({ map: keep(bladeTexture(lot.name, lot.color)), emissive: 0x3a352e })]);
    const bz = lot.doorZ + (lot.doorZ > lot.zc ? -1 : 1) * Math.min(2.6, lot.w * 0.28);
    blade.position.set(lot.wallX - sign[lot.side] * 0.62, Math.min(5.2, lot.height * 0.5), bz); scene.add(blade);
    const arm = new THREE.Mesh(keep(new THREE.BoxGeometry(0.9, 0.05, 0.05)), lit({ color: 0x2b2622 }));
    arm.position.set(lot.wallX - sign[lot.side] * 0.5, blade.position.y + 1.05, bz); scene.add(arm);
    // 입간판: 문 옆 길가에 세워 둔다
    const bt = keep(boardTexture(lot.name, lot.sub, lot.color)), boardMat = lit({ map: bt }), bx = lot.wallX - sign[lot.side] * 0.95, bzz = lot.doorZ + (lot.doorZ > lot.zc ? 1 : -1) * 1.35;
    for (const s of [-1, 1]) {
      const leaf = new THREE.Mesh(flatGeo, boardMat);
      leaf.scale.set(0.62, 0.94, 1); leaf.position.set(bx, 0.47, bzz + s * 0.16); leaf.rotation.set(s * -0.17, s > 0 ? 0 : Math.PI, 0, "YXZ");
      scene.add(leaf);
    }
    shadowBlob(bx, bzz, 1.3, 1.1);
    lot.label = h("div", { class: "sw-label" }, h("b", {}, lot.name), lot.sub ? h("span", {}, lot.sub) : null);
    labelLayer.append(lot.label);
    mapDots.append(h("i", { class: `sw-mini-dot is-${lot.side}`, style: { top: `${(1 - lot.doorZ / LEN) * 100}%` } }));
  }
  if (!lots.length) loading.hidden = true;
  // 걸을 수 있는 구간 앞뒤로도 건물이 이어진다: 반대쪽 끝 건물의 사진을 뒤집어 다시 쓴다 (가까이 갈 수 없는 거리)
  if (lots.length) for (const s of ["L", "R"]) {
    const mine = lots.filter((l) => l.side !== s); // 맞은편 건물을 쓰면 바로 옆에 같은 건물이 서지 않는다
    let k = 0;
    for (let z = cur[s]; z < LEN + PAD; k++) { const f = mine[k % mine.length]; building({ side: s, w: f.w, height: f.height, zc: z + f.w / 2, wallX: sign[s] * (HALF + (k % 3) * 0.12), src: f.src, real: false }); z += f.w; }
    k = 2;
    for (let z = s === "L" ? LEAD : LEAD + 3.4; z > -PAD; k++) { const f = mine[(mine.length * 9 - k) % mine.length]; z -= f.w; building({ side: s, w: f.w, height: f.height, zc: z + f.w / 2, wallX: sign[s] * (HALF + (k % 3) * 0.12), src: f.src, real: false }); }
  }

  // 길: 위에서 찍은 골목 바닥 사진을 길 따라 이어 붙인다 (좌우를 번갈아 뒤집어 이음매가 안 보이게). 사진이 없으면 그린 아스팔트.
  const GW = HALF * 2 + 1.2, gz0 = -PAD - 4, gz1 = LEN + PAD + 4;
  const groundGeo = keep(new THREE.BufferGeometry());
  const TILE = GW * 16 / 9;
  groundGeo.setAttribute("position", new THREE.Float32BufferAttribute([-GW / 2, 0, gz0, GW / 2, 0, gz0, GW / 2, 0, gz1, -GW / 2, 0, gz1], 3));
  groundGeo.setAttribute("uv", new THREE.Float32BufferAttribute([gz0 / TILE, 0, gz0 / TILE, 1, gz1 / TILE, 1, gz1 / TILE, 0], 2));
  groundGeo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  groundGeo.setIndex([0, 2, 1, 0, 3, 2]);
  const groundMat = basic({ color: 0xffffff });
  scene.add(new THREE.Mesh(groundGeo, groundMat));
  if (ground) texLoader.load(ground, (t) => { keep(t); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.wrapS = THREE.MirroredRepeatWrapping; groundMat.map = t; groundMat.needsUpdate = true; });
  else { const t = keep(asphaltTex()); t.repeat.set(TILE / 6.5, GW / 6.5); groundMat.map = t; }
  // 샛골목: 바닥을 안쪽으로 잇고, 양옆 건물의 옆면을 세우고, 골목 끝에 멀리 이어지는 거리 사진을 둔다
  const ALLEY_DEEP = 24;
  alleys.forEach((a, i) => {
    const sg = sign[a.side], x0 = sg * (HALF + 0.5), x1 = sg * (HALF + ALLEY_DEEP), zc = (a.z0 + a.z1) / 2;
    const g = keep(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute([x0, 0.002, a.z0, x1, 0.002, a.z0, x1, 0.002, a.z1, x0, 0.002, a.z1], 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0.2, ALLEY_DEEP / TILE, 0.2, ALLEY_DEEP / TILE, 0.8, 0, 0.8], 2));
    g.setIndex(sg > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
    scene.add(new THREE.Mesh(g, groundMat));
    // 좁은 골목은 그늘져 있다
    const sh = new THREE.Mesh(flatGeo, basic({ color: 0x1a1622, transparent: true, opacity: 0.34, depthWrite: false })); sh.rotation.x = -Math.PI / 2; sh.scale.set(ALLEY_DEEP, ALLEY, 1); sh.position.set((x0 + x1) / 2, 0.006, zc); sh.renderOrder = 2; scene.add(sh);
    // 골목 양옆: 그 자리 건물의 옆면 (정면 사진을 다시 써서 창과 벽 재질이 이어진다)
    const mine = lots.filter((l) => l.side === a.side);
    const before = mine.filter((l) => l.z0 + l.w <= a.z0 + 0.01).pop(), after = mine.find((l) => l.z0 >= a.z1 - 0.01);
    for (const [lot, z, ry] of [[before, a.z0 + 0.02, 0], [after, a.z1 - 0.02, Math.PI]]) {
      if (!lot) continue;
      const m = basic({ color: 0x8f8a99 }), wall = new THREE.Mesh(flatGeo, m);
      wall.scale.set(BODY, lot.height, 1); wall.rotation.y = ry; wall.position.set(sg * (HALF + lot.set + BODY / 2), lot.height / 2, z);
      scene.add(wall);
      lot.b.done.then(() => { m.map = lot.b.frontMat.map; m.needsUpdate = true; }, () => {});
    }
    const src = ends[(i + 1) % Math.max(1, ends.length)];
    if (src) {
      const W = 24, H = W * 9 / 16, m = basic({ color: 0xd9d2cc, fog: false, alphaMap: vistaFade, transparent: true }), far = new THREE.Mesh(flatGeo, m);
      far.scale.set(W, H, 1); far.rotation.y = a.side === "L" ? Math.PI / 2 : -Math.PI / 2;
      far.position.set(x1, H * 0.5 - H * 0.42 + EYE, zc);
      scene.add(far);
      texLoader.load(src, (t) => { keep(t); t.colorSpace = THREE.SRGBColorSpace; m.map = t; m.needsUpdate = true; });
    }
  });
  const flat = (w, len, material, x, y, zc = LEN / 2) => { const m = new THREE.Mesh(flatGeo, material); m.rotation.x = -Math.PI / 2; m.scale.set(w, len, 1); m.position.set(x, y, zc); scene.add(m); return m; };
  // 건물 그늘: 왼쪽 건물들이 길 위에 길게 드리우고, 벽과 바닥이 만나는 곳은 더 어둡다
  const shade = flat(GW, gz1 - gz0, basic({ map: keep(shadeTex()), transparent: true, depthWrite: false }), 0, 0.008, (gz0 + gz1) / 2);
  shade.renderOrder = 2;

  // 하늘과 길 끝 풍경
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(300, 32, 16)), basic({ map: keep(skyTex()), side: THREE.BackSide, fog: false, depthWrite: false }));
  scene.add(sky);
  ends.slice(0, 2).forEach((src, i) => {
    if (!src) return;
    const W = 34, H = W * 9 / 16, m = basic({ color: 0xffffff, fog: false, alphaMap: vistaFade, transparent: true });
    const mesh = new THREE.Mesh(flatGeo, m);
    mesh.scale.set(W, H, 1);
    mesh.position.set(0, H * 0.5 - H * 0.42 + EYE, i ? LEN + PAD : -PAD); // 사진의 지평선을 눈높이에 맞춘다
    mesh.rotation.y = i ? Math.PI : 0;
    scene.add(mesh);
    texLoader.load(src, (t) => { keep(t); t.colorSpace = THREE.SRGBColorSpace; m.map = t; m.needsUpdate = true; });
  });

  // 전봇대·변압기·전선 — 걸을 때 앞뒤로 엇갈려 보여 깊이감이 생긴다
  const poleMat = lit({ color: 0x77706a }), wireMat = keep(new THREE.LineBasicMaterial({ color: 0x1f1c1a, transparent: true, opacity: 0.8 }));
  const poleGeo = keep(new THREE.CylinderGeometry(0.11, 0.15, 9.2, 10));
  const poles = [];
  for (let z = -PAD + 8, i = 0; z < LEN + PAD - 6; z += 19, i++) {
    const s = i % 2 ? 1 : -1, x = s * (HALF - 0.42), pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(x, 4.6, z); scene.add(pole);
    const arm = new THREE.Mesh(keep(new THREE.BoxGeometry(1.7, 0.09, 0.09)), poleMat); arm.position.set(x - s * 0.3, 8.5, z); scene.add(arm);
    const arm2 = new THREE.Mesh(keep(new THREE.BoxGeometry(1.2, 0.08, 0.08)), poleMat); arm2.position.set(x - s * 0.2, 7.7, z); scene.add(arm2);
    if (i % 2 === 0) { const box = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.26, 0.26, 0.7, 12)), lit({ color: 0x8d8a86 })); box.position.set(x - s * 0.36, 7.0, z); scene.add(box); }
    shadowBlob(x, z, 0.9, 0.9);
    poles.push(new THREE.Vector3(x - s * 0.3, 8.5, z));
  }
  const wire = (a, b, sag) => {
    const pts = []; for (let k = 0; k <= 14; k++) { const u = k / 14; pts.push(new THREE.Vector3(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u - Math.sin(Math.PI * u) * sag, a.z + (b.z - a.z) * u)); }
    scene.add(new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints(pts)), wireMat));
  };
  for (let i = 0; i + 1 < poles.length; i++) for (const [dy, dx, sag] of [[0, -0.7, 0.5], [0, 0.7, 0.55], [0, 0, 0.45], [-0.8, -0.45, 0.7], [-0.8, 0.45, 0.75], [-1.7, 0, 0.95]])
    wire(new THREE.Vector3(poles[i].x + dx, poles[i].y + dy, poles[i].z), new THREE.Vector3(poles[i + 1].x + dx, poles[i + 1].y + dy, poles[i + 1].z), sag);

  // ── 움직임 ──
  const pos = new THREE.Vector3(0.4, EYE, 1.4);
  let yaw = 0, pitch = 0, yawTo = 0, pitchTo = 0; // yaw 0 = 길을 따라 앞으로(+z)
  const vel = new THREE.Vector2();
  const held = new Set();
  let goal = null;       // 클릭한 곳으로 걸어가기 { x, z, lot? }
  let near = null, bob = 0, running = false, rafId = 0, last = 0, entering = false, moved = 0;
  let drop = 0; // 하늘에서 내려앉는 중(1 → 0): 눈높이보다 높은 곳에서 아래를 보며 내려온다
  const clampPos = () => {
    pos.x = Math.max(-HALF + MARGIN, Math.min(HALF - MARGIN, pos.x));
    pos.z = Math.max(0.6, Math.min(LEN - 0.6, pos.z));
  };
  const doorPoint = (lot) => ({ x: sign[lot.side] * (HALF - MARGIN - 0.1), z: lot.doorZ });
  const face = (x, z) => { yawTo = Math.atan2(x - pos.x, z - pos.z); const d = ((yawTo - yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; yawTo = yaw + d; };

  function enter(lot) {
    if (entering || !lot) return;
    entering = true; goal = null; held.clear();
    face(lot.wallX, lot.doorZ); pitchTo = 0;
    root.classList.add("is-entering");
    setTimeout(() => { entering = false; root.classList.remove("is-entering"); onEnter?.(lot.id); }, reducedMotion() ? 0 : 420);
  }

  const proj = new THREE.Vector3();
  let boxW = 1, boxH = 1;
  function frame(now) {
    rafId = running ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    // 키: ↑↓·W/S 앞뒤, ←→ 돌기, A/D 옆걸음
    const fwd = (held.has("ArrowUp") || held.has("KeyW") ? 1 : 0) - (held.has("ArrowDown") || held.has("KeyS") ? 1 : 0);
    const strafe = (held.has("KeyD") ? 1 : 0) - (held.has("KeyA") ? 1 : 0);
    const turn = (held.has("ArrowLeft") ? 1 : 0) - (held.has("ArrowRight") ? 1 : 0);
    if (turn) yawTo += turn * TURN * dt;
    if (fwd || strafe) goal = null;
    let wx = 0, wz = 0;
    if (goal && !entering) {
      const dx = goal.x - pos.x, dz = goal.z - pos.z, d = Math.hypot(dx, dz);
      if (d < 0.25) { const lot = goal.lot; goal = null; if (lot) enter(lot); }
      else { wx = dx / d; wz = dz / d; if (d > 1.2) face(goal.x, goal.z); }
    } else if (!entering) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      wx = s * fwd - c * strafe; wz = c * fwd + s * strafe;
      const n = Math.hypot(wx, wz); if (n > 1) { wx /= n; wz /= n; }
    }
    const speed = held.has("ShiftLeft") || held.has("ShiftRight") ? RUN : WALK;
    const ease = 1 - Math.pow(0.0005, dt);
    vel.x += (wx * speed - vel.x) * ease; vel.y += (wz * speed - vel.y) * ease;
    if (entering) vel.set(0, 0);
    const bx = pos.x, bz = pos.z;
    pos.x += vel.x * dt; pos.z += vel.y * dt; clampPos();
    const stepLen = Math.hypot(pos.x - bx, pos.z - bz);
    moved += stepLen;
    if (goal && stepLen < 0.002 && vel.length() > 0.5) goal = null; // 벽에 막혔다
    const k = reducedMotion() ? 1 : 1 - Math.pow(0.00002, dt);
    yaw += (yawTo - yaw) * k; pitch += (pitchTo - pitch) * k;
    bob += stepLen * (Math.PI * 2 / 1.45);
    const moving = Math.min(1, vel.length() / WALK);
    drop = drop < 0.002 ? 0 : drop * Math.pow(0.03, dt);
    camera.position.set(pos.x, EYE + drop * drop * 7 + (reducedMotion() ? 0 : Math.sin(bob) * 0.032 * moving), pos.z);
    camera.rotation.set(0, 0, 0);
    camera.rotation.order = "YXZ";
    camera.rotation.y = yaw + Math.PI; // 카메라는 -z를 보므로 반 바퀴 돌린다
    camera.rotation.x = pitch - drop * 0.55;
    camera.rotation.z = reducedMotion() ? 0 : Math.cos(bob / 2) * 0.004 * moving;
    sky.position.copy(camera.position);
    renderer.render(scene, camera);

    // 가장 가까운 문
    let best = null, bd = DOOR_REACH;
    for (const lot of lots) { const d = Math.hypot(lot.wallX - pos.x, lot.doorZ - pos.z); if (d < bd) { bd = d; best = lot; } }
    if (best !== near) {
      near = best;
      prompt.hidden = !near;
      if (near) promptName.textContent = near.name;
      onNear?.(near?.id || null);
    }
    // 간판 라벨
    for (const lot of lots) {
      proj.set(lot.wallX - sign[lot.side] * 0.4, 3.05, lot.doorZ).project(camera);
      const d = Math.hypot(lot.wallX - pos.x, lot.doorZ - pos.z);
      const on = proj.z < 1 && proj.z > -1 && Math.abs(proj.x) < 1.1 && d < 15; // 멀리서는 돌출 간판이 이름을 알려 준다
      if (lot.label.hidden === on) lot.label.hidden = !on;
      if (!on) continue;
      lot.label.style.transform = `translate(${((proj.x * 0.5 + 0.5) * boxW).toFixed(1)}px, ${((-proj.y * 0.5 + 0.5) * boxH).toFixed(1)}px) translate(-50%, -100%) scale(${Math.max(0.72, Math.min(1, 9 / d)).toFixed(3)})`;
      lot.label.classList.toggle("is-near", lot === near);
      lot.label.style.opacity = d > 10 ? String(Math.max(0, (15 - d) / 5)) : "";
    }
    mapMe.style.top = `${(1 - pos.z / LEN) * 100}%`;
    mapMe.style.left = `${50 + (pos.x / HALF) * 34}%`;
    root.classList.toggle("is-moved", moved > 3);
  }

  // ── 입력 ──
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
  const active = () => running && !entering && (document.activeElement === document.body || root.contains(document.activeElement));
  const onKeyDown = (e) => {
    if (!active() || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (KEYS.has(e.code)) { e.preventDefault(); held.add(e.code); return; }
    if ((e.code === "KeyE" || e.code === "Enter") && near && !e.repeat && !e.target.closest?.("button")) { e.preventDefault(); enter(near); }
  };
  const onKeyUp = (e) => held.delete(e.code);
  const onBlur = () => held.clear();
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  let drag = null;
  const onDown = (e) => {
    if (e.target.closest("button")) return;
    drag = { x: e.clientX, y: e.clientY, yaw: yawTo, pitch: pitchTo, far: 0 };
    canvasWrap.setPointerCapture?.(e.pointerId);
    root.classList.add("is-dragging");
    root.focus({ preventScroll: true });
  };
  const onMove = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.far = Math.max(drag.far, Math.hypot(dx, dy));
    if (drag.far < 5) return;
    yawTo = drag.yaw + dx * 0.0042; // 화면을 끌어당기는 느낌: 오른쪽으로 끌면 왼쪽을 본다
    pitchTo = Math.max(-0.5, Math.min(0.62, drag.pitch + dy * 0.0032));
  };
  const onUp = (e) => {
    const d = drag; drag = null;
    root.classList.remove("is-dragging");
    if (!d || d.far >= 5 || entering) return;
    // 끌지 않고 눌렀다 → 그 자리로 걸어간다 (가게 정면을 누르면 문 앞으로 가서 들어간다)
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const wall = ray.intersectObjects(picks, false)[0];
    if (wall) { const lot = wall.object.userData.lot, p = doorPoint(lot); goal = { x: p.x, z: p.z, lot }; return; }
    if (ray.ray.intersectPlane(groundPlane, hit) && hit.distanceTo(camera.position) < 60) goal = { x: Math.max(-HALF + MARGIN, Math.min(HALF - MARGIN, hit.x)), z: Math.max(0.6, Math.min(LEN - 0.6, hit.z)) };
  };
  const onWheel = (e) => { e.preventDefault(); goal = null; const s = Math.sin(yaw), c = Math.cos(yaw), d = -e.deltaY * (e.deltaMode ? 30 : 1) * 0.012; pos.x += s * d; pos.z += c * d; clampPos(); };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  canvasWrap.addEventListener("pointerdown", onDown);
  canvasWrap.addEventListener("pointermove", onMove);
  canvasWrap.addEventListener("pointerup", onUp);
  canvasWrap.addEventListener("pointercancel", () => { drag = null; root.classList.remove("is-dragging"); });
  root.addEventListener("wheel", onWheel, { passive: false });
  promptBtn.addEventListener("click", () => enter(near));
  for (const b of pad.children) {
    const off = () => held.delete(b.dataset.code);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); goal = null; held.add(b.dataset.code); b.setPointerCapture?.(e.pointerId); });
    b.addEventListener("pointerup", off); b.addEventListener("pointercancel", off); b.addEventListener("lostpointercapture", off);
  }
  for (const lot of lots) lot.label.addEventListener("click", () => { const p = doorPoint(lot); goal = { x: p.x, z: p.z, lot }; });

  const ro = new ResizeObserver(() => {
    boxW = Math.max(1, root.clientWidth); boxH = Math.max(1, root.clientHeight);
    renderer.setSize(boxW, boxH, false);
    camera.aspect = boxW / boxH;
    camera.fov = boxW < boxH ? 78 : 66; // 세로 화면에서는 더 넓게 본다
    camera.updateProjectionMatrix();
  });
  ro.observe(root);

  return {
    el: root,
    start() { if (running) return; running = true; last = performance.now(); rafId = requestAnimationFrame(frame); },
    stop() { running = false; held.clear(); cancelAnimationFrame(rafId); },
    // 목록에서 고른 상점 문 앞으로 걸어간다
    walkTo(id) { const lot = lots.find((l) => l.id === id); if (!lot) return false; const p = doorPoint(lot); goal = { x: p.x - sign[lot.side] * 1.6, z: p.z }; return true; },
    get position() { return { x: pos.x, z: pos.z, yaw }; },
    // 그 자리에 세운다 (개발·시연용)
    place(x, z, heading = 0) { goal = null; pos.x = x; pos.z = z; clampPos(); yaw = yawTo = heading; pitch = pitchTo = 0; vel.set(0, 0); },
    get alleys() { return alleys.map((a) => ({ ...a })); },
    // 하늘에서 그 가게 앞 거리로 내려앉는다: 문에서 몇 걸음 떨어진 길 가운데에 서서 가게 쪽을 본다
    landAt(id) {
      const lot = lots.find((l) => l.id === id); if (!lot) return false;
      const z = lot.doorZ > 7.5 ? lot.doorZ - 6.5 : lot.doorZ + 6.5, x = -sign[lot.side] * 1.2;
      this.place(x, z, Math.atan2(lot.wallX - x, lot.doorZ - z));
      drop = reducedMotion() ? 0 : 1; moved = 0;
      return true;
    },
    dispose() {
      this.stop(); ro.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const d of disposables) d.dispose?.();
      renderer.dispose(); renderer.forceContextLoss?.();
      root.remove();
    },
  };
}
export { canvasTexture, skyTex, asphaltTex };
