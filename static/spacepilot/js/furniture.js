// 매장 가구·집기 모형 — 사진 재질(원목·석재·천)과 실제 가구에 가까운 형태로 만든다.
// miniature.js가 createFurniture(kit)으로 한 번 만들어 쓰고, 요소 하나마다 fill()을 부른다.
// 좌표: 요소 중심이 원점, y가 위. 긴 쪽이 x가 되도록 지어 놓고 세로로 긴 요소는 통째로 90° 돌린다.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

const rnd = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

// 사진 재질: 한 장이 실제로 덮는 길이(m). 가구 크기와 상관없이 결의 크기가 같게 보이도록 면마다 다시 펼친다.
const TEX = {
  oak: { file: "tex/oak", tile: 1.1 },
  linen: { file: "tex/linen", tile: 0.6 },
  knit: { file: "tex/knit", tile: 0.2 },
  stone: { file: "tex/stone", tile: 1.5 },
  rug: { file: "tex/rug", tile: 1.2 },
  concrete: { file: "floor1", tile: 2.8 },
};
const FABRIC = ["#F1EBE0", "#DCCFBB", "#BBA98F", "#A9B6A4", "#8D9BAC", "#CDBBAF", "#4C515A", "#E7DAC2", "#2E3A4D", "#9A6F52", "#6E7B66", "#D9B7B0"];
const BOXC = ["#F3EEE6", "#E2D5C3", "#C9B9A6", "#B8C4B4", "#9FB0BF", "#E6CFC8", "#3B3F46", "#EBDCC0"];
const BOOKC = ["#E9E2D6", "#B9A58C", "#7F8B7A", "#6F7F93", "#C9A9A0", "#3E434B", "#D8C7A6"];

export function createFurniture({ mat, PALETTE, quality, WALL_HIGH = 2.7, mediaDir = "media/rooms/", onTexture }) {
  const LOW = quality.tier === "low";

  // ── 재질 ────────────────────────────────────────────────────────────────
  const loader = new THREE.TextureLoader(), texCache = new Map(), mats = new Map();
  // 사진이 도착하기 전에는 재질이 검게 보이지 않도록 사진의 평균색으로 칠해 두고, 도착하면 사진을 입힌다.
  const AVG = { oak: "#D8BC93", linen: "#D9D2C4", knit: "#CFC8BC", stone: "#E4E0D8", rug: "#CDB894", concrete: "#9C9A96" };
  function tex(name) {
    let e = texCache.get(name);
    if (e) return e;
    e = { t: null, ready: false, wait: [] };
    e.t = loader.load(`${mediaDir}${TEX[name].file}${LOW ? "_m" : ""}.webp`, () => { e.ready = true; for (const fn of e.wait.splice(0)) fn(); onTexture?.(); });
    e.t.colorSpace = THREE.SRGBColorSpace; e.t.wrapS = e.t.wrapT = THREE.MirroredRepeatWrapping; e.t.anisotropy = 8;
    texCache.set(name, e);
    return e;
  }
  const pm = (key, make) => { let m = mats.get(key); if (!m) mats.set(key, (m = make())); return m; };
  // 사진 재질(색은 사진에 곱해진다). bump: 같은 사진의 밝기로 표면 요철을 낸다.
  const tm = (name, color = "#FFFFFF", { rough = 0.8, metal = 0, bump = 0, env = 0.42, vc = false } = {}) => pm(`t|${name}|${color}|${rough}|${metal}|${bump}|${env}|${vc}`, () => {
    const e = tex(name), m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiply(new THREE.Color(AVG[name] || "#FFFFFF")), roughness: rough, metalness: metal, vertexColors: vc });
    m.envMapIntensity = env;
    const apply = () => { m.map = e.t; m.color.set(color); if (bump && !LOW) { m.bumpMap = e.t; m.bumpScale = bump; } m.needsUpdate = true; };
    if (e.ready) apply(); else e.wait.push(apply);
    return m;
  });
  const sm = (color, { rough = 0.8, metal = 0, env = 0.42, emissive, ei = 1, side, vc = false } = {}) => pm(`s|${color}|${rough}|${metal}|${env}|${emissive}|${ei}|${side}|${vc}`, () => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, vertexColors: vc });
    if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = ei; }
    if (side) m.side = side;
    m.envMapIntensity = env;
    return m;
  });
  const OAK = () => tm("oak", "#FFFFFF", { rough: 0.55, bump: 1.2 });
  const OAK_DEEP = () => tm("oak", "#C9A886", { rough: 0.6, bump: 1.2 });
  const STONE = () => tm("stone", "#FFFFFF", { rough: 0.32, env: 0.7 });
  const STEEL = () => sm("#26282C", { rough: 0.48, metal: 0.65, env: 0.7 });        // 검정 분체 도장 철
  const CHROME = () => sm("#E3E4E6", { rough: 0.16, metal: 1, env: 1.15 });
  const BRASS = () => sm("#C8A262", { rough: 0.28, metal: 1, env: 1.0 });
  const PAPER = () => sm("#F6F2EA", { rough: 0.85 });
  // 아래 재질들은 색을 꼭짓점에 싣는다(tint). 색이 달라도 재질이 하나라 요소마다 한 번에 그려진다.
  const FAB = (kind = "linen") => tm(kind, "#FFFFFF", { rough: 0.95, bump: kind === "knit" ? 1.1 : 0.35, env: 0.2, vc: true });
  const fcol = (ci) => FABRIC[((ci % FABRIC.length) + FABRIC.length) % FABRIC.length];
  const GLASSC = ["#7B4A22", "#EEF0EE", "#9DB1A0", "#E3C1BC", "#34383F"];
  const GLASS = () => sm("#FFFFFF", { rough: 0.17, env: 1.0, vc: true });
  const CAP = (ci) => (ci % 2 ? BRASS() : sm("#1F2125", { rough: 0.4, metal: 0.4 }));
  const BOOK = () => sm("#FFFFFF", { rough: 0.75, vc: true });
  const LEAF = () => sm("#FFFFFF", { rough: 0.52, env: 0.6, vc: true });
  function tint(o, hex) {
    const g = o.geometry, c = new THREE.Color(hex), n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return o;
  }
  // 상자 포장: 글자 없이 띠·선만 있는 무늬(색은 상자 색과 곱해진다)
  const labelTex = [];
  function label(v) {
    if (labelTex[v]) return labelTex[v];
    const c = document.createElement("canvas"); c.width = c.height = 128;
    const x = c.getContext("2d");
    x.fillStyle = "#fff"; x.fillRect(0, 0, 128, 128);
    x.fillStyle = "rgba(60,50,40,0.16)";
    if (v === 0) { x.fillRect(0, 0, 128, 30); x.fillRect(40, 60, 48, 3); x.fillRect(48, 70, 32, 2); }
    else if (v === 1) { x.fillRect(0, 0, 22, 128); x.beginPath(); x.arc(74, 60, 17, 0, 7); x.fill(); x.fillRect(52, 92, 44, 2); }
    else { x.fillRect(0, 88, 128, 40); x.strokeStyle = "rgba(60,50,40,0.22)"; x.lineWidth = 2; x.strokeRect(42, 26, 44, 44); }
    x.strokeStyle = "rgba(60,50,40,0.10)"; x.lineWidth = 2; x.strokeRect(1, 1, 126, 126);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return (labelTex[v] = t);
  }
  const pkg = (ci) => pm(`pkg|${ci % 3}`, () => { const m = new THREE.MeshStandardMaterial({ map: label(ci % 3), roughness: 0.7, vertexColors: true }); m.envMapIntensity = 0.35; return m; });

  // ── 형태 도우미 ─────────────────────────────────────────────────────────
  let uvN = 0;
  // 면이 향한 쪽에 맞춰 사진을 실제 크기로 펼친다 (swap: 결을 세로로)
  function boxUV(geo, tile, swap = false, fixed = false) {
    const p = geo.attributes.position, n = geo.attributes.normal, uv = geo.attributes.uv;
    const ou = fixed ? 0.13 : rnd(++uvN, 1), ov = fixed ? 0.29 : rnd(uvN, 2);
    for (let i = 0; i < p.count; i++) {
      const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
      let u, v;
      if (ay >= ax && ay >= az) { u = p.getX(i); v = p.getZ(i); }
      else if (ax >= az) { u = p.getZ(i); v = p.getY(i); }
      else { u = p.getX(i); v = p.getY(i); }
      if (swap) [u, v] = [v, u];
      uv.setXY(i, u / tile + ou, v / tile + ov);
    }
    return geo;
  }
  const mesh = (geo, m, cast = true, receive = true) => { const o = new THREE.Mesh(geo, m); o.castShadow = cast; o.receiveShadow = receive; return o; };
  const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };
  // 모서리를 살짝 굴린 상자. tile을 주면 사진 재질을 실제 크기로 펼치고, 0이면 면마다 한 장씩 그대로 쓴다.
  function tb(w, hh, d, m, { r = 0.012, seg = 2, tile = 0, swap = false, cast = true, receive = true } = {}) {
    w = Math.max(0.004, w); hh = Math.max(0.004, hh); d = Math.max(0.004, d);
    const rr = Math.min(r, Math.min(w, hh, d) / 2 - 0.0006);
    const geo = rr > 0.003 && !(LOW && rr < 0.02) ? new RoundedBoxGeometry(w, hh, d, seg, rr) : new THREE.BoxGeometry(w, hh, d);
    if (tile) boxUV(geo, tile, swap);
    return mesh(geo, m, cast, receive);
  }
  const tex_tb = (name) => TEX[name].tile;
  const cy = (rt, rb, hh, m, seg = 14, cast = true, open = false) => mesh(new THREE.CylinderGeometry(rt, rb, hh, LOW ? Math.max(6, seg >> 1) : seg, 1, open), m, cast);

  const UP = new THREE.Vector3(0, 1, 0);
  function rod(a, b, r, m, seg = 6) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), d = vb.clone().sub(va), o = cy(r, r, d.length(), m, seg);
    o.quaternion.setFromUnitVectors(UP, d.normalize());
    o.position.copy(va).add(vb).multiplyScalar(0.5);
    return o;
  }

  // ── 소품 ────────────────────────────────────────────────────────────────
  function bottle(hgt, r, ci) {
    const g = new THREE.Group();
    const pts = [[0, 0], [r * 0.92, 0], [r, 0.008], [r, hgt * 0.6], [r * 0.88, hgt * 0.69], [r * 0.36, hgt * 0.78], [r * 0.36, hgt * 0.86]].map(([x, y]) => new THREE.Vector2(x, y));
    g.add(tint(mesh(new THREE.LatheGeometry(pts, LOW ? 8 : 12), GLASS()), GLASSC[ci % 5]));
    g.add(at(cy(r * 0.45, r * 0.45, hgt * 0.14, CAP(ci), 10), 0, hgt * 0.93, 0));
    if (!LOW) g.add(at(cy(r * 1.02, r * 1.02, hgt * 0.26, PAPER(), 12, false, true), 0, hgt * 0.33, 0));
    return g;
  }
  function jar(r, hgt, ci) {
    const g = new THREE.Group();
    g.add(at(tint(cy(r, r, hgt, GLASS(), 14), GLASSC[ci % 5]), 0, hgt / 2, 0));
    g.add(at(cy(r * 1.04, r * 1.04, hgt * 0.2, CAP(ci + 1), 14), 0, hgt * 1.08, 0));
    return g;
  }
  const pbox = (w, hh, d, ci) => tint(tb(w, hh, d, pkg(ci), { r: 0.007, seg: 2 }), BOXC[ci % BOXC.length]);
  function paperBag(w, hh, d) {
    const g = new THREE.Group(), kraft = sm("#C7A57B", { rough: 0.9 });
    g.add(at(tb(w, hh, d, kraft, { r: 0.005, seg: 1 }), 0, hh / 2, 0));
    for (const z of [-d * 0.28, d * 0.28]) {
      const hdl = mesh(new THREE.TorusGeometry(w * 0.2, 0.004, 5, 10, Math.PI), sm("#EDE4D3", { rough: 0.9 }), false);
      g.add(at(hdl, 0, hh, z));
    }
    return g;
  }
  function books(g, x, y, z, width, depth, seed) {
    let cur = -width / 2;
    for (let i = 0; cur < width / 2 - 0.02 && i < 12; i++) {
      const t = 0.018 + rnd(seed, i) * 0.02, hh = 0.17 + rnd(seed, i + 30) * 0.08;
      const b = tint(tb(t, hh, depth * (0.8 + rnd(seed, i + 60) * 0.2), BOOK(), { r: 0.003, seg: 1 }), BOOKC[Math.floor(rnd(seed, i + 90) * BOOKC.length)]);
      const lean = i > 2 && rnd(seed, i + 120) > 0.86 ? 0.16 : 0;
      b.rotation.z = -lean;
      g.add(at(b, x + cur + t / 2 + lean * hh * 0.4, y + hh / 2, z));
      cur += t + 0.002 + lean * hh * 0.7;
    }
  }
  function basket(r, hgt) {
    const g = new THREE.Group();
    const body = cy(r, r * 0.8, hgt, tm("rug", "#C2A070", { rough: 0.95, bump: 2.5, env: 0.15 }), 18);
    boxUV(body.geometry, 0.35);
    g.add(at(body, 0, hgt / 2, 0));
    g.add(at(tint(cy(r * 0.93, r * 0.93, 0.02, FAB(), 18, false), fcol(0)), 0, hgt - 0.012, 0));
    return g;
  }
  function frame(w, hh, seed) {
    const g = new THREE.Group();
    g.add(tb(w, hh, 0.016, rnd(seed, 3) > 0.5 ? OAK() : STEEL(), { r: 0.003, seg: 1, tile: tex_tb("oak") }));
    g.add(at(mesh(new THREE.PlaneGeometry(w - 0.03, hh - 0.03), sm(["#EFE7DA", "#D9C9B6", "#C8D2C6"][Math.floor(rnd(seed, 4) * 3)], { rough: 0.9 }), false), 0, 0, 0.0085));
    const k = new THREE.Group(); k.add(g); g.position.y = hh / 2; k.rotation.x = -0.17;
    return k;
  }
  function tray(w, d) { return tb(w, 0.014, d, OAK_DEEP(), { r: 0.005, seg: 1, tile: tex_tb("oak") }); }
  function sign() {
    const g = new THREE.Group();
    g.add(at(tb(0.12, 0.016, 0.045, OAK(), { r: 0.004, seg: 1, tile: tex_tb("oak") }), 0, 0.008, 0));
    const card = tb(0.1, 0.14, 0.004, sm("#FBF9F4", { rough: 0.35, env: 0.8 }), { r: 0, seg: 1 });
    card.rotation.x = -0.16;
    g.add(at(card, 0, 0.085, -0.004));
    return g;
  }
  function mirror(r) {
    const g = new THREE.Group();
    g.add(at(cy(r * 0.55, r * 0.6, 0.012, BRASS(), 18), 0, 0.006, 0));
    g.add(at(cy(0.006, 0.006, r * 1.5, BRASS(), 8), 0, r * 0.75, 0));
    const head = new THREE.Group();
    const rim = cy(r, r, 0.014, BRASS(), 28), glass = cy(r * 0.93, r * 0.93, 0.016, sm("#EEF3F5", { rough: 0.05, metal: 1, env: 1.5, emissive: "#9FB2BD", ei: 0.35 }), 28);
    rim.rotation.x = glass.rotation.x = Math.PI / 2;
    head.add(rim, glass); head.rotation.x = -0.22;
    g.add(at(head, 0, r * 1.9, 0));
    return g;
  }
  // 잎이 줄기에서 바깥으로 뻗는 화분. s: 크기(1 = 바닥에 놓는 큰 화분)
  function plant(seed, s = 1) {
    const g = new THREE.Group();
    const terracotta = rnd(seed, 1) > 0.55;
    const potH = 0.36 * s, potR = 0.19 * s;
    const potM = terracotta ? sm("#B97A5C", { rough: 0.9 }) : tm("stone", "#EDE7DD", { rough: 0.6 });
    const pot = mesh(new THREE.CylinderGeometry(potR, potR * 0.72, potH, 22), potM);
    if (!terracotta) boxUV(pot.geometry, 0.8);
    g.add(at(pot, 0, potH / 2, 0));
    g.add(at(cy(potR * 0.92, potR * 0.92, 0.02 * s, sm("#3E352E", { rough: 1 }), 18, false), 0, potH - 0.012 * s, 0));
    const leafC = ["#2F5A3F", "#3F6E4C", "#587F58"];
    const leafGeo = new THREE.SphereGeometry(1, LOW ? 6 : 10, LOW ? 4 : 7);
    const stems = s > 0.6 ? 3 : 1, perStem = s > 0.6 ? (LOW ? 4 : 7) : LOW ? 4 : 8;
    for (let k = 0; k < stems; k++) {
      const sa = (k / stems) * Math.PI * 2 + rnd(seed, k + 5) * 2, sr = stems > 1 ? potR * 0.35 : 0;
      const top = (s > 0.6 ? 0.75 + rnd(seed, k + 9) * 0.55 : 0.16) * s;
      const sx = Math.cos(sa) * sr, sz = Math.sin(sa) * sr;
      g.add(at(cy(0.01 * s, 0.014 * s, top, sm("#5B4A3A", { rough: 0.9 }), 6), sx, potH + top / 2, sz));
      for (let i = 0; i < perStem; i++) {
        const a = sa + i * 2.4 + rnd(seed, k * 10 + i) * 0.8, tilt = 0.25 + rnd(seed, k * 10 + i + 40) * 0.75;
        const L = (s > 0.6 ? 0.2 + rnd(seed, k * 10 + i + 70) * 0.12 : 0.1 + rnd(seed, i + 70) * 0.05) * (s > 0.6 ? s : 1);
        const leaf = tint(mesh(leafGeo.clone(), LEAF()), leafC[(i + k) % 3]);
        leaf.scale.set(L * 0.36, L * 0.045, L / 2);
        leaf.rotation.order = "YXZ"; leaf.rotation.y = a; leaf.rotation.x = -tilt;
        const y0 = potH + top * (0.45 + (0.55 * (i + 1)) / perStem);
        g.add(at(leaf, sx + Math.sin(a) * Math.cos(tilt) * L / 2, y0 + Math.sin(tilt) * L / 2, sz + Math.cos(a) * Math.cos(tilt) * L / 2));
      }
    }
    return g;
  }
  // 접어 올린 옷 한 더미: 니트·면이 섞이고 맨 위 한 장은 접힌 단이 보인다.
  function foldedStack(g, x, y, z, w, d, seed) {
    const n = 2 + Math.floor(rnd(seed, 7) * 3), knit = rnd(seed, 8) > 0.55, c0 = Math.floor(rnd(seed, 9) * FABRIC.length);
    const th = knit ? 0.045 : 0.032;
    for (let k = 0; k < n; k++) {
      const m = FAB(knit ? "knit" : "linen"), col = fcol(c0 + (rnd(seed, k + 60) > 0.7 ? k : 0));
      const p = tb(w * (0.95 + rnd(seed, k) * 0.05), th, d * (0.95 + rnd(seed, k + 10) * 0.05), m, { r: th * 0.45, seg: 2, tile: TEX[knit ? "knit" : "linen"].tile });
      p.rotation.y = (rnd(seed, k + 20) - 0.5) * 0.09;
      tint(p, col);
      g.add(at(p, x + (rnd(seed, k + 30) - 0.5) * 0.014, y + th / 2 + k * th * 0.96, z + (rnd(seed, k + 40) - 0.5) * 0.014));
      if (k === n - 1 && !LOW) {
        const lip = tb(w * 0.96, th * 0.4, d * 0.42, m, { r: th * 0.18, seg: 1, tile: TEX[knit ? "knit" : "linen"].tile });
        g.add(at(tint(lip, col), x, y + n * th * 0.96 + th * 0.12, z + d * 0.26));
      }
    }
    return n * th;
  }
  // 진열 한 칸: 칸 크기에 맞는 상품 묶음을 하나 놓는다. kinds로 종류를 제한할 수 있다.
  function display(g, x, y, z, bw, bd, seed, maxH = 0.4) {
    const pick = rnd(seed, 1);
    if (pick < 0.26) {                                   // 상자 두세 개
      const n = 2 + Math.floor(rnd(seed, 2) * 2), pw = Math.min(0.2, bw * 0.8), pd = Math.min(0.18, bd * 0.8);
      let yy = y;
      for (let k = 0; k < n; k++) {
        const ph = Math.min(maxH / n, 0.06 + rnd(seed, k + 3) * 0.06), s = 1 - k * 0.1;
        const p = pbox(pw * s, ph, pd * s, Math.floor(rnd(seed, 6) * 8) + k * 3);
        p.rotation.y = (rnd(seed, k + 8) - 0.5) * 0.35;
        g.add(at(p, x, yy + ph / 2, z)); yy += ph;
      }
    } else if (pick < 0.48) {                            // 병 줄
      const n = Math.max(2, Math.min(4, Math.floor(bw / 0.075)));
      for (let k = 0; k < n; k++) {
        const hh = Math.min(maxH, 0.13 + rnd(seed, k + 11) * 0.1);
        g.add(at(bottle(hh, 0.028 + rnd(seed, k + 15) * 0.008, Math.floor(rnd(seed, 16) * 5) + (k % 2)), x + (k - (n - 1) / 2) * 0.072, y, z + ((k % 2) - 0.5) * Math.min(0.08, bd * 0.3)));
      }
    } else if (pick < 0.66) {                            // 접은 옷
      foldedStack(g, x, y, z, Math.min(0.27, bw * 0.86), Math.min(0.22, bd * 0.8), seed + 5);
    } else if (pick < 0.76 && maxH > 0.26) {             // 책
      books(g, x, y, z, Math.min(0.24, bw * 0.85), Math.min(0.15, bd * 0.7), seed + 7);
    } else if (pick < 0.85) {                            // 바구니
      const r = Math.min(0.11, bw * 0.4, bd * 0.42);
      g.add(at(basket(r, Math.min(maxH * 0.8, 0.16)), x, y, z));
    } else if (pick < 0.93) {                            // 유리병 둘
      for (let k = 0; k < 2; k++) g.add(at(jar(0.036, 0.06 + rnd(seed, k + 21) * 0.03, k + Math.floor(rnd(seed, 22) * 5)), x + (k - 0.5) * 0.09, y, z + (k - 0.5) * 0.03));
    } else if (maxH > 0.3) {                             // 기대 놓은 액자
      g.add(at(frame(Math.min(0.2, bw * 0.7), 0.26, seed), x, y, z - bd * 0.15));
    } else g.add(at(plant(seed, 0.42), x, y, z));
  }

  // 옷걸이에 걸린 옷: 어깨선이 있는 윤곽을 두께만큼 밀어낸다.
  const garmentGeo = new Map();
  function garment(kind, len, thick, tile) {
    const key = `${kind}|${len.toFixed(2)}|${thick.toFixed(3)}|${tile}`;
    if (garmentGeo.has(key)) return garmentGeo.get(key);
    const s = new THREE.Shape();
    if (kind === "top") {
      // 목 파임 → 어깨 → 소매 끝(몸판보다 바깥) → 밑단. 소매가 끝나는 곳에서 윤곽이 한 번 들어간다.
      const sl = Math.min(len - 0.1, 0.5), bw = 0.195 + len * 0.02;
      s.moveTo(0, -0.075);
      s.lineTo(0.055, 0);
      s.lineTo(0.2, -0.055);
      s.quadraticCurveTo(0.235, -0.07, 0.24, -0.16);
      s.lineTo(0.252, -sl);
      s.lineTo(0.205, -sl - 0.014);
      s.lineTo(bw, -len);
      s.quadraticCurveTo(0, -len - 0.02, -bw, -len);
      s.lineTo(-0.205, -sl - 0.014);
      s.lineTo(-0.252, -sl);
      s.lineTo(-0.24, -0.16);
      s.quadraticCurveTo(-0.235, -0.07, -0.2, -0.055);
      s.lineTo(-0.055, 0);
      s.closePath();
    } else {
      const tw = 0.16, bw = kind === "skirt" ? 0.25 : 0.15;
      s.moveTo(-tw, 0); s.lineTo(tw, 0); s.lineTo(bw, -len); s.lineTo(-bw, -len); s.closePath();
    }
    const geo = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: !LOW, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 1, curveSegments: LOW ? 2 : 4 });
    geo.translate(0, 0, -thick / 2);
    boxUV(geo, tile, false, true);
    garmentGeo.set(key, geo);
    return geo;
  }

  // ── 가구 ────────────────────────────────────────────────────────────────
  const oakT = TEX.oak.tile;
  function counter(c, L, D, seed) {
    c.add(at(tb(L - 0.1, 0.08, D - 0.1, sm("#24262A", { rough: 0.7 }), { r: 0 }), 0, 0.04, 0));
    const bodyH = 0.8, topY = 0.08 + bodyH;
    if (LOW) c.add(at(tb(L, bodyH, D, OAK(), { r: 0.01, tile: oakT, swap: true }), 0, 0.08 + bodyH / 2, 0));
    else {
      c.add(at(tb(L - 0.03, bodyH, D - 0.03, sm("#4A3B2E", { rough: 0.85 }), { r: 0 }), 0, 0.08 + bodyH / 2, 0));
      // 세로 원목 살(템바보드)로 앞뒤를 두르고 양 끝은 판으로 막는다
      const n = Math.max(2, Math.floor(L / 0.062)), pitch = L / n;
      for (let i = 0; i < n; i++) for (const sgn of [-1, 1]) {
        const slat = tb(pitch - 0.012, bodyH, 0.022, OAK(), { r: 0.008, seg: 2, tile: oakT, swap: true });
        c.add(at(slat, -L / 2 + (i + 0.5) * pitch, 0.08 + bodyH / 2, sgn * (D / 2 - 0.006)));
      }
      for (const sgn of [-1, 1]) c.add(at(tb(0.022, bodyH, D + 0.01, OAK(), { r: 0.006, seg: 1, tile: oakT, swap: true }), sgn * (L / 2 - 0.006), 0.08 + bodyH / 2, 0));
    }
    c.add(at(tb(L + 0.07, 0.04, D + 0.07, STONE(), { r: 0.012, seg: 2, tile: TEX.stone.tile }), 0, topY + 0.02, 0));
    const y = topY + 0.04, n = Math.max(2, Math.floor(L / 0.48)), zr = Math.min(0.14, D * 0.2);
    for (let i = 0; i < n; i++) {
      const x = -L / 2 + (i + 0.5) * (L / n), z = (rnd(seed, i) - 0.5) * zr, s2 = seed + i * 11;
      if (i === 0) {                                     // 계산 단말: 받침 + 기울인 화면 + 카드 단말
        c.add(at(cy(0.05, 0.055, 0.012, STEEL(), 18), x, y + 0.006, z));
        c.add(at(cy(0.008, 0.008, 0.16, STEEL(), 8), x, y + 0.09, z));
        const scr = tb(0.26, 0.18, 0.012, sm("#14171C", { rough: 0.25, env: 0.9, emissive: "#31506F", ei: 0.35 }), { r: 0.005, seg: 1 });
        scr.rotation.x = -0.5;
        c.add(at(scr, x, y + 0.2, z));
        c.add(at(tb(0.07, 0.03, 0.12, sm("#2B2E33", { rough: 0.5 }), { r: 0.008 }), x + 0.22, y + 0.015, z + 0.05));
      } else if (i === n - 1 && n > 2) {                 // 끝에는 화분과 쇼핑백
        c.add(at(plant(s2, 0.45), x + 0.05, y, z));
        if (L > 1.6) { const bag = paperBag(0.19, 0.24, 0.08); bag.rotation.y = 0.3; c.add(at(bag, x - 0.2, y, z)); }
      } else if (i % 3 === 1) {                          // 쟁반 위 병
        c.add(at(tray(0.34, 0.2), x, y + 0.007, z));
        for (let k = 0; k < 3; k++) c.add(at(bottle(0.14 + rnd(s2, k) * 0.1, 0.03, Math.floor(rnd(s2, 9) * 5) + (k % 2)), x + (k - 1) * 0.09, y + 0.014, z + ((k % 2) - 0.5) * 0.05));
      } else display(c, x, y, z, 0.36, Math.min(0.3, D * 0.6), s2, 0.3);
    }
  }

  function table(c, L, D, seed) {
    const topY = 0.76;
    c.add(at(tb(L, 0.04, D, OAK(), { r: 0.012, seg: 2, tile: oakT }), 0, topY - 0.02, 0));
    const ix = Math.max(0.03, L / 2 - 0.07), iz = Math.max(0.03, D / 2 - 0.07);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.add(at(tb(0.03, topY - 0.04, 0.03, STEEL(), { r: 0.004, seg: 1 }), sx * ix, (topY - 0.04) / 2, sz * iz));
    for (const sz of [-1, 1]) c.add(at(tb(ix * 2, 0.03, 0.02, STEEL(), { r: 0, seg: 1 }), 0, topY - 0.055, sz * iz));
    for (const sx of [-1, 1]) c.add(at(tb(0.02, 0.03, iz * 2, STEEL(), { r: 0, seg: 1 }), sx * ix, topY - 0.055, 0));
    const cols = Math.max(1, Math.floor(L / 0.42)), rows = Math.max(1, Math.floor(D / 0.42));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = -L / 2 + (i + 0.5) * (L / cols), z = -D / 2 + (j + 0.5) * (D / rows), s2 = seed + i * 13 + j * 31, pick = rnd(s2, 77);
      const cw = Math.min(0.29, (L / cols) * 0.76), cd = Math.min(0.23, (D / rows) * 0.72);
      if (pick < 0.7) foldedStack(c, x, topY, z, cw, cd, s2);
      else if (pick < 0.82) { c.add(at(tray(cw, cd), x, topY + 0.007, z)); for (let k = 0; k < 2; k++) c.add(at(bottle(0.13 + rnd(s2, k) * 0.07, 0.028, k + Math.floor(rnd(s2, 5) * 5)), x + (k - 0.5) * 0.09, topY + 0.014, z)); }
      else if (pick < 0.92) display(c, x, topY, z, cw, cd, s2, 0.24);
      else { c.add(at(sign(), x - 0.1, topY, z + 0.03)); c.add(at(plant(s2, 0.4), x + 0.09, topY, z - 0.03)); }
    }
    if (D >= 0.75 && L >= 1) {                           // 아랫단: 바구니와 상자
      const lw = ix * 2 - 0.02, ld = iz * 2 - 0.02;
      c.add(at(tb(lw, 0.025, ld, OAK(), { r: 0.008, seg: 1, tile: oakT }), 0, 0.2, 0));
      const n = Math.max(1, Math.floor(lw / 0.5));
      for (let i = 0; i < n; i++) {
        const x = -lw / 2 + (i + 0.5) * (lw / n), s2 = seed + i * 19 + 3;
        if (rnd(s2, 1) > 0.5) c.add(at(basket(Math.min(0.17, ld * 0.36), 0.22), x, 0.2125, 0));
        else for (let k = 0; k < 2; k++) c.add(at(pbox(0.3, 0.11, Math.min(0.2, ld * 0.7), Math.floor(rnd(s2, 2) * 8) + k), x, 0.2125 + 0.055 + k * 0.11, (rnd(s2, k + 4) - 0.5) * 0.04));
      }
    }
  }

  function rack(c, L, D, seed) {
    const chrome = CHROME(), barY = 1.58, px = Math.max(0.05, L / 2 - 0.04), F = Math.min(0.56, Math.max(0.3, D));
    for (const sgn of [-1, 1]) {
      c.add(at(cy(0.014, 0.014, barY - 0.05, chrome, 12), sgn * px, 0.05 + (barY - 0.05) / 2, 0));
      const foot = cy(0.014, 0.014, F, chrome, 10); foot.rotation.x = Math.PI / 2;
      c.add(at(foot, sgn * px, 0.062, 0));
      for (const z of [-F / 2 + 0.03, F / 2 - 0.03]) { const wh = cy(0.027, 0.027, 0.02, sm("#1E2023", { rough: 0.6 }), 12); wh.rotation.z = Math.PI / 2; c.add(at(wh, sgn * px, 0.027, z)); }
    }
    for (const yy of [barY, 0.062]) { const bar = cy(0.013, 0.013, px * 2, chrome, 12); bar.rotation.z = Math.PI / 2; c.add(at(bar, 0, yy, 0)); }
    const n = Math.max(2, Math.floor((px * 2 - 0.12) / 0.095)), run = 2 + Math.floor(rnd(seed, 3) * 2), c0 = Math.floor(rnd(seed, 4) * FABRIC.length);
    const hangerM = sm("#D8C4A6", { rough: 0.6 });
    for (let i = 0; i < n; i++) {
      const x = -px + 0.08 + (i * (px * 2 - 0.16)) / Math.max(1, n - 1), grp = Math.floor(i / run), s2 = seed + grp * 17;
      const kind = rnd(s2, 1) < 0.72 ? "top" : rnd(s2, 2) < 0.5 ? "skirt" : "trousers";
      const knit = kind === "top" && rnd(s2, 5) > 0.6;
      const len = Math.round((kind === "top" ? 0.6 + rnd(s2, 6) * 0.5 : kind === "skirt" ? 0.5 + rnd(s2, 6) * 0.2 : 0.95) * 20) / 20;
      const thick = knit ? 0.05 : kind === "top" && len > 0.95 ? 0.055 : 0.03;
      const o = tint(mesh(garment(kind, len, thick, TEX[knit ? "knit" : "linen"].tile).clone(), FAB(knit ? "knit" : "linen")), fcol(c0 + grp * 5));
      o.rotation.order = "YXZ";
      o.rotation.y = Math.PI / 2 + (rnd(seed, i + 40) - 0.5) * 0.2;
      o.rotation.z = (rnd(seed, i + 80) - 0.5) * 0.05;
      o.scale.x = 0.9 + rnd(s2, 7) * 0.14;
      c.add(at(o, x, barY - 0.09 - rnd(seed, i + 90) * 0.012, 0));
      if (!LOW) {
        c.add(at(cy(0.0035, 0.0035, 0.08, chrome, 5, false), x, barY - 0.04, 0));
        const hb = tb(0.014, 0.02, kind === "top" ? 0.1 : 0.3, hangerM, { r: 0.004, seg: 1 }); hb.rotation.y = o.rotation.y - Math.PI / 2;
        c.add(at(hb, x, barY - 0.083, 0));
      }
    }
    if (L > 1.5 && rnd(seed, 9) > 0.35) for (let k = 0; k < 2; k++) c.add(at(pbox(0.32, 0.12, 0.2, k + Math.floor(rnd(seed, 10) * 8)), (rnd(seed, k + 11) - 0.5) * (L - 0.8), 0.14, 0));
  }

  function shelf(c, L, D, seed) {
    const height = 1.92, steel = STEEL(), px = Math.max(0.02, L / 2 - 0.015), pz = Math.max(0.02, D / 2 - 0.015);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.add(at(tb(0.024, height, 0.024, steel, { r: 0, seg: 1 }), sx * px, height / 2, sz * pz));
    const mids = Math.max(0, Math.round(L / 1.25) - 1);               // 긴 선반은 가운데 기둥을 더 세운다
    for (let i = 1; i <= mids; i++) for (const sz of [-1, 1]) c.add(at(tb(0.02, height, 0.02, steel, { r: 0, seg: 1 }), -px + (i * px * 2) / (mids + 1), height / 2, sz * pz));
    for (const sx of [-1, 1]) for (const yy of [0.1, height - 0.012]) c.add(at(tb(0.02, 0.02, pz * 2, steel, { r: 0, seg: 1 }), sx * px, yy, 0));
    const levels = [0.14, 0.62, 1.1, 1.58];
    levels.forEach((y, k) => {
      c.add(at(tb(L - 0.01, 0.03, D - 0.01, OAK(), { r: 0.006, seg: 1, tile: oakT }), 0, y, 0));
      const top = k === levels.length - 1, n = Math.max(1, Math.floor(L / 0.34)), gap = top ? 0.5 : 0.16;
      for (let i = 0; i < n; i++) {
        const s2 = seed + i * 3 + k * 17;
        if (rnd(s2, 1) < gap || (LOW && i % 2)) continue;
        const x = -L / 2 + (i + 0.5) * (L / n);
        if (top) { c.add(at(rnd(s2, 2) > 0.5 ? plant(s2, 0.5) : basket(Math.min(0.12, D * 0.34), 0.18), x, y + 0.015, 0)); continue; }
        // 깊은 선반은 앞뒤로 여러 줄을 놓는다
        const rowsZ = LOW ? 1 : Math.max(1, Math.min(3, Math.floor(D / 0.42)));
        for (let j = 0; j < rowsZ; j++) display(c, x, y + 0.015, -D / 2 + ((j + 0.5) * D) / rowsZ, (L / n) * 0.92, (D / rowsZ) * 0.8, s2 + j * 29, 0.4);
      }
    });
  }

  function experience(g, w, h, seed, lights) {
    g.add(at(tb(w, 0.018, h, tm("rug", "#FFFFFF", { rough: 1, bump: 2.5, env: 0.1 }), { r: 0.008, seg: 1, tile: TEX.rug.tile, cast: false }), 0, 0.009, 0));
    const tw = Math.min(w * 0.6, 2.2), td = Math.min(h * 0.45, 1.1), topY = 0.78;
    g.add(at(tb(tw, 0.05, td, OAK(), { r: 0.02, seg: 3, tile: oakT }), 0, topY - 0.025, 0));
    for (const sx of [-1, 1]) {                           // 양쪽 ㄷ자 철제 다리
      const x = sx * (tw / 2 - 0.12);
      for (const sz of [-1, 1]) g.add(at(tb(0.035, topY - 0.05, 0.035, STEEL(), { r: 0.004, seg: 1 }), x, (topY - 0.05) / 2, sz * (td / 2 - 0.08)));
      g.add(at(tb(0.035, 0.035, td - 0.16, STEEL(), { r: 0.004, seg: 1 }), x, 0.0175, 0));
    }
    const per = Math.max(2, Math.round(tw / 0.6)), seatM = tm("linen", "#C9B49A", { rough: 0.9, bump: 1.2, env: 0.2 });
    for (let i = 0; i < per * 2; i++) {
      const side = i % 2 ? 1 : -1, k = Math.floor(i / 2), x = -tw / 2 + ((k + 0.5) * tw) / per, z = side * (td / 2 + 0.36);
      const pts = [[0, 0], [0.15, 0], [0.17, 0.015], [0.172, 0.045], [0.15, 0.065], [0, 0.07]].map(([a, b]) => new THREE.Vector2(a, b));
      g.add(at(mesh(new THREE.LatheGeometry(pts, LOW ? 10 : 20), seatM), x, 0.44, z));
      for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2 + Math.PI / 4; g.add(at(cy(0.011, 0.011, 0.44, STEEL(), 6), x + Math.cos(a) * 0.12, 0.22, z + Math.sin(a) * 0.12)); }
      const ring = mesh(new THREE.TorusGeometry(0.125, 0.007, 5, LOW ? 10 : 20), STEEL()); ring.rotation.x = Math.PI / 2;
      g.add(at(ring, x, 0.16, z));
    }
    const slots = Math.max(2, Math.round(tw / 0.5));     // 탁자 위: 거울·테스터 쟁반·화분
    for (let i = 0; i < slots; i++) {
      const x = -tw / 2 + ((i + 0.5) * tw) / slots, s2 = seed + i * 7;
      if (i % 3 === 0) { const m = mirror(0.085); m.rotation.y = (rnd(s2, 1) - 0.5) * 1.2; g.add(at(m, x, topY, -td * 0.12)); g.add(at(tray(0.24, 0.14), x, topY + 0.007, td * 0.2)); for (let k = 0; k < 2; k++) g.add(at(jar(0.03, 0.045, k + i), x + (k - 0.5) * 0.09, topY + 0.014, td * 0.2)); }
      else if (i % 3 === 1) { g.add(at(tray(0.32, 0.2), x, topY + 0.007, 0)); for (let k = 0; k < 4; k++) g.add(at(bottle(0.11 + rnd(s2, k) * 0.07, 0.025, k + Math.floor(rnd(s2, 6) * 5)), x + (k - 1.5) * 0.07, topY + 0.014, ((k % 2) - 0.5) * 0.07)); }
      else g.add(at(plant(s2, 0.45), x, topY, 0));
    }
    // 펜던트 조명: 황동 갓 + 불빛
    const shade = mesh(new THREE.CylinderGeometry(0.07, 0.25, 0.2, 28, 1, true), sm("#B8935A", { rough: 0.35, metal: 0.9, env: 0.9, side: THREE.DoubleSide }));
    g.add(at(shade, 0, 2.1, 0));
    const bulb = mesh(new THREE.SphereGeometry(0.06, 16, 10), sm("#FFE9C4", { emissive: PALETTE.amber, ei: 1.6 }), false);
    bulb.userData.noMerge = true;
    g.add(at(bulb, 0, 2.05, 0));
    g.add(at(cy(0.005, 0.005, 0.5, sm(PALETTE.ink), 6, false), 0, 2.45, 0));
    if (lights.count < 4) { const pl = new THREE.PointLight(0xffc27a, 5, 5.5, 1.6); pl.position.y = 1.95; g.add(pl); lights.count++; }
  }

  function photo(g, w, h, seed) {
    const zb = -h / 2 + 0.05, wallM = tm("stone", "#E2C4BA", { rough: 0.95, bump: 1.5, env: 0.15 });
    g.add(at(tb(w, 2.3, 0.1, wallM, { r: 0.02, seg: 1, tile: 1.8 }), 0, 1.15, zb));
    // 아치 벽감
    const aw = Math.min(w * 0.3, 0.62), ah = 1.25, s = new THREE.Shape();
    s.moveTo(-aw, 0); s.lineTo(-aw, ah); s.absarc(0, ah, aw, Math.PI, 0, true); s.lineTo(aw, 0); s.closePath();
    const arch = mesh(boxUV(new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: false, curveSegments: 20 }), 1.8, false, true), tm("stone", "#F4E8DE", { rough: 0.95, bump: 1.5, env: 0.15 }), false);
    g.add(at(arch, 0, 0.02, zb + 0.05));
    const ring = mesh(new THREE.TorusGeometry(Math.min(0.5, aw * 0.8), 0.03, 12, 56), sm("#FFE6BD", { emissive: PALETTE.amber, ei: 1.6 }), false);
    ring.userData.noMerge = true;
    g.add(at(ring, 0, 1.3, zb + 0.12));
    const r = Math.min(w, h) * 0.42, rug = mesh(new THREE.CircleGeometry(r, 48), tm("rug", "#F3E7D8", { rough: 1, bump: 2.5, env: 0.1 }), false);
    rug.rotation.x = -Math.PI / 2;
    g.add(at(rug, 0, 0.012, h * 0.08));
    // 삼각대 위 소프트박스 — 벽을 향한다
    const lx = w * 0.32, lz = h * 0.26, pole = 1.55;
    for (let q = 0; q < 3; q++) { const a = q * 2.094 + 0.5; g.add(rod([lx, 0.55, lz], [lx + Math.cos(a) * 0.3, 0.01, lz + Math.sin(a) * 0.3], 0.008, STEEL())); }
    g.add(at(cy(0.01, 0.01, pole - 0.5, STEEL(), 8), lx, 0.5 + (pole - 0.5) / 2, lz));
    const head = new THREE.Group();
    head.add(tb(0.34, 0.34, 0.14, sm("#1C1E21", { rough: 0.7 }), { r: 0.02 }));
    const glow = mesh(new THREE.PlaneGeometry(0.3, 0.3), sm("#FFF6E6", { emissive: "#FFF1D6", ei: 1.3 }), false); glow.userData.noMerge = true;
    head.add(at(glow, 0, 0, 0.072));
    head.position.set(lx, pole, lz); head.lookAt(0, 1.2, zb);
    g.add(head);
    // 팜파스 화병
    const vx = -w * 0.34, vz = zb + 0.3;
    const vase = mesh(new THREE.LatheGeometry([[0, 0], [0.09, 0], [0.13, 0.12], [0.11, 0.3], [0.05, 0.4], [0.06, 0.44]].map(([a, b]) => new THREE.Vector2(a, b)), LOW ? 10 : 20), tm("stone", "#EFE6D8", { rough: 0.55 }));
    boxUV(vase.geometry, 0.6);
    g.add(at(vase, vx, 0, vz));
    for (let i = 0; i < (LOW ? 3 : 8); i++) {
      const a = i * 1.1 + rnd(seed, i), tilt = 0.1 + rnd(seed, i + 9) * 0.3, L = 0.5 + rnd(seed, i + 20) * 0.35;
      const dx = Math.sin(a) * Math.sin(tilt), dy = Math.cos(tilt), dz = Math.cos(a) * Math.sin(tilt), top = [vx, 0.42, vz];
      g.add(rod(top, [vx + dx * 0.3, 0.42 + dy * 0.3, vz + dz * 0.3], 0.004, sm("#B9A888", { rough: 1 }), 4));
      const pl = mesh(new THREE.SphereGeometry(1, 8, 8), sm("#E9DCC4", { rough: 1 }));
      pl.scale.set(0.045, L / 2, 0.045);
      pl.quaternion.setFromUnitVectors(UP, new THREE.Vector3(dx, dy, dz));
      const k = 0.28 + L / 2;
      g.add(at(pl, vx + dx * k, 0.42 + dy * k, vz + dz * k));
    }
  }

  function fixture(g, w, h) {
    const small = w * h < 1.2, height = small ? WALL_HIGH : 2.35;
    if (small) {                                         // 콘크리트 기둥
      g.add(at(tb(w, height, h, tm("concrete", "#E4E0D8", { rough: 0.9, bump: 1.5, env: 0.2 }), { r: 0.018, seg: 1, tile: TEX.concrete.tile }), 0, height / 2, 0));
      g.add(at(tb(w + 0.03, 0.08, h + 0.03, sm("#BDB7AC", { rough: 0.9 }), { r: 0.006, seg: 1 }), 0, 0.04, 0));
      return;
    }
    g.add(at(tb(w, height, h, tm("stone", "#E9E3D9", { rough: 0.95, bump: 1.2, env: 0.15 }), { r: 0.012, seg: 1, tile: 2.2 }), 0, height / 2, 0));
    g.add(at(tb(w + 0.012, 0.09, h + 0.012, sm("#CFC8BB", { rough: 0.9 }), { r: 0, seg: 1 }), 0, 0.045, 0));
    const dw = Math.min(0.9, w * 0.5), z = h / 2;
    g.add(at(tb(dw + 0.1, 2.08, 0.03, STEEL(), { r: 0.004, seg: 1 }), 0, 1.04, z + 0.004));            // 문틀
    g.add(at(tb(dw, 2.02, 0.03, tm("oak", "#D9C4A8", { rough: 0.6, bump: 1 }), { r: 0.004, seg: 1, tile: oakT, swap: true }), 0, 1.02, z + 0.016));
    g.add(at(tb(dw, 0.18, 0.006, sm("#8E9094", { rough: 0.35, metal: 0.9, env: 0.9 }), { r: 0, seg: 1 }), 0, 0.1, z + 0.033));   // 발판 철판
    const lever = tb(0.13, 0.018, 0.018, CHROME(), { r: 0.006, seg: 1 });
    g.add(at(lever, dw / 2 - 0.12, 1.0, z + 0.06));
    g.add(at(cy(0.024, 0.024, 0.02, CHROME(), 14), dw / 2 - 0.07, 1.0, z + 0.04).rotateX(Math.PI / 2));
  }

  // 요소 하나의 가구를 g 안에 채운다 (입구·출구는 miniature.js가 그린다)
  function fill(g, e, { lights }) {
    const { w, h } = e, seed = e.x * 3.1 + e.y * 7.7;
    const longBuilt = { counter, table, rack, shelf }[e.kind];
    if (longBuilt) {
      const c = new THREE.Group();
      if (h > w) c.rotation.y = Math.PI / 2;
      g.add(c);
      longBuilt(c, Math.max(w, h), Math.min(w, h), seed);
    } else if (e.kind === "experience") experience(g, w, h, seed, lights);
    else if (e.kind === "photo") photo(g, w, h, seed);
    else if (e.kind === "fixture") fixture(g, w, h);
  }
  // 바닥에 놓는 큰 화분 (빈 구석용)
  const floorPlant = (seed) => plant(seed, 1);
  return { fill, floorPlant };
}
