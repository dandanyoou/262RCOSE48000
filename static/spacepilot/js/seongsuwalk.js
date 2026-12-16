// 실제 성수 거리 걷기 — 연무장길 전 구간과 성수이로, 샛길을 실제 위치·길이 그대로 1인칭으로 걷는다.
// 길의 모양·이름·교차로와 높은 건물의 자리는 OpenStreetMap 실측 데이터(seongsudata.js)이고,
// 건물 정면은 성수 골목 분위기로 만든 AI 이미지 띠(media/seongsu/stNN.webp)를 건물 단위로 잘라 세운 것이다.
// 팝업 상점 정면은 기존 사진(streetdata.js)에 깊이로 요철을 준 것을 그대로 쓴다.
import { THREE } from "./miniature.js";
import { h, icon, reducedMotion } from "./ui.js";
import { relief, SEG, canvasTexture, skyTex, asphaltTex } from "./streetwalk.js";
import { createStreetHunt } from "./streethunt.js";

const EYE = 1.62, WALK = 2.6, RUN = 5.2, TURN = 1.9;
const MARGIN = 1.2;      // 벽에서 이만큼은 떨어져 걷는다
const DOOR_REACH = 3.9;  // 문에서 이 거리 안이면 들어갈 수 있다
const SEE = 165;         // 이 거리 밖의 건물은 그리지 않는다 (안개 끝이 150m)
const LOAD = 150, DROP = 240; // 건물 사진을 불러오는 거리 / 내려놓는 거리
const PAD = 30;          // 걸을 수 있는 길 끝 너머로 이어지는 거리
const KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight"]);
const SUN = new THREE.Vector2(-6, -4).normalize(); // 해가 있는 쪽(서북서, 해 질 녘)

// 고층 건물 몸통에 입히는 창 무늬 (4칸 × 4층)
const towerTex = () => canvasTexture(512, 512, (g, w) => {
  g.fillStyle = "#cdc6ba"; g.fillRect(0, 0, w, w);
  const c = w / 4; let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const lit = rnd() < 0.16, k = g.createLinearGradient(0, y * c + 26, 0, y * c + 100);
    if (lit) { k.addColorStop(0, "#f3d9a4"); k.addColorStop(1, "#e2b877"); } else { k.addColorStop(0, "#6f8496"); k.addColorStop(1, "#3f4d5b"); }
    g.fillStyle = k; g.fillRect(x * c + 14, y * c + 26, c - 28, 74);
    g.fillStyle = "rgba(40, 44, 50, 0.9)"; g.fillRect(x * c + c / 2 - 1.5, y * c + 26, 3, 74);
    g.fillStyle = "rgba(255, 255, 255, 0.16)"; g.fillRect(x * c + 14, y * c + 26, c - 28, 3);
    g.fillStyle = "rgba(0, 0, 0, 0.12)"; g.fillRect(x * c, y * c + 112, c, 5);
  }
}, { repeat: [1, 1] });
// 길 가장자리 그늘: 벽과 바닥이 만나는 곳이 어둡다
const edgeTex = () => canvasTexture(8, 256, (g, w, hgt) => {
  const k = g.createLinearGradient(0, 0, 0, hgt);
  k.addColorStop(0, "rgba(22, 18, 16, 0.5)"); k.addColorStop(0.1, "rgba(22, 18, 16, 0.22)"); k.addColorStop(0.24, "rgba(22, 18, 16, 0)");
  k.addColorStop(0.76, "rgba(22, 18, 16, 0)"); k.addColorStop(0.9, "rgba(22, 18, 16, 0.22)"); k.addColorStop(1, "rgba(22, 18, 16, 0.5)");
  g.fillStyle = k; g.fillRect(0, 0, w, hgt);
});
// 도로명판: 파란 바탕에 흰 글씨 (실제 길 이름)
const plateTex = (name, en) => canvasTexture(512, 144, (g, w, hgt) => {
  g.fillStyle = "#1d4f9e"; g.fillRect(0, 0, w, hgt);
  g.strokeStyle = "#fff"; g.lineWidth = 5; g.strokeRect(7, 7, w - 14, hgt - 14);
  g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `700 ${name.length > 7 ? 50 : 60}px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif`; g.fillText(name, w / 2, en ? 56 : hgt / 2 + 2);
  if (en) { g.font = "500 28px Pretendard, system-ui, sans-serif"; g.fillText(en, w / 2, 110); }
});

// data: seongsudata.js의 SEONGSU, facades: [{ id, name, sub, color, src, depth, ratio, height, door }] (팝업 상점 정면), ground: 바닥 사진, media: 건물 띠 폴더
export function createSeongsuWalk(host, { data, facades = [], ground = null, media = "media/seongsu/", vistaDir = "media/seongsu/", onEnter, onNear, onAscend, onRise, hunt: huntOpt } = {}) {
  const lite = matchMedia("(pointer: coarse)").matches || (navigator.deviceMemory || 8) <= 4 || Math.min(screen.width, screen.height) < 700;
  const canvasWrap = h("div", { class: "sw-stage" });
  const labelLayer = h("div", { class: "sw-labels", "aria-hidden": "true" });
  const capName = h("b", {}, "성수동"), capSub = h("span", {}, "실제 길 위치 그대로 · 건물은 AI로 만든 이미지");
  const cap = h("div", { class: "wk-cap" }, capName, capSub);
  const keyHint = h("div", { class: "sg-keys", "aria-hidden": "true" },
    h("kbd", {}, "↑"), h("kbd", {}, "↓"), h("span", {}, "걷기"), h("kbd", {}, "←"), h("kbd", {}, "→"), h("span", {}, "돌기"),
    h("span", {}, "마우스로 끌어 둘러보기"), h("kbd", {}, "E"), h("span", {}, "들어가기"));
  const promptName = h("b", {});
  const promptBtn = h("button", { type: "button", class: "btn btn-primary btn-sm" }, "들어가기", h("kbd", {}, "E"));
  const prompt = h("div", { class: "sg-prompt", hidden: true }, h("span", { class: "sg-prompt-icon" }, icon("door-in", 18)), h("div", { class: "sg-prompt-text" }, promptName, h("span", {}, "문 앞이에요 · 들어가서 미션을 해 보세요")), promptBtn);
  const loading = h("div", { class: "wk-loading" }, "성수 거리를 불러오는 중…");
  const fade = h("div", { class: "sw-fade" });
  const mapCanvas = h("canvas", { class: "sw-map-canvas" });
  const map = h("div", { class: "sw-map", "aria-hidden": "true" }, mapCanvas);
  // 지금 서 있는 곳의 실제 거리 사진을 카카오맵 로드뷰로 연다 (좌표가 실제와 같아서 같은 자리가 열린다)
  const realLink = h("a", { class: "sw-real", target: "_blank", rel: "noopener noreferrer", href: "#" }, icon("pin", 14), h("span", {}, "이 자리 실제 사진 보기"));
  const attr = h("a", { class: "sw-attr", target: "_blank", rel: "noopener noreferrer", href: "https://www.openstreetmap.org/copyright" }, "길·건물 위치 © OpenStreetMap");
  // 하늘로 올라가기: 아래로 스크롤(또는 두 손가락 오므리기)하면 채워지고, 다 차면 구름 위로 올라간다
  const riseBtn = h("button", { type: "button", class: "sw-rise", hidden: !onAscend }, icon("chevron-right", 15), h("span", {}, "하늘에서 보기"), h("i", { class: "sw-rise-bar", "aria-hidden": "true" }));
  const padBtn = (code, name, label) => h("button", { type: "button", class: `sw-pad-btn is-${name}`, "aria-label": label, "data-code": code }, icon(name === "left" ? "chevron-left" : "chevron-right", 20));
  const pad = h("div", { class: "sw-pad" }, padBtn("ArrowUp", "up", "앞으로"), padBtn("ArrowLeft", "left", "왼쪽으로 돌기"), padBtn("ArrowRight", "right", "오른쪽으로 돌기"), padBtn("ArrowDown", "down", "뒤로"));
  const root = h("div", { class: "swalk is-seongsu", tabindex: "0", role: "application", "aria-label": "성수 거리 걷기. 방향키로 걷고 돌고, 마우스로 끌어 둘러봐요. 문 앞에서 E 키로 들어가요." },
    canvasWrap, labelLayer, cap, h("div", { class: "sw-side" }, map, realLink), riseBtn, attr, prompt, keyHint, pad, fade, loading);
  host.append(root);

  // ── 장면 ──
  const renderer = new THREE.WebGLRenderer({ antialias: !lite, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2));
  renderer.domElement.className = "stage-canvas";
  canvasWrap.append(renderer.domElement);
  const scene = new THREE.Scene();
  const HAZE = new THREE.Color("#e8c9a6");
  scene.fog = new THREE.Fog(HAZE, 34, 150);
  const camera = new THREE.PerspectiveCamera(66, 1.6, 0.08, 420);
  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  // 시간대: 모든 재질이 같은 색조(uTodTint)를 곱해 쓴다. 건물 사진(tod 2)은 밤에 불 켜진 창·가게 안만 밝게 남긴다. tod 0은 그대로(하늘·불 켜진 간판).
  const tod = { tint: { value: new THREE.Color(1, 1, 1) }, glow: { value: 0 } };
  const graded = (m, mode) => {
    if (!mode) return m;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTodTint = tod.tint; sh.uniforms.uTodGlow = tod.glow;
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec3 uTodTint; uniform float uTodGlow;")
        .replace("#include <map_fragment>", `#include <map_fragment>
        { vec3 c0 = diffuseColor.rgb; float lum0 = dot(c0, vec3(0.2126, 0.7152, 0.0722));
          float on0 = ${mode === 2 ? "smoothstep(0.24, 0.55, lum0) * smoothstep(0.17, 0.38, c0.r - c0.b) * uTodGlow" : "0.0"};
          diffuseColor.rgb = mix(c0 * uTodTint, c0 * vec3(1.16, 1.02, 0.8), on0); }`);
    };
    m.customProgramCacheKey = () => `tod${mode}`;
    return m;
  };
  const basic = ({ tod: mode = 1, ...opts } = {}) => keep(graded(new THREE.MeshBasicMaterial(opts), mode));
  const lit = ({ tod: mode = 1, ...opts } = {}) => keep(graded(new THREE.MeshLambertMaterial(opts), mode));
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), lite ? 4 : 16);
  scene.add(new THREE.HemisphereLight(0xcfdcf0, 0x8a7a6a, 1.5));
  const sun = new THREE.DirectionalLight(0xffd9a8, 2.1); sun.position.set(SUN.x * 7, 9, SUN.y * 7); scene.add(sun);
  const texLoader = new THREE.TextureLoader();
  const flatGeo = keep(new THREE.PlaneGeometry(1, 1));
  const boxGeo = keep(new THREE.BoxGeometry(1, 1, 1));

  // ── 길 (실제 도로 중심선) ──
  const streets = data.streets.map((s) => {
    const pts = s.pts.map(([x, z]) => ({ x, z })), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    return { ...s, pts, cum, len: cum[cum.length - 1], r: s.half - MARGIN };
  });
  const streetById = Object.fromEntries(streets.map((s) => [s.id, s]));
  // 길 위의 점과 방향 (길이 t, 양 끝 너머는 곧게 늘린다)
  const along = (s, t) => {
    let i = 1; while (i < s.pts.length - 1 && s.cum[i] < t) i++;
    const a = s.pts[i - 1], b = s.pts[i], d = s.cum[i] - s.cum[i - 1] || 1, u = (t - s.cum[i - 1]) / d;
    return { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, dx: (b.x - a.x) / d, dz: (b.z - a.z) / d };
  };
  // 가장 가까운 길과 그 위의 점
  const near = { s: null, t: 0, x: 0, z: 0, d: 0 };
  function nearest(x, z, out = near) {
    let best = Infinity;
    for (const s of streets) for (let i = 1; i < s.pts.length; i++) {
      const a = s.pts[i - 1], b = s.pts[i], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
      let u = ((x - a.x) * ex + (z - a.z) * ez) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const px = a.x + ex * u, pz = a.z + ez * u, d = Math.hypot(x - px, z - pz), score = d - s.r;
      if (score < best) { best = score; out.s = s; out.t = s.cum[i - 1] + (s.cum[i] - s.cum[i - 1]) * u; out.x = px; out.z = pz; out.d = d; }
    }
    return out;
  }
  // 한 길 위에서 가장 가까운 지점까지의 길이
  const onStreet = (s, x, z) => {
    let best = Infinity, t = 0;
    for (let i = 1; i < s.pts.length; i++) {
      const a = s.pts[i - 1], b = s.pts[i], ex = b.x - a.x, ez = b.z - a.z, L2 = ex * ex + ez * ez || 1;
      let u = ((x - a.x) * ex + (z - a.z) * ez) / L2; u = u < 0 ? 0 : u > 1 ? 1 : u;
      const d = Math.hypot(x - a.x - ex * u, z - a.z - ez * u);
      if (d < best) { best = d; t = s.cum[i - 1] + (s.cum[i] - s.cum[i - 1]) * u; }
    }
    return t;
  };
  // 걸을 수 있는 곳(길 폭 안)으로 밀어 넣는다
  const fitOut = { x: 0, z: 0 };
  function fit(x, z) {
    const n = nearest(x, z);
    if (n.d <= n.s.r) { fitOut.x = x; fitOut.z = z; } else { const k = n.s.r / n.d; fitOut.x = n.x + (x - n.x) * k; fitOut.z = n.z + (z - n.z) * k; }
    return fitOut;
  }

  // 바닥: 길마다 중심선을 따라 띠를 깐다. 큰 길이 위에 오게 높이를 조금씩 달리한다.
  const groundMat = basic({ color: 0xffffff, side: THREE.DoubleSide });
  if (ground) texLoader.load(ground, (t) => { keep(t); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.wrapS = THREE.MirroredRepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; groundMat.map = t; groundMat.needsUpdate = true; });
  else { const t = keep(asphaltTex()); groundMat.map = t; }
  const edgeMat = basic({ map: keep(edgeTex()), transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const base = new THREE.Mesh(flatGeo, basic({ color: 0x6a645d })); base.rotation.x = -Math.PI / 2; base.scale.set(4000, 4000, 1); base.position.y = -0.04; scene.add(base);
  // 겹치는 길은 먼저 나온(큰) 길이 위에 오게 높이를 한 단씩만 달리한다 (길이 많아도 단 수는 몇 개뿐)
  const level = streets.map(() => 0);
  for (const [i, , j] of [...(data.links || [])].sort((a, b) => a[2] - b[2])) level[j] = Math.max(level[j], level[i] + 1);
  streets.forEach((s, si) => {
    const GW = s.half * 2 + 1.5, TILE = GW * 16 / 9, y = 0.012 - Math.min(level[si], 12) * 0.002;
    const P = [], U = [], U2 = [], I = [], row = [];
    const t0 = s.open?.[0] ? -PAD - 4 : -4, t1 = s.open?.[1] ? s.len + PAD + 4 : s.len + 4; // 다른 길에 닿아 끝나는 쪽은 길게 늘리지 않는다
    const stops = [t0, ...s.cum, t1].filter((c, i, a) => c >= t0 && (i === 0 || c - a[i - 1] > 0.01));
    for (const t of stops) row.push({ t, raw: along(s, t) });
    row.forEach((p, i) => {
      // 꺾이는 곳은 앞뒤 방향의 가운데로 폭을 낸다
      const a = row[Math.max(0, i - 1)], b = row[Math.min(row.length - 1, i + 1)];
      let nx = -(b.raw.z - a.raw.z), nz = b.raw.x - a.raw.x; const n = Math.hypot(nx, nz) || 1; nx /= n; nz /= n;
      P.push(p.raw.x - nx * GW / 2, y, p.raw.z - nz * GW / 2, p.raw.x + nx * GW / 2, y, p.raw.z + nz * GW / 2);
      U.push(p.t / TILE, 0, p.t / TILE, 1); U2.push(0, 0, 0, 1);
      if (i) { const k = i * 2; I.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    });
    const g = keep(new THREE.BufferGeometry());
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2)); g.setIndex(I);
    scene.add(new THREE.Mesh(g, groundMat));
    const g2 = keep(new THREE.BufferGeometry());
    g2.setAttribute("position", new THREE.Float32BufferAttribute(P.map((v, i) => (i % 3 === 1 ? v + 0.012 : v)), 3)); g2.setAttribute("uv", new THREE.Float32BufferAttribute(U2, 2)); g2.setIndex(I);
    const sh = new THREE.Mesh(g2, edgeMat); sh.renderOrder = 2; scene.add(sh);
  });

  // ── 건물 ──
  const strips = Object.fromEntries(data.strips.map((s) => [s.id, { ...s, mat: basic({ color: 0xffffff, alphaTest: 0.5, vertexColors: true, tod: 2 }), tex: null, state: 0 }]));
  const facadeById = Object.fromEntries(facades.map((f) => [f.id, f]));
  const BODY = data.body || 9;
  const shadeOf = (ry) => { const k = Math.max(0, Math.sin(ry) * SUN.x + Math.cos(ry) * SUN.y); return [0.74 + 0.26 * k, 0.73 + 0.27 * k, 0.79 + 0.21 * k]; };
  const lots = [], popLots = [], picks = [];
  const bodies = []; // { m: Matrix4, color }
  const towerMap = keep(towerTex()); towerMap.anisotropy = maxAniso;
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  const local = (lot, lx, y, lz) => v3.set(lot.x + Math.cos(lot.ry) * lx + Math.sin(lot.ry) * lz, y, lot.z - Math.sin(lot.ry) * lx + Math.cos(lot.ry) * lz); // 건물 안쪽 좌표 → 장면 좌표
  const addBody = (lot, cx, w, hgt, depth, back, color) => {
    q.setFromAxisAngle(up, lot.ry); local(lot, cx, hgt / 2, -depth / 2 - back); sc.set(w, hgt, depth);
    bodies.push({ m: new THREE.Matrix4().compose(v3.clone(), q.clone(), sc.clone()), color });
  };
  for (const d of data.lots) {
    const lot = { ...d, mesh: null, on: false };
    const tint = shadeOf(lot.ry);
    if (lot.pop) {
      const f = facadeById[lot.k]; if (!f) continue;
      Object.assign(lot, f, { id: lot.k, door: d.door, w: d.w, h: d.h });
      const geo = f.depth && !lite ? keep(new THREE.PlaneGeometry(lot.w, lot.h, SEG, SEG)) : null;
      lot.mat = basic({ color: new THREE.Color(...tint), tod: 2 });
      const mesh = new THREE.Mesh(geo || flatGeo, lot.mat);
      if (!geo) mesh.scale.set(lot.w, lot.h, 1);
      mesh.position.set(lot.x, lot.h / 2, lot.z); mesh.rotation.y = lot.ry; mesh.visible = false; scene.add(mesh);
      lot.mesh = mesh; lot.geo = geo;
      addBody(lot, 0, lot.w - 0.02, lot.h - 0.02, lot.d || BODY, 0.5, new THREE.Color(0x77695f));
      addBody(lot, 0, lot.w + 0.06, 0.22, 0.6, -0.16, new THREE.Color(0x5d534c)); bodies[bodies.length - 1].m.elements[13] = lot.h + 0.05; // 지붕 테두리
      const pick = new THREE.Mesh(flatGeo, basic({ visible: false })); pick.scale.set(lot.w, lot.h, 1); pick.position.copy(mesh.position); pick.rotation.y = lot.ry; pick.userData.lot = lot; scene.add(pick); picks.push(pick);
      popLots.push(lot);
    } else {
      const st = strips[lot.k]; if (!st) continue;
      // 띠에서 이 건물(들)만 잘라 붙인다: 가로 u0~u1, 좌우 뒤집기 f
      const geo = keep(new THREE.PlaneGeometry(lot.w, lot.h));
      const uv = geo.attributes.uv, a = lot.f ? lot.u1 : lot.u0, b = lot.f ? lot.u0 : lot.u1;
      uv.setX(0, a); uv.setX(2, a); uv.setX(1, b); uv.setX(3, b);
      geo.setAttribute("color", new THREE.Float32BufferAttribute([...tint, ...tint, ...tint, ...tint], 3));
      const mesh = new THREE.Mesh(geo, st.mat);
      mesh.position.set(lot.x, lot.h / 2, lot.z); mesh.rotation.y = lot.ry; mesh.visible = false; scene.add(mesh);
      lot.mesh = mesh; lot.strip = st;
      // 건물마다 지붕 높이에 맞춘 몸통(옆면·뒷면)
      let top = 0;
      st.roofs.forEach(([r0, r1, rt], i) => {
        const c0 = Math.max(r0, lot.u0), c1 = Math.min(r1, lot.u1); if (c1 - c0 < 0.004) return;
        let x0 = ((c0 - lot.u0) / (lot.u1 - lot.u0) - 0.5) * lot.w, x1 = ((c1 - lot.u0) / (lot.u1 - lot.u0) - 0.5) * lot.w;
        if (lot.f) [x0, x1] = [-x1, -x0];
        const hgt = rt * lot.h - 0.25; top = Math.max(top, hgt);
        addBody(lot, (x0 + x1) / 2, x1 - x0 - 0.04, hgt, lot.d || BODY, 0.12, new THREE.Color(st.tones[i] || "#80766c").multiplyScalar(0.78)); // d: 바로 뒤에 다른 길이 있어 얕게 지은 건물
      });
      // 실제로 고층 건물이 선 자리: 정면 뒤로 물려 실제 높이만큼 세운다
      if (lot.H && lot.H > top + 4) {
        const g = keep(new THREE.BoxGeometry(lot.w - 0.6, lot.H, BODY + 6)), u = g.attributes.uv, rx = lot.w / 13.2, ry2 = lot.H / 13.6;
        for (let i = 0; i < u.count; i++) u.setXY(i, u.getX(i) * rx, u.getY(i) * ry2);
        const tone = new THREE.Color(st.tones[0] || "#b0a79b").lerp(new THREE.Color(0xd9d2c6), 0.55);
        const tw = new THREE.Mesh(g, lit({ map: towerMap, color: tone, tod: 2 }));
        local(lot, 0, lot.H / 2, -(BODY + 6) / 2 - 2.6); tw.position.copy(v3); tw.rotation.y = lot.ry; tw.visible = false; scene.add(tw);
        lot.tower = tw;
      }
    }
    lots.push(lot);
  }
  // 모퉁이·샛길에 면한 건물은 옆면에도 같은 건물 사진을 돌려 붙인다 (창과 벽 재질이 모퉁이를 돌아 이어진다)
  const ends = [];
  for (const lot of lots) for (const sg of [-1, 1]) { local(lot, sg * lot.w / 2, 0, 0); ends.push({ lot, sg, x: v3.x, z: v3.z }); }
  for (const e of ends) {
    const lot = e.lot; if (lot.pop || ends.some((o) => o.lot !== lot && Math.hypot(o.x - e.x, o.z - e.z) < 1.1)) continue;
    const st = lot.strip, atRight = (e.sg > 0) !== !!lot.f, uEnd = atRight ? lot.u1 : lot.u0, inward = atRight ? -1 : 1;
    const part = st.roofs.find((r) => (atRight ? uEnd > r[0] + 0.003 && uEnd <= r[1] + 0.003 : uEnd >= r[0] - 0.003 && uEnd < r[1] - 0.003)) || [lot.u0, lot.u1];
    const room = Math.max(0.02, atRight ? uEnd - Math.max(part[0], 0) : Math.min(part[1], 1) - uEnd), D = lot.d || BODY, du = Math.min(D * (lot.u1 - lot.u0) / lot.w, room * 0.97);
    const geo = keep(new THREE.PlaneGeometry(D, lot.h)), uv = geo.attributes.uv, uFront = uEnd, uBack = uEnd + inward * du;
    const L = e.sg > 0 ? uFront : uBack, R = e.sg > 0 ? uBack : uFront;
    uv.setX(0, L); uv.setX(2, L); uv.setX(1, R); uv.setX(3, R);
    const tint = shadeOf(lot.ry + e.sg * Math.PI / 2);
    geo.setAttribute("color", new THREE.Float32BufferAttribute([...tint, ...tint, ...tint, ...tint], 3));
    const m = new THREE.Mesh(geo, st.mat); local(lot, e.sg * (lot.w / 2 - 0.01), lot.h / 2, -D / 2 - 0.1); m.position.copy(v3); m.rotation.y = lot.ry + e.sg * Math.PI / 2; m.visible = false; scene.add(m);
    (lot.sides ||= []).push(m);
  }
  const show = (lot, on) => { lot.mesh.visible = on; if (lot.sides) for (const m of lot.sides) m.visible = on; };
  // 몸통은 한 번에 그린다
  // 옆·뒷벽에는 미장 벽 질감(물때, 층 줄눈, 작은 창 몇 개, 홈통)을 입혀 골목 틈으로 보여도 맨 상자로 보이지 않게 한다. 지붕은 민무늬.
  const wallC = document.createElement("canvas"); wallC.width = wallC.height = 512;
  {
    const g = wallC.getContext("2d"); let sd = 977; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    g.fillStyle = "#e9e6e1"; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 2600; i++) { const v = 205 + rnd() * 50 | 0; g.fillStyle = `rgba(${v}, ${v - 2}, ${v - 6}, 0.32)`; g.fillRect(rnd() * 512, rnd() * 512, 2 + rnd() * 5, 1 + rnd() * 3); }
    for (let i = 0; i < 26; i++) { const x = rnd() * 512, y = rnd() * 300, k = g.createLinearGradient(0, y, 0, y + 90 + rnd() * 120); k.addColorStop(0, "rgba(70, 64, 58, 0.2)"); k.addColorStop(1, "rgba(70, 64, 58, 0)"); g.fillStyle = k; g.fillRect(x, y, 5 + rnd() * 16, 210); }
    g.fillStyle = "rgba(60, 54, 48, 0.2)"; for (const y of [170, 341]) g.fillRect(0, y, 512, 3);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      if (rnd() < 0.5) continue;
      const x = 62 + c * 158 + rnd() * 26, y = 44 + r * 171 + rnd() * 14, w = 46, hh = 58;
      g.fillStyle = "#8e8a84"; g.fillRect(x - 4, y - 4, w + 8, hh + 8);
      const k = g.createLinearGradient(0, y, 0, y + hh); k.addColorStop(0, "#4b545c"); k.addColorStop(1, "#2c3238"); g.fillStyle = k; g.fillRect(x, y, w, hh);
      g.fillStyle = "#8e8a84"; g.fillRect(x + w / 2 - 1.5, y, 3, hh); g.fillStyle = "#a9a59f"; g.fillRect(x - 7, y + hh + 4, w + 14, 5);
    }
    g.fillStyle = "#8a857e"; g.fillRect(470, 0, 7, 512); g.fillStyle = "rgba(0, 0, 0, 0.16)"; g.fillRect(477, 0, 3, 512);
    const k = g.createLinearGradient(0, 400, 0, 512); k.addColorStop(0, "rgba(50, 46, 42, 0)"); k.addColorStop(1, "rgba(50, 46, 42, 0.3)"); g.fillStyle = k; g.fillRect(0, 400, 512, 112);
  }
  const wallMap = keep(new THREE.CanvasTexture(wallC)); wallMap.colorSpace = THREE.SRGBColorSpace; wallMap.anisotropy = 4;
  const wallMat = lit({ color: 0xffffff, map: wallMap }), roofMat = lit({ color: 0xb9b4ac });
  const bodyMesh = new THREE.InstancedMesh(boxGeo, [wallMat, wallMat, roofMat, roofMat, wallMat, wallMat], Math.max(1, bodies.length));
  bodies.forEach((b, i) => { bodyMesh.setMatrixAt(i, b.m); bodyMesh.setColorAt(i, b.color); });
  bodyMesh.instanceMatrix.needsUpdate = true; if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  bodyMesh.frustumCulled = false; scene.add(bodyMesh); keep(bodyMesh);

  // 팝업 상점: 돌출 간판·입간판·이름표
  const blobTex = keep(canvasTexture(64, 64, (g, w) => { const k = g.createRadialGradient(w / 2, w / 2, 2, w / 2, w / 2, w / 2); k.addColorStop(0, "rgba(20, 16, 14, 0.5)"); k.addColorStop(1, "rgba(20, 16, 14, 0)"); g.fillStyle = k; g.fillRect(0, 0, w, w); }));
  const blobMat = basic({ map: blobTex, transparent: true, depthWrite: false });
  const shadowBlob = (x, z, s) => { const m = new THREE.Mesh(flatGeo, blobMat); m.rotation.x = -Math.PI / 2; m.scale.set(s, s, 1); m.position.set(x, 0.03, z); m.renderOrder = 3; scene.add(m); };
  const bladeTexture = (name, color) => canvasTexture(160, 512, (g, w, hgt) => {
    g.fillStyle = "#f6f1e8"; g.fillRect(0, 0, w, hgt);
    g.fillStyle = color || "#3d5a4c"; g.fillRect(0, 0, w, 54); g.fillRect(0, hgt - 16, w, 16);
    g.fillStyle = "#fff"; g.font = "600 24px Pretendard, system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("POP-UP", w / 2, 28);
    const chars = [...name.replace(/\s+/g, "")].slice(0, 8), step = Math.min(64, (hgt - 96) / chars.length);
    g.fillStyle = "#26221e"; g.font = `700 ${Math.min(58, step * 0.92)}px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif`;
    chars.forEach((ch, i) => g.fillText(ch, w / 2, 76 + step * (i + 0.5)));
  });
  const boardTexture = (name, sub, color) => canvasTexture(256, 384, (g, w, hgt) => {
    g.fillStyle = "#2b2622"; g.fillRect(0, 0, w, hgt);
    g.strokeStyle = "#c9b79b"; g.lineWidth = 6; g.strokeRect(9, 9, w - 18, hgt - 18);
    g.fillStyle = color || "#d98a5f"; g.fillRect(34, 46, 44, 6);
    g.fillStyle = "#f4ecdf"; g.textBaseline = "top"; g.font = '700 34px Pretendard, "Apple SD Gothic Neo", system-ui, sans-serif';
    let line = "", y = 70;
    for (const word of name.split(" ")) { const t = line ? `${line} ${word}` : word; if (g.measureText(t).width > w - 68 && line) { g.fillText(line, 34, y); y += 44; line = word; } else line = t; }
    g.fillText(line, 34, y);
    g.font = "500 22px Pretendard, system-ui, sans-serif"; g.fillStyle = "#c9b79b"; g.fillText(sub || "POP-UP STORE", 34, y + 58);
    g.font = "600 24px Pretendard, system-ui, sans-serif"; g.fillStyle = "#f4ecdf"; g.fillText("OPEN  →", 34, hgt - 70);
  });
  const dark = lit({ color: 0x2b2622 });
  for (const lot of popLots) {
    const [nx, nz] = lot.n, [dx, dz] = lot.door, lx = Math.cos(lot.ry), lz = -Math.sin(lot.ry);
    const side = (lot.door[0] - lot.x) * lx + (lot.door[1] - lot.z) * lz > 0 ? -1 : 1; // 간판은 문에서 건물 가운데 쪽으로
    const bt = keep(bladeTexture(lot.name, lot.color)), face = lit({ map: bt, emissive: 0x3a352e, tod: 0 });
    const blade = new THREE.Mesh(keep(new THREE.BoxGeometry(0.1, 2.3, 0.72)), [face, face, dark, dark, dark, dark]);
    const off = Math.min(2.6, lot.w * 0.28) * side;
    blade.position.set(dx + lx * off + nx * 0.62, Math.min(5.2, lot.h * 0.5), dz + lz * off + nz * 0.62); blade.rotation.y = lot.ry; scene.add(blade);
    const arm = new THREE.Mesh(keep(new THREE.BoxGeometry(0.05, 0.05, 0.9)), dark); arm.position.set(dx + lx * off + nx * 0.5, blade.position.y + 1.05, dz + lz * off + nz * 0.5); arm.rotation.y = lot.ry; scene.add(arm);
    const boardMat = lit({ map: keep(boardTexture(lot.name, lot.sub, lot.color)) }), bx = dx - lx * 1.35 * side + nx * 0.95, bz = dz - lz * 1.35 * side + nz * 0.95;
    for (const s of [-1, 1]) {
      const leaf = new THREE.Mesh(flatGeo, boardMat); leaf.scale.set(0.62, 0.94, 1);
      leaf.position.set(bx + lx * s * 0.16, 0.47, bz + lz * s * 0.16); leaf.rotation.set(s * -0.17, lot.ry + (s > 0 ? Math.PI / 2 : -Math.PI / 2), 0, "YXZ"); scene.add(leaf);
    }
    shadowBlob(bx, bz, 1.2);
    lot.label = h("div", { class: "sw-label" }, h("b", {}, lot.name), lot.sub ? h("span", {}, lot.sub) : null);
    labelLayer.append(lot.label);
    lot.at = { x: dx + nx * (MARGIN + 0.5), z: dz + nz * (MARGIN + 0.5) }; // 문 앞에 서는 자리
  }

  // 샛길: 바닥을 안쪽으로 잇고, 양옆을 막고, 끝에 멀리 이어지는 골목 사진을 둔다
  const vistaFade = keep(canvasTexture(4, 256, (g, w, hgt) => { const k = g.createLinearGradient(0, 0, 0, hgt); k.addColorStop(0, "#000"); k.addColorStop(0.04, "#000"); k.addColorStop(0.22, "#555"); k.addColorStop(0.46, "#fff"); k.addColorStop(1, "#fff"); g.fillStyle = k; g.fillRect(0, 0, w, hgt); }));
  vistaFade.colorSpace = THREE.NoColorSpace;
  const vistaTex = {};
  const vista = (src, x, z, ry, W, tintHex = 0xffffff) => {
    const H = W * 9 / 16, m = basic({ color: tintHex, fog: false, alphaMap: vistaFade, transparent: true, visible: false }), mesh = new THREE.Mesh(flatGeo, m);
    mesh.scale.set(W, H, 1); mesh.position.set(x, H * 0.5 - H * 0.42 + EYE, z); mesh.rotation.y = ry; mesh.userData.far = true; scene.add(mesh);
    (vistaTex[src] ||= { mats: [], state: 0 }).mats.push(m);
    return mesh;
  };
  const sideMat = lit({ color: 0xa99f95, map: wallMap }), alleyShade = basic({ color: 0x1a1622, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
  const farThings = []; // 멀면 감추는 것들 { o, x, z }
  for (const g of data.gaps) {
    const cx = g.x + g.nx * g.deep / 2, cz = g.z + g.nz * g.deep / 2, lay = Math.atan2(-g.nz, g.nx); // 눕힌 면의 가로가 골목 안쪽을 향하게
    const floor = new THREE.Mesh(flatGeo, groundMat); floor.rotation.order = "YXZ"; floor.rotation.set(-Math.PI / 2, lay, 0);
    floor.scale.set(g.deep, g.w + 1.6, 1); floor.position.set(cx, 0.004, cz); scene.add(floor);
    const sh = new THREE.Mesh(flatGeo, alleyShade); sh.rotation.order = "YXZ"; sh.rotation.set(-Math.PI / 2, lay, 0); sh.scale.set(g.deep, g.w + 1.6, 1); sh.position.set(cx, 0.02, cz); sh.renderOrder = 2; scene.add(sh);
    for (const s of [-1, 1]) { // 골목 양옆 벽 (앞쪽 9m는 모퉁이 건물 몸통이 막는다)
      const wall = new THREE.Mesh(flatGeo, sideMat), tx = -g.nz * s, tz = g.nx * s, d0 = BODY - 0.5, len = g.deep - d0;
      wall.scale.set(len, 8.5, 1); wall.position.set(g.x + g.nx * (d0 + len / 2) + tx * (g.w / 2 + 0.6), 4.25, g.z + g.nz * (d0 + len / 2) + tz * (g.w / 2 + 0.6)); wall.rotation.y = Math.atan2(-tx, -tz); scene.add(wall);
      farThings.push({ o: wall, x: wall.position.x, z: wall.position.z });
    }
    const m = vista(g.src, g.x + g.nx * g.deep, g.z + g.nz * g.deep, Math.atan2(-g.nx, -g.nz), Math.max(g.w + 9, 18), 0xd9d2cc);
    farThings.push({ o: m, x: m.position.x, z: m.position.z }, { o: floor, x: cx, z: cz }, { o: sh, x: cx, z: cz });
  }
  for (const v of data.vistas) { const m = vista(v.src, v.x, v.z, v.ry, v.w); farThings.push({ o: m, x: v.x, z: v.z }); }

  // 도로명판 (실제 길 이름)
  const poleMat = lit({ color: 0x77706a }), plateGeo = keep(new THREE.BoxGeometry(1.5, 0.42, 0.04)), thinPole = keep(new THREE.CylinderGeometry(0.04, 0.04, 3.1, 8));
  const plates = {};
  const enOf = Object.fromEntries(data.streets.map((s) => [s.name, s.en]));
  for (const s of data.signs) {
    const mat = plates[s.name] ||= (() => { const m = lit({ map: keep(plateTex(s.name, enOf[s.name])), emissive: 0x1a2c4a }); return [dark, dark, dark, dark, m, m]; })();
    const grp = new THREE.Group(); grp.position.set(s.x, 0, s.z); grp.rotation.y = s.ry;
    const p = new THREE.Mesh(thinPole, poleMat); p.position.y = 1.55; grp.add(p);
    const pl = new THREE.Mesh(plateGeo, mat); pl.position.set(0.7, 2.85, 0); grp.add(pl);
    scene.add(grp); farThings.push({ o: grp, x: s.x, z: s.z });
  }
  // 전봇대와 전선
  const poleGeo = keep(new THREE.CylinderGeometry(0.11, 0.15, 9.2, 10)), armGeo = keep(new THREE.BoxGeometry(1.7, 0.09, 0.09)), canGeo = keep(new THREE.CylinderGeometry(0.26, 0.26, 0.7, 12));
  const wireMat = keep(new THREE.LineBasicMaterial({ color: 0x1f1c1a, transparent: true, opacity: 0.8 })), canMat = lit({ color: 0x8d8a86 });
  const tops = {};
  const glowTex = keep(canvasTexture(128, 128, (g, w) => { const k = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); k.addColorStop(0, "rgba(255, 214, 150, 1)"); k.addColorStop(0.25, "rgba(255, 196, 120, 0.42)"); k.addColorStop(1, "rgba(255, 180, 100, 0)"); g.fillStyle = k; g.fillRect(0, 0, w, w); }));
  const lampGeo = keep(new THREE.SphereGeometry(0.16, 10, 8)), lampMat = basic({ color: 0x6a6660, tod: 0 });
  const haloMat = basic({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, side: THREE.DoubleSide, fog: false, tod: 0 });
  const poolMat = basic({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, tod: 0 });
  data.poles.forEach((p, i) => {
    const grp = new THREE.Group(); grp.position.set(p.x, 0, p.z); grp.rotation.y = Math.atan2(p.dx, p.dz);
    const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.y = 4.6; grp.add(pole);
    const arm = new THREE.Mesh(armGeo, poleMat); arm.rotation.y = Math.PI / 2; arm.position.set(0, 8.5, -p.sg * 0.3); grp.add(arm);
    if (i % 2 === 0) { const can = new THREE.Mesh(canGeo, canMat); can.position.set(0, 7.0, -p.sg * 0.36); grp.add(can); }
    if (i % 2 === 1) { // 하나 걸러 가로등: 밤에만 켜진다
      const head = new THREE.Mesh(lampGeo, lampMat); head.position.set(0, 6.3, -p.sg * 1.05); grp.add(head);
      const halo = new THREE.Mesh(flatGeo, haloMat); halo.position.set(0, 6.25, -p.sg * 1.05); halo.scale.set(3.2, 3.2, 1); halo.rotation.y = Math.PI / 2; grp.add(halo);
      const pool = new THREE.Mesh(flatGeo, poolMat); pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.05, -p.sg * 1.6); pool.scale.set(13, 13, 1); pool.renderOrder = 4; grp.add(pool);
    }
    scene.add(grp); shadowBlob(p.x, p.z, 0.9); farThings.push({ o: grp, x: p.x, z: p.z });
    (tops[p.s] ||= []).push(new THREE.Vector3(p.x - p.dx * p.sg * 0.3, 8.5, p.z - p.dz * p.sg * 0.3));
  });
  for (const list of Object.values(tops)) for (let i = 0; i + 1 < list.length; i++) {
    const a = list[i], b = list[i + 1]; if (a.distanceTo(b) > 60) continue;
    const pts = [];
    for (const [dy, sag] of [[0, 0.5], [-0.8, 0.72], [-1.7, 0.95]]) for (let k = 0; k < 12; k++) for (const u of [k / 12, (k + 1) / 12]) pts.push(new THREE.Vector3(a.x + (b.x - a.x) * u, a.y + dy - Math.sin(Math.PI * u) * sag, a.z + (b.z - a.z) * u));
    const line = new THREE.LineSegments(keep(new THREE.BufferGeometry().setFromPoints(pts)), wireMat); scene.add(line);
    farThings.push({ o: line, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  }
  const sky = new THREE.Mesh(keep(new THREE.SphereGeometry(300, 32, 16)), basic({ map: keep(skyTex()), side: THREE.BackSide, fog: false, depthWrite: false, tod: 0 }));
  scene.add(sky);

  // ── 시간대: 오전 · 낮 · 노을 · 밤 ──
  // 하늘 그림, 안개 색, 전체 색조, 창 불빛·가로등 세기. 건물 사진은 해 질 녘에 찍힌 톤이라 낮·오전은 붉은 기를 덜어 낸다.
  const TIMES = {
    morning: { sky: ["#6f9fd6", "#a9c9e6", "#dfe9ee", "#f7ecd9", "#f3e3cf"], cloud: [255, 250, 244, 0.16], haze: "#e6ecee", fog: [16, 96], tint: [0.95, 1.0, 1.07], glow: 0, lamp: 0 },
    day: { sky: ["#2f73c4", "#5f9bdb", "#a9cdea", "#dbe9f1", "#d9e4ea"], cloud: [255, 255, 255, 0.2], haze: "#d3e0ea", fog: [44, 200], tint: [1.02, 1.06, 1.14], glow: 0, lamp: 0 },
    sunset: { sky: ["#3b3f78", "#8c5a8e", "#e2826a", "#ffb866", "#f6a35c"], cloud: [255, 176, 130, 0.24], haze: "#f0976a", fog: [28, 135], tint: [1.16, 0.8, 0.6], glow: 0.4, lamp: 0.3 },
    night: { sky: ["#05070f", "#0a1024", "#131c3a", "#27304f", "#2a2f47"], cloud: [120, 136, 180, 0.07], haze: "#111729", fog: [24, 120], tint: [0.13, 0.17, 0.3], glow: 1, lamp: 1, stars: true },
  };
  const skyOf = (T) => canvasTexture(2048, 1024, (g, w, hgt) => {
    const k = g.createLinearGradient(0, 0, 0, hgt); [0, 0.28, 0.44, 0.5, 1].forEach((at, i) => k.addColorStop(at, T.sky[i]));
    g.fillStyle = k; g.fillRect(0, 0, w, hgt);
    let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    if (T.stars) for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(235,240,255,${0.15 + rnd() * 0.55})`; g.beginPath(); g.arc(rnd() * w, rnd() * hgt * 0.45, rnd() < 0.06 ? 1.1 : 0.55, 0, 7); g.fill(); }
    const [cr, cg, cb, ca] = T.cloud;
    for (let i = 0; i < 60; i++) {
      const x = 340 + rnd() * (w - 680), y = hgt * (0.12 + rnd() * 0.3), rx = 120 + rnd() * 300, ry = 14 + rnd() * 32;
      g.save(); g.translate(x, y); g.scale(1, ry / rx);
      const c = g.createRadialGradient(0, 0, 0, 0, 0, rx); c.addColorStop(0, `rgba(${cr}, ${cg}, ${cb}, ${ca * (0.6 + rnd() * 0.8)})`); c.addColorStop(1, `rgba(${cr}, ${cg}, ${cb}, 0)`);
      g.fillStyle = c; g.fillRect(-rx, -rx, rx * 2, rx * 2); g.restore();
    }
  });
  const skies = {}, todGoal = { tint: new THREE.Color(1, 1, 1), haze: HAZE.clone(), fog: [34, 150], glow: 0, lamp: 0 };
  let todName = "", lampNow = 0;
  function setTimeOfDay(name, instant = false) {
    const T = TIMES[name]; if (!T || name === todName) return;
    todName = name;
    sky.material.map = skies[name] ||= keep(skyOf(T)); sky.material.needsUpdate = true;
    todGoal.tint.setRGB(...T.tint); todGoal.haze.set(T.haze); todGoal.fog = T.fog; todGoal.glow = T.glow; todGoal.lamp = T.lamp;
    root.dataset.time = name;
    if (instant || matchMedia("(prefers-reduced-motion: reduce)").matches) stepTime(1);
  }
  function stepTime(k) {
    tod.tint.value.lerp(todGoal.tint, k); scene.fog.color.lerp(todGoal.haze, k);
    scene.fog.near += (todGoal.fog[0] - scene.fog.near) * k; scene.fog.far += (todGoal.fog[1] - scene.fog.far) * k;
    tod.glow.value += (todGoal.glow - tod.glow.value) * k; lampNow += (todGoal.lamp - lampNow) * k;
    haloMat.opacity = lampNow * 0.9; poolMat.opacity = lampNow * 0.5; lampMat.color.setRGB(0.42 + lampNow * 0.58, 0.4 + lampNow * 0.5, 0.38 + lampNow * 0.3);
  }

  // ── 가까운 것만 그리고, 가까운 건물 사진만 올린다 ──
  const loadImage = (src) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  const photoTex = (img) => { const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.needsUpdate = true; return t; };
  let firstLoads = 0, firstDone = false;
  const settle = () => { if (!firstDone && --firstLoads <= 0) { firstDone = true; loading.hidden = true; } };
  function stream(px, pz) {
    const want = new Set(), wantVista = new Set();
    for (const lot of lots) {
      const d = Math.hypot(lot.x - px, lot.z - pz), on = d < SEE + lot.w / 2;
      if (lot.on !== on) { lot.on = on; show(lot, on && (lot.pop ? !!lot.mat.map : lot.strip.state === 2)); }
      if (lot.tower) lot.tower.visible = d < SEE + 60;
      lot.dist = d;
      if (d < LOAD) want.add(lot.pop ? lot : lot.strip);
    }
    for (const it of want) {
      if (it.state) continue;
      it.state = 1; if (!firstDone) firstLoads++;
      if (it.roofs) { // 건물 띠
        loadImage(`${media}${it.id}${lite ? "_m" : ""}.webp`).then((img) => {
          it.tex = photoTex(img); it.mat.map = it.tex; it.mat.needsUpdate = true; it.state = 2;
          for (const lot of lots) if (lot.strip === it) show(lot, lot.on);
        }).catch(() => { it.state = 3; }).finally(settle);
      } else { // 팝업 상점 정면
        loadImage(it.src).then((img) => {
          it.tex = photoTex(img); it.mat.map = it.tex; it.mat.needsUpdate = true; it.state = 2; it.mesh.visible = it.on;
          if (it.geo && it.depth) loadImage(it.depth).then((dimg) => relief(dimg, it.geo, false)).catch(() => {});
        }).catch(() => { it.state = 3; }).finally(settle);
      }
    }
    if (!firstDone && firstLoads <= 0) { firstDone = true; loading.hidden = true; }
    // 멀어진 건물 띠는 내려놓는다 (그래픽 메모리)
    for (const st of Object.values(strips)) {
      if (st.state !== 2 || want.has(st)) continue;
      let min = Infinity; for (const lot of lots) if (lot.strip === st && lot.dist < min) min = lot.dist;
      if (min > DROP) { st.tex.dispose(); st.tex = null; st.mat.map = null; st.mat.needsUpdate = true; st.state = 0; for (const lot of lots) if (lot.strip === st) show(lot, false); }
    }
    for (const f of farThings) { const on = Math.hypot(f.x - px, f.z - pz) < SEE + 40; if (f.o.visible !== on) f.o.visible = on; if (on && f.o.userData.far) wantVista.add(f.o); }
    for (const [src, v] of Object.entries(vistaTex)) {
      if (v.state || !v.mats.some((m) => [...wantVista].some((o) => o.material === m))) continue;
      v.state = 1;
      texLoader.load(`${vistaDir}${src}.jpg`, (t) => { keep(t); t.colorSpace = THREE.SRGBColorSpace; for (const m of v.mats) { m.map = t; m.visible = true; m.needsUpdate = true; } v.state = 2; }, undefined, () => { v.state = 3; });
    }
  }

  // ── 움직임 ──
  // 보물찾기: 골목 곳곳에 숨긴 물건 (hunt: false면 만들지 않는다)
  const hunt = huntOpt === false ? null : createStreetHunt({ THREE, scene, lit, basic, keep, data, popLots, streetById,
    centreOf: (sid, x, z) => { const s = streetById[sid]; return along(s, onStreet(s, x, z)); }, 
    gapTo: (x, z) => { const p = fit(x, z); return Math.hypot(p.x - x, p.z - z); }, found: huntOpt?.found, onChange: huntOpt?.onChange, onFound: huntOpt?.onFound });
  if (hunt) root.append(hunt.el, hunt.foundEl);
  const pos = new THREE.Vector3(data.start.x, EYE, data.start.z);
  let yaw = data.start.yaw, pitch = 0, yawTo = yaw, pitchTo = 0; // yaw 0 = 남쪽(+z)
  const vel = new THREE.Vector2();
  const held = new Set();
  let goal = null;       // { x, z, lot?, via: [{x, z}] }
  let nearLot = null, bob = 0, running = false, rafId = 0, last = 0, entering = false, moved = 0, drop = 0, streamAt = -1, curStreet = null;
  let rise = 0, riseAt = 0, ascending = false, lift = 0, fall = 0, pinch = null; // rise: 스크롤로 떠오른 정도, lift: 구름 위로 올라가는 중, fall: 하늘에서 내려앉는 중
  const setRise = (v) => { v = Math.max(0, Math.min(1, v)); if (v === rise) return; rise = v; riseAt = performance.now(); root.style.setProperty("--sw-rise", rise.toFixed(3)); onRise?.(rise); if (rise >= 1) ascend(); };
  function ascend() {
    if (ascending || entering || !onAscend) return;
    ascending = true; goal = null; held.clear(); rise = 1; root.style.setProperty("--sw-rise", "1"); root.classList.add("is-ascending");
    onAscend(api.nearestStore());
  }
  const clampPos = () => { const p = fit(pos.x, pos.z); pos.x = p.x; pos.z = p.z; };
  const face = (x, z) => { yawTo = Math.atan2(x - pos.x, z - pos.z); const d = ((yawTo - yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; yawTo = yaw + d; };
  // 길 찾기: 길과 길이 만나는 곳(data.links)을 거쳐 가장 짧은 길로 간다. 굽은 길은 꺾이는 점도 차례로 지난다.
  const linkNodes = (data.links || []).map(([a, ta, b, tb, x, z]) => ({ x, z, on: [[a, ta], [b, tb]] }));
  const sIndex = new Map(streets.map((s, i) => [s, i]));
  function pathTo(x, z) {
    const A = nearest(pos.x, pos.z, {}), B = nearest(x, z, {}), ia = sIndex.get(A.s), ib = sIndex.get(B.s), via = [];
    const bends = (si, t0, t1) => { const s = streets[si], lo = Math.min(t0, t1), hi = Math.max(t0, t1), mids = []; for (let i = 1; i < s.pts.length - 1; i++) if (s.cum[i] > lo + 1 && s.cum[i] < hi - 1) mids.push(s.pts[i]); if (t1 < t0) mids.reverse(); for (const p of mids) via.push({ x: p.x, z: p.z }); };
    if (ia === ib) { bends(ia, A.t, B.t); return via; }
    const N = linkNodes.length, S = N, T = N + 1;
    const tOn = (n, si) => { if (n === S) return si === ia ? A.t : null; if (n === T) return si === ib ? B.t : null; const o = linkNodes[n].on; return o[0][0] === si ? o[0][1] : o[1][0] === si ? o[1][1] : null; };
    const streetsOf = (n) => (n === S ? [ia] : n === T ? [ib] : [linkNodes[n].on[0][0], linkNodes[n].on[1][0]]);
    const dist = new Float64Array(N + 2).fill(Infinity), prev = new Int32Array(N + 2).fill(-1), prevS = new Int32Array(N + 2).fill(-1), done = new Uint8Array(N + 2);
    dist[S] = 0;
    for (;;) {
      let u = -1; for (let i = 0; i < N + 2; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === T) break; done[u] = 1;
      for (const si of streetsOf(u)) { const tu = tOn(u, si); for (let v = 0; v < N + 2; v++) { if (done[v] || v === u) continue; const tv = tOn(v, si); if (tv == null) continue; const d = dist[u] + Math.abs(tv - tu); if (d < dist[v]) { dist[v] = d; prev[v] = u; prevS[v] = si; } } }
    }
    if (dist[T] === Infinity) return via;
    const chain = []; for (let n = T; n !== S; n = prev[n]) chain.push(n); chain.reverse();
    let cur = S;
    for (const n of chain) { const si = prevS[n]; bends(si, tOn(cur, si), tOn(n, si)); if (n !== T) via.push({ x: linkNodes[n].x, z: linkNodes[n].z }); cur = n; }
    return via;
  }
  function routeTo(x, z, lot) {
    const via = pathTo(x, z), p = fit(x, z); via.push({ x: p.x, z: p.z });
    const first = via.shift();
    goal = { x: first.x, z: first.z, via, lot };
  }
  function enter(lot) {
    if (entering || !lot) return;
    entering = true; goal = null; held.clear();
    face(lot.door[0], lot.door[1]); pitchTo = 0;
    root.classList.add("is-entering");
    setTimeout(() => { entering = false; root.classList.remove("is-entering"); onEnter?.(lot.id); }, reducedMotion() ? 0 : 420);
  }

  // 작은 지도: 실제 도로망 위에 내 위치와 팝업 상점
  const mapBox = (() => { let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity; for (const s of streets) for (const p of s.pts) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); } return { x0: x0 - 30, x1: x1 + 30, z0: z0 - 30, z1: z1 + 30 }; })();
  const MW = 196, MH = Math.round(MW * (mapBox.z1 - mapBox.z0) / (mapBox.x1 - mapBox.x0)), mdpr = Math.min(2, window.devicePixelRatio || 1);
  mapCanvas.width = MW * mdpr; mapCanvas.height = MH * mdpr; mapCanvas.style.width = `${MW}px`; mapCanvas.style.height = `${MH}px`;
  const mg = mapCanvas.getContext("2d"), mk = MW / (mapBox.x1 - mapBox.x0), mx = (x) => (x - mapBox.x0) * mk, mz = (z) => (z - mapBox.z0) * mk;
  let mapKey = "";
  function drawMap() {
    const tick = performance.now();
    const key = `${pos.x.toFixed(0)},${pos.z.toFixed(0)},${yaw.toFixed(1)},${nearLot?.id || ""},${hunt ? hunt.found.length : ""},${hunt?.hinting ? Math.floor(tick / 90) : ""}`; if (key === mapKey) return; mapKey = key;
    mg.setTransform(mdpr, 0, 0, mdpr, 0, 0); mg.clearRect(0, 0, MW, MH);
    mg.lineCap = "round"; mg.lineJoin = "round";
    for (const s of streets) { mg.strokeStyle = "rgba(255, 255, 255, 0.5)"; mg.lineWidth = s.half > 5 ? 4 : s.half > 4 ? 3 : 2; mg.beginPath(); s.pts.forEach((p, i) => (i ? mg.lineTo(mx(p.x), mz(p.z)) : mg.moveTo(mx(p.x), mz(p.z)))); mg.stroke(); }
    for (const lot of popLots) { mg.fillStyle = lot === nearLot ? "#fff" : "#f0b04a"; mg.beginPath(); mg.arc(mx(lot.door[0]), mz(lot.door[1]), lot === nearLot ? 3.4 : 2.6, 0, Math.PI * 2); mg.fill(); }
    hunt?.drawMap(mg, mx, mz, tick);
    const cx = mx(pos.x), cz = mz(pos.z);
    mg.fillStyle = "rgba(255, 255, 255, 0.28)"; mg.beginPath(); mg.moveTo(cx, cz); mg.arc(cx, cz, 15, Math.PI / 2 - yaw - 0.55, Math.PI / 2 - yaw + 0.55); mg.closePath(); mg.fill();
    mg.fillStyle = "#fff"; mg.strokeStyle = "#d9603f"; mg.lineWidth = 2; mg.beginPath(); mg.arc(cx, cz, 4, 0, Math.PI * 2); mg.fill(); mg.stroke();
  }
  const G = data.geo;
  const latlon = () => ({ lat: G.lat0 - (pos.z + G.oz) / G.mz, lon: G.lon0 + (pos.x + G.ox) / G.mx });

  const proj = new THREE.Vector3();
  let boxW = 1, boxH = 1;
  function frame(now) {
    rafId = running ? requestAnimationFrame(frame) : 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const fwd = (held.has("ArrowUp") || held.has("KeyW") ? 1 : 0) - (held.has("ArrowDown") || held.has("KeyS") ? 1 : 0);
    const strafe = (held.has("KeyD") ? 1 : 0) - (held.has("KeyA") ? 1 : 0);
    const turn = (held.has("ArrowLeft") ? 1 : 0) - (held.has("ArrowRight") ? 1 : 0);
    if (turn) yawTo += turn * TURN * dt;
    if (fwd || strafe) goal = null;
    let wx = 0, wz = 0;
    if (goal && !entering) {
      const dx = goal.x - pos.x, dz = goal.z - pos.z, d = Math.hypot(dx, dz);
      if (d < (goal.via.length ? 1.6 : 0.3)) { const next = goal.via.shift(); if (next) { goal.x = next.x; goal.z = next.z; } else { const lot = goal.lot; goal = null; if (lot) enter(lot); } }
      else { wx = dx / d; wz = dz / d; if (d > 1.2) face(goal.x, goal.z); }
    } else if (!entering) {
      const s = Math.sin(yaw), c = Math.cos(yaw);
      wx = s * fwd - c * strafe; wz = c * fwd + s * strafe;
      const n = Math.hypot(wx, wz); if (n > 1) { wx /= n; wz /= n; }
    }
    const speed = held.has("ShiftLeft") || held.has("ShiftRight") || (goal && goal.via.length) ? RUN : WALK;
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
    fall = fall < 0.002 ? 0 : fall * Math.pow(0.14, dt);
    if (ascending) lift = Math.min(1, lift + dt * 1.5);
    else if (rise > 0 && !pinch && now - riseAt > 900) setRise(rise - dt * 1.4); // 손을 떼면 다시 내려앉는다
    const up = rise * rise * (3 - 2 * rise), high = up * 40 + lift * lift * 150 + Math.pow(fall, 1.5) * 95;
    camera.position.set(pos.x, EYE + drop * drop * 7 + high + (reducedMotion() || high > 1 ? 0 : Math.sin(bob) * 0.032 * moving), pos.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set((pitch - drop * 0.55) * (1 - Math.min(1, up + fall)) - up * 0.95 - lift * 0.4 - Math.min(1.25, fall * 1.35), yaw + Math.PI, reducedMotion() ? 0 : Math.cos(bob / 2) * 0.004 * moving);
    sky.position.copy(camera.position); base.position.x = pos.x; base.position.z = pos.z;
    if (streamAt < 0 || now - streamAt > 400) { streamAt = now; stream(pos.x, pos.z); }
    if (todName) stepTime(1 - Math.pow(0.02, dt));
    if (hunt && !ascending && !entering) hunt.update(pos, yaw, now, dt);
    renderer.render(scene, camera);

    // 가장 가까운 문
    let best = null, bd = DOOR_REACH;
    for (const lot of popLots) { const d = Math.hypot(lot.door[0] - pos.x, lot.door[1] - pos.z); lot.dd = d; if (d < bd) { bd = d; best = lot; } }
    if (best !== nearLot) { nearLot = best; prompt.hidden = !nearLot; if (nearLot) promptName.textContent = nearLot.name; onNear?.(nearLot?.id || null); }
    for (const lot of popLots) {
      const d = lot.dd; let on = d < 18;
      if (on) { proj.set(lot.door[0] + lot.n[0] * 0.4, 3.05, lot.door[1] + lot.n[1] * 0.4).project(camera); on = proj.z < 1 && proj.z > -1 && Math.abs(proj.x) < 1.1; }
      if (lot.label.hidden === on) lot.label.hidden = !on;
      if (!on) continue;
      lot.label.style.transform = `translate(${((proj.x * 0.5 + 0.5) * boxW).toFixed(1)}px, ${((-proj.y * 0.5 + 0.5) * boxH).toFixed(1)}px) translate(-50%, -100%) scale(${Math.max(0.72, Math.min(1, 9 / d)).toFixed(3)})`;
      lot.label.classList.toggle("is-near", lot === nearLot);
      lot.label.style.opacity = d > 12 ? String(Math.max(0, (18 - d) / 6)) : "";
    }
    const st = nearest(pos.x, pos.z).s;
    if (st !== curStreet) { curStreet = st; capName.textContent = `${st.name} · ${st.en}`; }
    drawMap();
    root.classList.toggle("is-moved", moved > 3);
  }

  // ── 입력 ──
  const typing = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
  const active = () => running && !entering && (document.activeElement === document.body || root.contains(document.activeElement));
  const onKeyDown = (e) => {
    if (!active() || typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (KEYS.has(e.code)) { e.preventDefault(); held.add(e.code); return; }
    if (e.code === "PageUp" && onAscend) { e.preventDefault(); ascend(); return; }
    if ((e.code === "KeyE" || e.code === "Enter") && nearLot && !e.repeat && !e.target.closest?.("button, a")) { e.preventDefault(); enter(nearLot); }
  };
  const onKeyUp = (e) => held.delete(e.code);
  const onBlur = () => held.clear();
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
  let drag = null;
  const touches = new Map();
  const spread = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const onDown = (e) => {
    if (e.target.closest("button, a")) return;
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2 && onAscend) { pinch = { d: spread(), rise }; drag = null; return; }
    drag = { x: e.clientX, y: e.clientY, yaw: yawTo, pitch: pitchTo, far: 0 };
    canvasWrap.setPointerCapture?.(e.pointerId);
    root.classList.add("is-dragging");
    root.focus({ preventScroll: true });
  };
  const onMove = (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2) { setRise(pinch.rise + (1 - spread() / pinch.d) * 2.2); return; } // 두 손가락을 오므리면(축소) 떠오른다
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.far = Math.max(drag.far, Math.hypot(dx, dy));
    if (drag.far < 5) return;
    yawTo = drag.yaw + dx * 0.0042;
    pitchTo = Math.max(-0.5, Math.min(0.72, drag.pitch + dy * 0.0032));
  };
  const onUp = (e) => {
    touches.delete(e.pointerId); if (pinch) { if (touches.size < 2) { pinch = null; riseAt = performance.now() - 600; } return; }
    const d = drag; drag = null;
    root.classList.remove("is-dragging");
    if (!d || d.far >= 5 || entering) return;
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const treasure = hunt?.tap(ray); // 보물을 눌렀다: 가까우면 줍고, 멀면 그 앞으로 걸어간다
    if (treasure) { if (!treasure.collected) routeTo(treasure.it.x, treasure.it.z); return; }
    const wall = ray.intersectObjects(picks, false)[0];
    if (wall && wall.distance < 70) { const lot = wall.object.userData.lot; routeTo(lot.at.x, lot.at.z, lot); return; }
    if (ray.ray.intersectPlane(groundPlane, hit) && hit.distanceTo(camera.position) < 70) { const p = fit(hit.x, hit.z); goal = { x: p.x, z: p.z, via: [] }; }
  };
  const onWheel = (e) => {
    e.preventDefault(); if (ascending || entering) return;
    const dy = e.deltaY * (e.deltaMode ? 30 : 1);
    // 아래로 굴리면(지도에서 축소하는 쪽) 몸이 떠올라 하늘로 올라가고, 위로 굴리면 먼저 그만큼 내려온 뒤 앞으로 걷는다
    if (onAscend && (dy > 0 || rise > 0)) { goal = null; setRise(rise + dy * (e.ctrlKey ? 0.006 : 0.0013)); return; }
    goal = null; const s = Math.sin(yaw), c = Math.cos(yaw), d = Math.max(-3, Math.min(3, -dy * 0.012)); pos.x += s * d; pos.z += c * d; clampPos();
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  canvasWrap.addEventListener("pointerdown", onDown);
  canvasWrap.addEventListener("pointermove", onMove);
  canvasWrap.addEventListener("pointerup", onUp);
  canvasWrap.addEventListener("pointercancel", (e) => { touches.delete(e.pointerId); pinch = null; drag = null; root.classList.remove("is-dragging"); });
  riseBtn.addEventListener("click", () => ascend());
  root.addEventListener("wheel", onWheel, { passive: false });
  promptBtn.addEventListener("click", () => enter(nearLot));
  realLink.addEventListener("pointerdown", () => { const g = latlon(); realLink.href = `https://map.kakao.com/link/roadview/${g.lat.toFixed(6)},${g.lon.toFixed(6)}`; });
  realLink.addEventListener("focus", () => { const g = latlon(); realLink.href = `https://map.kakao.com/link/roadview/${g.lat.toFixed(6)},${g.lon.toFixed(6)}`; });
  for (const b of pad.children) {
    const off = () => held.delete(b.dataset.code);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); goal = null; held.add(b.dataset.code); b.setPointerCapture?.(e.pointerId); });
    b.addEventListener("pointerup", off); b.addEventListener("pointercancel", off); b.addEventListener("lostpointercapture", off);
  }
  for (const lot of popLots) lot.label.addEventListener("click", () => routeTo(lot.at.x, lot.at.z, lot));

  const ro = new ResizeObserver(() => {
    boxW = Math.max(1, root.clientWidth); boxH = Math.max(1, root.clientHeight);
    renderer.setSize(boxW, boxH, false);
    camera.aspect = boxW / boxH;
    camera.fov = boxW < boxH ? 78 : 66;
    camera.updateProjectionMatrix();
  });
  ro.observe(root);

  const api = { _three: { scene, camera, THREE }, setTimeOfDay, get timeOfDay() { return todName; },
    el: root,
    start() { if (running) return; running = true; ascending = false; lift = 0; rise = 0; pinch = null; touches.clear(); root.style.setProperty("--sw-rise", "0"); root.classList.remove("is-ascending"); last = performance.now(); streamAt = -1; rafId = requestAnimationFrame(frame); },
    stop() { running = false; held.clear(); cancelAnimationFrame(rafId); },
    get position() { const g = latlon(); return { x: pos.x, z: pos.z, yaw, street: curStreet?.id, ...g }; },
    get hunt() { return hunt; },
    get stats() { return { lots: lots.length, shown: lots.filter((l) => l.mesh.visible).length, strips: Object.values(strips).filter((s) => s.state === 2).length, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, textures: renderer.info.memory.textures }; },
    place(x, z, heading = 0) { goal = null; const p = fit(x, z); pos.x = p.x; pos.z = p.z; yaw = yawTo = heading; pitch = pitchTo = 0; vel.set(0, 0); streamAt = -1; },
    // 목록에서 고른 상점으로: 가까우면 걸어가고, 멀면 그 앞으로 바로 옮긴다
    walkTo(id) {
      const lot = popLots.find((l) => l.id === id); if (!lot) return false;
      if (Math.hypot(lot.door[0] - pos.x, lot.door[1] - pos.z) > 140) return api.landAt(id);
      const s = streetById[lot.s], off = Math.min(s.half - 0.4, 2.6), tx = lot.door[0] + lot.n[0] * off, tz = lot.door[1] + lot.n[1] * off; // 문에서 두세 걸음 앞 (넓은 길에서도 '들어가기'가 뜨는 거리)
      let len = 0, a = pos; for (const v of [...pathTo(tx, tz), { x: tx, z: tz }]) { len += Math.hypot(v.x - a.x, v.z - a.z); a = v; }
      if (len > 190) return api.landAt(id); // 골목을 돌아가야 해서 걷기엔 먼 곳
      routeTo(tx, tz); return true;
    },
    // 하늘에서 그 가게 앞 거리로 내려앉는다: 문에서 몇 걸음 떨어진 길 가운데에 서서 가게 쪽을 본다
    landAt(id, { sky = false } = {}) {
      const lot = popLots.find((l) => l.id === id); if (!lot) return false;
      const s = streetById[lot.s], ct = onStreet(s, lot.door[0], lot.door[1]); // 가게가 있는 그 길 위에 선다 (교차로 옆 가게가 옆길로 잡히지 않게)
      const t = ct > 8 ? ct - 6.5 : ct + 6.5, p = along(s, t);
      api.place(p.x, p.z, 0); yaw = yawTo = Math.atan2(lot.door[0] - pos.x, lot.door[1] - pos.z);
      if (sky && !reducedMotion()) { fall = 1; drop = 0; } else drop = reducedMotion() ? 0 : 1; // sky: 구름 높이에서 아래를 보며 내려앉는다
      moved = 0;
      return true;
    },
    // 내 위치에서 가장 가까운 팝업 상점 (하늘에서 내려올 자리를 고를 때)
    nearestStore() { let best = null, bd = Infinity; for (const lot of popLots) { const d = Math.hypot(lot.door[0] - pos.x, lot.door[1] - pos.z); if (d < bd) { bd = d; best = lot; } } return best?.id || null; },
    dispose() {
      api.stop(); ro.disconnect(); hunt?.dispose();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const st of Object.values(strips)) st.tex?.dispose();
      for (const lot of popLots) lot.tex?.dispose();
      for (const d of disposables) d.dispose?.();
      renderer.dispose(); renderer.forceContextLoss?.();
      root.remove();
    },
  };
  return api;
}
