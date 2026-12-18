// 건축 모형 느낌의 3D 장면 공용 모듈 — 판매자 공간 모형과 구매자 미니어처 도시가
// 같은 렌더러 설정, 재질 팔레트, 접지 그림자, HTML 라벨 레이어를 쓴다.
// Three.js는 기존 화면(static/heatmap3d.js)과 같은 0.160을 importmap으로 불러온다.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { reducedMotion } from "./ui.js";

export { THREE };

export const PALETTE = {
  floor: "#ECE7DF",
  floorLine: "#DCD5CA",
  wall: "#F7F4EF",
  wallTop: "#FFFFFF",
  plinth: "#3B3734",
  plinthTop: "#CFC8BD",
  oak: "#C9A57E",
  white: "#F5F2EC",
  concrete: "#D6D0C6",
  ink: "#2B2E35",
  amber: "#FFC978",
  accent: "#4E5BC6",
  sage: "#5E8B74",
  rose: "#D9C3BA",
};

const matCache = new Map();
export function mat(color, { rough = 0.85, metal = 0, emissive, emissiveIntensity = 1, transparent = false, opacity = 1, key } = {}) {
  const k = key || JSON.stringify([color, rough, metal, emissive, emissiveIntensity, transparent, opacity]);
  if (!key && matCache.has(k)) return matCache.get(k);
  const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, transparent, opacity });
  if (emissive) { m.emissive = new THREE.Color(emissive); m.emissiveIntensity = emissiveIntensity; }
  if (!key) matCache.set(k, m);
  return m;
}

export function box(w, hgt, d, material, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, d), material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}

// 모형 아래 부드러운 접지 그림자 (실제 그림자 대신 방사형 그라데이션 텍스처)
export function contactShadow(w, d, { opacity = 0.32, round = false, spread = 1.35 } = {}) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const g = ctx.createRadialGradient(64, 64, round ? 30 : 20, 64, 64, 64);
  g.addColorStop(0, "rgba(30,26,22,0.9)");
  g.addColorStop(0.55, "rgba(30,26,22,0.35)");
  g.addColorStop(1, "rgba(30,26,22,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w * spread, d * spread), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.renderOrder = -1;
  return m;
}

// ── 무대: 렌더러 + 카메라 + 컨트롤 + 라벨 레이어 ──────────────────────────

// ── 성능 등급 ─────────────────────────────────────────────────────────────
// high: 지금 화질 그대로 / mid: 해상도·그림자 조금 낮춤 / low: 저사양 노트북·폰용.
// ?q=low|mid|high 또는 localStorage "sp-quality"로 강제할 수 있다. 실행 중 프레임이 느리면 자동으로 한 단계씩 내린다.
const TIERS = {
  high: { maxPR: 2, shadowSize: 2048, softShadows: true, bloom: true, msaa: 4 },
  mid: { maxPR: 1.5, shadowSize: 1024, softShadows: true, bloom: true, msaa: 2 },
  low: { maxPR: 1, shadowSize: 1024, softShadows: false, bloom: false, msaa: 0 },
};
function detectQuality() {
  try {
    const forced = new URLSearchParams(location.search).get("q") || localStorage.getItem("sp-quality");
    if (TIERS[forced]) return forced;
  } catch { /* 저장소 접근 불가 */ }
  const cores = navigator.hardwareConcurrency || 4, mem = navigator.deviceMemory || 8;
  const coarse = matchMedia("(pointer: coarse)").matches;
  if (cores <= 4 || mem <= 2) return "low";
  if (coarse || mem <= 4) return "mid";
  return "high";
}
export const quality = { tier: detectQuality(), get settings() { return TIERS[this.tier]; } };

// 움직이지 않는 메시를 재질별로 하나로 합쳐 그리기 횟수(draw call)를 줄인다.
// root 기준 좌표로 구워 넣으므로 root 자체는 계속 움직여도 된다(호버 들썩임 등).
// userData.noMerge가 있는 오브젝트(와 그 아래)는 건드리지 않는다 — 켜고 끄는 불빛 등.
export function mergeStatic(root) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const buckets = new Map();
  const skip = (o) => { for (let p = o; p && p !== root; p = p.parent) if (p.userData.noMerge || !p.visible) return true; return false; };
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.children.length || Array.isArray(o.material)) return;
    const g = o.geometry;
    // 재질이 하나뿐이면 geometry.groups는 그릴 때 쓰이지 않으므로 무시해도 된다.
    if (!g?.attributes?.position || Object.keys(g.morphAttributes).length || skip(o)) return;
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    if (m.determinant() < 0) return; // 거울 뒤집힘은 면 방향이 바뀌므로 그대로 둔다
    const sig = Object.keys(g.attributes).sort().map((k) => k + g.attributes[k].itemSize).join(",");
    const key = [o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, !!g.index, sig].join("|");
    let b = buckets.get(key); if (!b) buckets.set(key, (b = []));
    b.push({ o, m });
  });
  let removed = 0;
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map(({ o, m }) => { const c = o.geometry.clone().applyMatrix4(m); c.clearGroups(); return c; });
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;
    const first = list[0].o;
    const mesh = new THREE.Mesh(merged, first.material);
    mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.renderOrder = first.renderOrder;
    mesh.userData = { ...first.userData, merged: list.length };
    for (const { o } of list) o.removeFromParent();
    root.add(mesh);
    removed += list.length - 1;
  }
  return removed;
}

export function createStage(container, opts = {}) {
  const { fov = 30, position = [20, 18, 22], target = [0, 0, 0], minDistance = 8, maxDistance = 80, minPolar = 0.35, maxPolar = 1.2, enablePan = false, parallax = 0, shadows = true, onFrame } = opts;
  const Q = quality.settings;
  const renderer = new THREE.WebGLRenderer({ antialias: quality.tier !== "low", alpha: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.maxPR));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = shadows;
  renderer.shadowMap.type = Q.softShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.classList.add("stage-canvas");
  container.append(renderer.domElement);

  const labelHost = document.createElement("div");
  labelHost.className = "stage-labels";
  container.append(labelHost);

  const scene = new THREE.Scene();
  const camera = opts.orthographic
    ? new THREE.OrthographicCamera(-20,20,20,-20,.1,400)
    : new THREE.PerspectiveCamera(fov, 1, 0.1, 400);
  camera.position.set(...position);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...target);
  controls.enableDamping = !reducedMotion();
  controls.dampingFactor = 0.08;
  controls.enablePan = enablePan;
  controls.minDistance = minDistance;
  controls.maxDistance = maxDistance;
  controls.minZoom=.65;controls.maxZoom=3;
  controls.minPolarAngle = minPolar;
  controls.maxPolarAngle = maxPolar;
  controls.rotateSpeed = 0.6;
  controls.zoomSpeed = 0.8;
  controls.update();

  const labels = new LabelLayer(labelHost, camera, renderer);
  const pointer = { x: 0, y: 0, inside: false, smoothX: 0, smoothY: 0 };
  let dragging = false;
  controls.addEventListener("start", () => { dragging = true; container.classList.add("is-dragging"); });
  controls.addEventListener("end", () => { dragging = false; container.classList.remove("is-dragging"); });

  const onMove = (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
    pointer.inside = true;
  };
  const onLeave = () => { pointer.inside = false; };
  renderer.domElement.addEventListener("pointermove", onMove);
  renderer.domElement.addEventListener("pointerleave", onLeave);

  let post = null; // enablePostFX() 호출 시 생성되는 블룸/색보정 체인
  const resize = () => {
    const w = container.clientWidth, hh = container.clientHeight;
    if (!w || !hh) return;
    renderer.setSize(w, hh, false);
    if (post) { post.composer.setPixelRatio(renderer.getPixelRatio()); post.composer.setSize(w, hh); post.bloom.resolution.set(w, hh); }
    camera.aspect = w / hh;
    if(camera.isOrthographicCamera){
      const span=opts.orthoSpan || 30,viewH=Math.max(span*.85,span*1.12/camera.aspect);
      camera.left=-viewH*camera.aspect/2;camera.right=viewH*camera.aspect/2;camera.top=viewH/2;camera.bottom=-viewH/2;
    }
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const clock = new THREE.Clock();
  // 프레임이 계속 느리면(평균 40fps 미만) 해상도 → 블룸 순서로 한 단계씩 낮춘다. 탭이 숨겨졌다 돌아온 프레임은 무시.
  const perf = { frames: 0, time: 0, settle: 1.2, steps: 0 };
  const watchdog = (raw) => {
    if (raw > 0.5 || perf.steps >= 3 || document.visibilityState !== "visible") return;
    if (perf.settle > 0) { perf.settle -= raw; return; }
    perf.frames++; perf.time += raw;
    if (perf.time < 2) return;
    const fps = perf.frames / perf.time; perf.frames = 0; perf.time = 0;
    if (fps >= 40) return;
    perf.steps++; perf.settle = 1;
    const pr = renderer.getPixelRatio();
    if (pr > 1.01) { renderer.setPixelRatio(Math.max(1, pr * 0.75)); resize(); }
    else if (post?.bloom.enabled) post.bloom.enabled = false;
    else perf.steps = 3;
    stage.lastDowngrade = { fps: Math.round(fps), pixelRatio: renderer.getPixelRatio(), bloom: !!post?.bloom.enabled };
  };
  const tmp = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
  const stage = {
    scene, camera, renderer, controls, labels, pointer, container,
    get dragging() { return dragging; },
    frameHooks: new Set(onFrame ? [onFrame] : []),
    render() {
      const raw = clock.getDelta(), dt = Math.min(0.05, raw);
      watchdog(raw);
      controls.update();
      for (const fn of stage.frameHooks) fn(dt, stage);
      // 포인터 위치에 따라 아주 미세하게 시점을 옮긴다 (드래그 중·모션 감소 시 끔)
      const amt = parallax && !reducedMotion() && !dragging ? parallax : 0;
      const k = 1 - Math.pow(0.001, dt);
      pointer.smoothX += ((pointer.inside ? pointer.x : 0) * amt - pointer.smoothX) * k;
      pointer.smoothY += ((pointer.inside ? pointer.y : 0) * amt - pointer.smoothY) * k;
      const saved = tmp.copy(camera.position);
      if (pointer.smoothX || pointer.smoothY) {
        right.setFromMatrixColumn(camera.matrixWorld, 0);
        up.setFromMatrixColumn(camera.matrixWorld, 1);
        camera.position.addScaledVector(right, pointer.smoothX).addScaledVector(up, pointer.smoothY);
        camera.lookAt(controls.target);
      }
      camera.updateMatrixWorld();
      labels.update();
      if (post) post.composer.render(dt); else renderer.render(scene, camera);
      camera.position.copy(saved);
    },
    // 블룸 + 따뜻한 색보정. 톤매핑은 OutputPass가 renderer.toneMapping 설정을 읽어 적용한다.
    enablePostFX({ strength = 0.55, radius = 0.55, threshold = 0.85 } = {}) {
      if (post) return post;
      const w = Math.max(1, container.clientWidth), hh = Math.max(1, container.clientHeight);
      const rt = new THREE.WebGLRenderTarget(w, hh, { type: THREE.HalfFloatType, samples: quality.settings.msaa });
      const composer = new EffectComposer(renderer, rt);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(w, hh);
      composer.addPass(new RenderPass(scene, camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(w, hh), strength, radius, threshold);
      // UnrealBloomPass의 블러가 알파를 1로 만들어 투명 배경이 까맣게 되므로, 합성 시 색만 더하고 알파는 원본을 유지한다.
      const bm = bloom.blendMaterial;
      if (bm) { bm.blending = THREE.CustomBlending; bm.blendEquation = THREE.AddEquation; bm.blendSrc = THREE.SrcAlphaFactor; bm.blendDst = THREE.OneFactor; bm.blendSrcAlpha = THREE.ZeroFactor; bm.blendDstAlpha = THREE.OneFactor; }
      bloom.enabled = quality.settings.bloom;
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      const grade = new ShaderPass({
        uniforms: { tDiffuse: { value: null }, warm: { value: new THREE.Color("#FFF4EA") }, shadowTint: { value: new THREE.Color("#E9E6FF") }, sat: { value: 1.34 }, contrast: { value: 1.08 } },
        vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
        fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 warm; uniform vec3 shadowTint; uniform float sat; uniform float contrast; varying vec2 vUv;
          void main(){
            vec4 c = texture2D(tDiffuse, vUv);
            float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
            vec3 rgb = mix(vec3(l), c.rgb, sat);
            rgb = (rgb - 0.5) * contrast + 0.5;
            rgb *= mix(shadowTint, warm, smoothstep(0.15, 0.85, l));
            rgb += vec3(0.065, 0.058, 0.08) * c.a * (1.0 - l); // 그림자 들어올리기(알파 곱해서 투명 배경은 안 건드림)
            gl_FragColor = vec4(clamp(rgb, 0.0, 1.0), c.a);
          }`,
      });
      composer.addPass(grade);
      post = { composer, bloom, grade };
      stage.post = post;
      return post;
    },
    // 정적인 장면은 그림자 지도를 한 번만 그리고, 물체가 움직일 때만 다시 그린다.
    freezeShadows() { renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true; },
    invalidateShadows() { renderer.shadowMap.needsUpdate = true; },
    start() { renderer.setAnimationLoop(() => stage.render()); },
    stop() { renderer.setAnimationLoop(null); },
    pick(objects, e) {
      const r = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      const ray = new THREE.Raycaster();
      ray.setFromCamera(ndc, camera);
      return ray.intersectObjects(objects, true)[0] || null;
    },
    // 카메라를 부드럽게 옮긴다 (모션 감소 시 즉시)
    flyTo(toTarget, toPosition, duration = 450) {
      const fromT = controls.target.clone(), fromP = camera.position.clone();
      const tT = new THREE.Vector3(...toTarget), tP = toPosition ? new THREE.Vector3(...toPosition) : fromP.clone().add(tT.clone().sub(fromT));
      if (reducedMotion()) { controls.target.copy(tT); camera.position.copy(tP); return; }
      const start = performance.now();
      const step = () => {
        const t = Math.min(1, (performance.now() - start) / duration);
        const e = 1 - Math.pow(1 - t, 3);
        controls.target.lerpVectors(fromT, tT, e);
        camera.position.lerpVectors(fromP, tP, e);
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    dispose() {
      stage.stop();
      post?.composer.dispose();
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        o.geometry?.dispose?.();
        const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of ms) { if (!matCacheHas(m)) { m.map?.dispose?.(); m.dispose?.(); } }
      });
      renderer.dispose();
      renderer.forceContextLoss?.();
      renderer.domElement.remove();
      labelHost.remove();
    },
  };
  return stage;
}

function matCacheHas(m) {
  for (const v of matCache.values()) if (v === m) return true;
  return false;
}

// 화면 좌표로 투영한 HTML 라벨. 텍스트를 WebGL이 아니라 DOM으로 그려서 한글이
// 선명하고, 버튼이라 키보드로도 고를 수 있다.
export class LabelLayer {
  constructor(host, camera, renderer) {
    this.host = host; this.camera = camera; this.renderer = renderer;
    this.items = new Map();
    this.v = new THREE.Vector3();
    this.cull = false;
  }
  add(id, el, anchor, { priority = 0, offsetY = 0 } = {}) {
    el.classList.add("stage-label");
    this.host.append(el);
    this.items.set(id, { el, anchor, priority, offsetY, w: 0, h: 0 });
    return el;
  }
  remove(id) { const it = this.items.get(id); if (it) { it.el.remove(); this.items.delete(id); } }
  clear() { for (const id of [...this.items.keys()]) this.remove(id); }
  setPriority(id, p) { const it = this.items.get(id); if (it) it.priority = p; }
  update() {
    const w = this.host.clientWidth, hh = this.host.clientHeight;
    const placed = [];
    const list = [...this.items.values()];
    for (const it of list) {
      const a = typeof it.anchor === "function" ? it.anchor() : it.anchor;
      this.v.copy(a).project(this.camera);
      it.sx = (this.v.x * 0.5 + 0.5) * w;
      it.sy = (-this.v.y * 0.5 + 0.5) * hh + it.offsetY;
      it.depth = this.v.z;
      it.visible = this.v.z < 1 && it.sx > -40 && it.sx < w + 40 && it.sy > -20 && it.sy < hh + 20;
    }
    if (this.cull) list.sort((a, b) => b.priority - a.priority || a.depth - b.depth);
    for (const it of list) {
      if (!it.w) { it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      let show = it.visible && !it.el.hidden;
      if (show && this.cull && it.priority < 10) {
        const r = { x: it.sx - it.w / 2, y: it.sy - it.h, w: it.w, h: it.h };
        if (placed.some((p) => r.x < p.x + p.w + 4 && r.x + r.w + 4 > p.x && r.y < p.y + p.h + 2 && r.y + r.h + 2 > p.y)) show = false;
        else placed.push(r);
      } else if (show) placed.push({ x: it.sx - it.w / 2, y: it.sy - it.h, w: it.w, h: it.h });
      it.el.style.transform = `translate(${it.sx.toFixed(1)}px, ${it.sy.toFixed(1)}px) translate(-50%, -100%)`;
      it.el.classList.toggle("is-culled", !show);
      it.el.style.zIndex = String(Math.round((1 - it.depth) * 1000) + it.priority * 1000);
    }
  }
  remeasure() { for (const it of this.items.values()) it.w = 0; }
}

// ── 판매자 공간 모형 ─────────────────────────────────────────────────────
const WALL_HIGH = 3.0, WALL_LOW = 0.42, WALL_T = 0.16;

function floorTexture(W, H) {
  const px = 32;
  const c = document.createElement("canvas");
  c.width = Math.round(W * px); c.height = Math.round(H * px);
  const ctx = c.getContext("2d");
  ctx.fillStyle = PALETTE.floor;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = PALETTE.floorLine;
  ctx.lineWidth = 1;
  for (let x = 1; x < W; x++) { ctx.beginPath(); ctx.moveTo(x * px + 0.5, 0); ctx.lineTo(x * px + 0.5, c.height); ctx.stroke(); }
  for (let y = 1; y < H; y++) { ctx.beginPath(); ctx.moveTo(0, y * px + 0.5); ctx.lineTo(c.width, y * px + 0.5); ctx.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function textTexture(text, { bg, fg = "#fff", w = 256, h = 96, font = 600 } = {}) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = fg;
  ctx.font = `${font} ${Math.round(h * 0.42)}px "Pretendard Variable", Pretendard, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const DOOR_COLORS = { entrance: PALETTE.accent, exit: PALETTE.sage };
const PRODUCT_COLORS = ["#E7DFD3", "#B9C2D9", "#D8B9A8", "#9FB5A7", "#E9D7B5", "#C9C3D9"];

function buildElement(e, { lights }) {
  const g = new THREE.Group();
  g.userData = { id: e.id, kind: e.kind };
  const { w, h } = e;
  if (e.kind === "counter") {
    const base = box(w, 0.86, h, mat(PALETTE.white, { rough: 0.9 }));
    base.position.y = 0.43;
    const top = box(w + 0.08, 0.05, h + 0.08, mat(PALETTE.oak, { rough: 0.7 }));
    top.position.y = 0.885;
    g.add(base, top);
    const n = Math.max(2, Math.floor(w / 0.55));
    for (let i = 0; i < n; i++) {
      const ph = 0.1 + ((i * 37) % 7) / 40;
      const p = box(0.24, ph, 0.18, mat(PRODUCT_COLORS[i % PRODUCT_COLORS.length], { rough: 0.8 }));
      p.position.set(-w / 2 + (i + 0.5) * (w / n), 0.91 + ph / 2, ((i % 2) - 0.5) * 0.18);
      g.add(p);
    }
  } else if (e.kind === "experience") {
    const plat = box(w, 0.06, h, mat("#E3DDD3", { rough: 0.95 }), { cast: false });
    plat.position.y = 0.03;
    const tw = Math.min(w * 0.6, 2.2), td = Math.min(h * 0.45, 1.1);
    const table = box(tw, 0.05, td, mat(PALETTE.oak, { rough: 0.65 }));
    table.position.y = 0.76;
    g.add(plat, table);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = box(0.05, 0.7, 0.05, mat(PALETTE.ink, { rough: 0.6 }));
      leg.position.set(sx * (tw / 2 - 0.08), 0.39, sz * (td / 2 - 0.08));
      g.add(leg);
    }
    const stools = Math.max(4, Math.round(tw / 0.55) * 2);
    for (let i = 0; i < stools; i++) {
      const side = i % 2 ? 1 : -1;
      const k = Math.floor(i / 2), per = Math.ceil(stools / 2);
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.46, 16), mat("#EFEAE2"));
      st.castShadow = st.receiveShadow = true;
      st.position.set(-tw / 2 + ((k + 0.5) * tw) / per, 0.29, side * (td / 2 + 0.38));
      g.add(st);
    }
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 12), mat("#FFE2B0", { emissive: PALETTE.amber, emissiveIntensity: 1.4 }));
    lamp.position.y = 2.25;
    const cord = box(0.012, 0.75, 0.012, mat(PALETTE.ink), { cast: false });
    cord.position.y = 2.7;
    g.add(lamp, cord);
    if (lights.count < 4) {
      const pl = new THREE.PointLight(0xffc27a, 6, 5.5, 1.6);
      pl.position.y = 2.05;
      g.add(pl);
      lights.count++;
    }
  } else if (e.kind === "photo") {
    const r = Math.min(w, h) * 0.42;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 40), mat("#E9DCCF", { rough: 1 }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(0, 0.012, h * 0.08);
    disc.receiveShadow = true;
    const panel = box(w, 2.3, 0.12, mat(PALETTE.rose, { rough: 0.95 }));
    panel.position.set(0, 1.15, -h / 2 + 0.06);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.045, 12, 48), mat("#FFE6BD", { emissive: PALETTE.amber, emissiveIntensity: 1.6 }));
    ring.position.set(0, 1.35, -h / 2 + 0.14);
    const stand = box(0.04, 1.3, 0.04, mat(PALETTE.ink));
    stand.position.set(w * 0.3, 0.65, h * 0.25);
    const head = box(0.18, 0.12, 0.1, mat(PALETTE.ink));
    head.position.set(w * 0.3, 1.32, h * 0.25);
    g.add(disc, panel, ring, stand, head);
  } else if (e.kind === "rack") {
    const long = Math.max(w, h), along = w >= h;   // 봉은 긴 쪽 방향
    const metal = mat("#3F434B", { rough: 0.45, metal: 0.6 });
    for (const sgn of [-1, 1]) {
      const post = box(0.04, 1.55, 0.04, metal);
      const foot = box(0.05, 0.03, Math.min(0.5, Math.min(w, h)), metal);
      const off = sgn * (long / 2 - 0.05);
      post.position.set(along ? off : 0, 0.78, along ? 0 : off);
      foot.position.set(along ? off : 0, 0.015, along ? 0 : off);
      if (!along) foot.rotation.y = Math.PI / 2;
      g.add(post, foot);
    }
    const bar = box(along ? long : 0.03, 0.03, along ? 0.03 : long, metal);
    bar.position.y = 1.52;
    g.add(bar);
    const n = Math.max(3, Math.floor(long / 0.16));
    for (let i = 0; i < n; i++) {
      const t = -long / 2 + 0.14 + (i * (long - 0.28)) / Math.max(1, n - 1);
      const len = 0.75 + ((i * 29) % 5) * 0.06;
      const cloth = box(along ? 0.06 : 0.42, len, along ? 0.42 : 0.06, mat(PRODUCT_COLORS[(i * 2) % PRODUCT_COLORS.length], { rough: 0.95 }));
      cloth.position.set(along ? t : 0, 1.48 - len / 2, along ? 0 : t);
      g.add(cloth);
    }
  } else if (e.kind === "table") {
    const top = box(w, 0.05, h, mat(PALETTE.oak, { rough: 0.65 }));
    top.position.y = 0.72;
    g.add(top);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = box(0.05, 0.7, 0.05, mat(PALETTE.ink, { rough: 0.6 }));
      leg.position.set(sx * (w / 2 - 0.08), 0.35, sz * (h / 2 - 0.08));
      g.add(leg);
    }
    const cols = Math.max(2, Math.floor(w / 0.4)), rws = Math.max(1, Math.floor(h / 0.4));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rws; j++) {
      const ph = 0.04 + (((i + j) * 13) % 4) * 0.025;
      const p = box(0.28, ph, 0.22, mat(PRODUCT_COLORS[(i + j * 3) % PRODUCT_COLORS.length], { rough: 0.9 }));
      p.position.set(-w / 2 + (i + 0.5) * (w / cols), 0.745 + ph / 2, -h / 2 + (j + 0.5) * (h / rws));
      g.add(p);
    }
  } else if (e.kind === "shelf") {
    const height = 1.9;
    const along = w >= h, long = Math.max(w, h), depth = Math.min(w, h);
    const back = box(along ? long : 0.04, height, along ? 0.04 : long, mat("#E4DED4", { rough: 0.9 }));
    back.position.set(along ? 0 : -depth / 2 + 0.02, height / 2, along ? -depth / 2 + 0.02 : 0);
    g.add(back);
    for (let k = 0; k < 4; k++) {
      const y = 0.08 + k * 0.58;
      const board = box(along ? long : depth, 0.03, along ? depth : long, mat(PALETTE.oak, { rough: 0.7 }));
      board.position.y = y;
      g.add(board);
      if (k === 3) continue;
      const n = Math.max(2, Math.floor(long / 0.32));
      for (let i = 0; i < n; i++) {
        const ph = 0.16 + ((i * 7 + k * 3) % 5) * 0.04;
        const t = -long / 2 + (i + 0.5) * (long / n);
        const p = box(along ? 0.18 : depth * 0.6, ph, along ? depth * 0.6 : 0.18, mat(PRODUCT_COLORS[(i + k) % PRODUCT_COLORS.length], { rough: 0.85 }));
        p.position.set(along ? t : 0, y + 0.015 + ph / 2, along ? 0 : t);
        g.add(p);
      }
    }
  } else if (e.kind === "fixture") {
    const small = w * h < 1.2;
    const height = small ? WALL_HIGH : 2.35;
    const b = box(w, height, h, mat(small ? PALETTE.concrete : "#DDD6CB", { rough: 0.95 }));
    b.position.y = height / 2;
    g.add(b);
    if (!small) {
      const door = box(Math.min(0.9, w * 0.5), 2.0, 0.02, mat("#CFC7BA"), { cast: false });
      door.position.set(0, 1.0, h / 2 + 0.011);
      g.add(door);
    }
  } else if (e.kind === "entrance" || e.kind === "exit") {
    const color = DOOR_COLORS[e.kind];
    const matPlane = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.1), new THREE.MeshStandardMaterial({ map: textTexture(e.kind === "entrance" ? "입구  IN" : "출구  OUT", { bg: color, w: 512, h: 120 }), roughness: 1 }));
    matPlane.rotation.x = -Math.PI / 2;
    matPlane.position.y = 0.015;
    matPlane.receiveShadow = true;
    matPlane.userData.doorMat = true;
    g.add(matPlane);
  }
  g.traverse((o) => { if (o.isMesh) o.userData.elementId = e.id; });
  return g;
}

function addWalls(group, layout) {
  const { width: W, height: H } = layout;
  const doors = layout.elements.filter((e) => e.kind === "entrance" || e.kind === "exit");
  const wallMat = mat(PALETTE.wall, { rough: 0.92 });
  const capMat = mat(PALETTE.wallTop, { rough: 0.9 });
  const sides = [
    { name: "top", len: W, high: true, place: (a, b, hh) => [(a + b) / 2, hh / 2, -WALL_T / 2], size: (l, hh) => [l, hh, WALL_T] },
    { name: "left", len: H, high: true, place: (a, b, hh) => [-WALL_T / 2, hh / 2, (a + b) / 2], size: (l, hh) => [WALL_T, hh, l] },
    { name: "bottom", len: W, high: false, place: (a, b, hh) => [(a + b) / 2, hh / 2, H + WALL_T / 2], size: (l, hh) => [l, hh, WALL_T] },
    { name: "right", len: H, high: false, place: (a, b, hh) => [W + WALL_T / 2, hh / 2, (a + b) / 2], size: (l, hh) => [WALL_T, hh, l] },
  ];
  for (const s of sides) {
    const gaps = doors
      .filter((d) => {
        const dist = { top: d.y, bottom: H - d.y, left: d.x, right: W - d.x }[s.name];
        return dist < 1;
      })
      .map((d) => {
        const along = s.name === "top" || s.name === "bottom" ? d.x : d.y;
        const half = Math.max(d.w, d.h) / 2;
        return [along - half, along + half];
      })
      .sort((a, b) => a[0] - b[0]);
    let cur = -WALL_T;
    const segs = [];
    for (const [a, b] of gaps) { if (a > cur) segs.push([cur, a]); cur = Math.max(cur, b); }
    if (cur < s.len + WALL_T) segs.push([cur, s.len + WALL_T]);
    const hh = s.high ? WALL_HIGH : WALL_LOW;
    for (const [a, b] of segs) {
      const [sx, sy, sz] = s.size(b - a, hh);
      const m = box(sx, sy, sz, wallMat);
      m.position.set(...s.place(a, b, hh));
      group.add(m);
      const cap = box(sx + 0.002, 0.02, sz + 0.002, capMat, { cast: false });
      cap.position.set(m.position.x, hh + 0.01, m.position.z);
      group.add(cap);
    }
    // 높은 벽에는 창을 낸다 (실내 쪽 면에 따뜻한 빛)
    if (s.high) {
      const n = Math.floor(s.len / 4);
      for (let i = 0; i < n; i++) {
        const along = ((i + 0.5) * s.len) / n;
        if (gaps.some(([a, b]) => along > a - 1 && along < b + 1)) continue;
        const win = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), mat("#FFF3DE", { emissive: "#FFD9A0", emissiveIntensity: 0.55, rough: 0.4 }));
        if (s.name === "top") win.position.set(along, 1.75, 0.005);
        else { win.position.set(0.005, 1.75, along); win.rotation.y = Math.PI / 2; }
        group.add(win);
      }
    }
  }
}

// layout 좌표(m, 좌상단 원점) → 월드 좌표. 장면 중심을 공간 중심에 맞춘다.
export function buildStore(layout, { floorImage } = {}) {
  const { width: W, height: H } = layout;
  const root = new THREE.Group();
  const inner = new THREE.Group();
  inner.position.set(-W / 2, 0, -H / 2);
  root.add(inner);

  const plinth = box(W + 1.6, 0.6, H + 1.6, [
    mat(PALETTE.plinth), mat(PALETTE.plinth), mat(PALETTE.plinthTop), mat(PALETTE.plinth), mat(PALETTE.plinth), mat(PALETTE.plinth),
  ], { cast: false });
  plinth.position.set(W / 2, -0.3, H / 2);
  inner.add(plinth);
  const shadow = contactShadow(W + 1.6, H + 1.6, { opacity: 0.38, spread: 1.25 });
  shadow.position.set(W / 2, -0.61, H / 2 + 0.6);
  inner.add(shadow);

  const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(W, H), roughness: 0.95 });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0.001, H / 2);
  floor.receiveShadow = true;
  floor.userData.isFloor = true;
  inner.add(floor);
  if (floorImage) {
    new THREE.TextureLoader().load(floorImage, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      floorMat.map = t;
      floorMat.needsUpdate = true;
    });
  }

  addWalls(inner, layout);

  const elements = new Map();
  const lights = { count: 0 };
  for (const e of layout.elements) {
    const g = buildElement(e, { lights });
    g.position.set(e.x, 0, e.y);
    g.rotation.y = -((e.rot || 0) * Math.PI) / 180;
    inner.add(g);
    elements.set(e.id, g);
  }

  const toWorld = (x, y, yUp = 0) => new THREE.Vector3(x - W / 2, yUp, y - H / 2);
  return { root, inner, floor, elements, toWorld, W, H };
}

export function addStudioLights(scene, span = 20) {
  const hemi = new THREE.HemisphereLight("#FFF8EE", "#CFC6B8", 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight("#FFF1DE", 1.9);
  sun.position.set(-span * 0.55, span * 1.1, span * 0.45);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = span * 0.85;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: span * 4 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  scene.add(sun);
  const fill = new THREE.DirectionalLight("#DDE3FF", 0.35);
  fill.position.set(span, span * 0.4, -span * 0.6);
  scene.add(fill);
  return { hemi, sun, fill };
}

// 공간 크기에 맞춰 3/4 시점 카메라 위치를 잡는다.
export function storeView(W, H, { fov = 30, aspect = 1.6 } = {}) {
  const diag = Math.hypot(W, H);
  const dist = (diag * 0.62) / Math.tan(((fov / 2) * Math.PI) / 180) / Math.min(1.2, Math.max(0.7, aspect / 1.6));
  const dir = new THREE.Vector3(0.62, 0.82, 1).normalize();
  return { position: dir.multiplyScalar(dist).toArray(), target: [0, 0.4, 0], distance: dist };
}
