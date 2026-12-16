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
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { reducedMotion } from "./ui.js";

export { THREE };

export const PALETTE = {
  floor: "#E6DDCF",
  floorLine: "#D6CCBC",
  wall: "#F8F4EC",
  wallTop: "#FFFFFF",
  plinth: "#8D867B",
  plinthTop: "#E7E1D7",
  oak: "#C6A27A",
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
  m.envMapIntensity = 0.42; // 환경광이 있는 장면(공간 모형)에서만 쓰인다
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
  scene.userData.renderer = renderer; // addStudioLights가 톤·환경광을 맞출 때 쓴다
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
// 건축 모형처럼 보이게: 모서리를 둥글린 가구, 콘크리트 바닥, 유리 쇼윈도, 낮은 받침.
const WALL_HIGH = 2.7, GLASS_TOP = 1.2, CURB = 0.14, WALL_T = 0.16;

// 모서리를 둥글린 상자. 반지름은 치수보다 커지지 않게 줄인다.
export function rbox(w, hgt, d, material, { r = 0.025, seg = 1, cast = true, receive = true } = {}) {
  const rr = Math.max(0.002, Math.min(r, w / 2 - 0.002, hgt / 2 - 0.002, d / 2 - 0.002));
  const m = new THREE.Mesh(rr > 0.004 ? new RoundedBoxGeometry(w, hgt, d, seg, rr) : new THREE.BoxGeometry(w, hgt, d), material);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}
const cyl = (r, hgt, material, { seg = 14, cast = true } = {}) => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, hgt, seg), material);
  m.castShadow = cast; m.receiveShadow = true;
  return m;
};

// 값이 좌표에만 달린 난수 — 다시 그려도 같은 무늬가 나온다.
const rnd = (a, b = 0) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

// 미장 콘크리트 바닥: 옅은 얼룩 + 1m 줄눈(축척을 읽는 단서로 남긴다).
function floorTexture(W, H) {
  const px = 48;
  const c = document.createElement("canvas");
  c.width = Math.round(W * px); c.height = Math.round(H * px);
  const ctx = c.getContext("2d");
  ctx.fillStyle = PALETTE.floor;
  ctx.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < W * H * 2.2; i++) {
    const x = rnd(i, 1) * c.width, y = rnd(i, 2) * c.height, r = (0.5 + rnd(i, 3) * 1.6) * px;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd(i, 4) > 0.5;
    g.addColorStop(0, dark ? "rgba(120,110,96,0.055)" : "rgba(255,255,255,0.075)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.strokeStyle = PALETTE.floorLine;
  ctx.lineWidth = 1;
  for (let x = 1; x < W; x++) { ctx.beginPath(); ctx.moveTo(x * px + 0.5, 0); ctx.lineTo(x * px + 0.5, c.height); ctx.stroke(); }
  for (let y = 1; y < H; y++) { ctx.beginPath(); ctx.moveTo(0, y * px + 0.5); ctx.lineTo(c.width, y * px + 0.5); ctx.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function textTexture(text, { bg, fg = "#fff", w = 256, h = 96, font = 600, radius = 0 } = {}) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const ctx = c.getContext("2d");
  if (bg) { ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(0, 0, w, h, radius); ctx.fill(); }
  ctx.fillStyle = fg;
  ctx.font = `${font} ${Math.round(h * 0.36)}px "Pretendard Variable", Pretendard, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 가구 밑에 까는 부드러운 그늘 — 바닥에 붙어 보이게 한다. 재질 하나를 모든 가구가 같이 쓴다.
let groundMat = null;
function groundShade(w, d) {
  if (!groundMat) {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(32, 32, 6, 32, 32, 32);
    g.addColorStop(0, "rgba(46,40,34,0.55)");
    g.addColorStop(0.6, "rgba(46,40,34,0.22)");
    g.addColorStop(1, "rgba(46,40,34,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64);
    groundMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
    matCache.set("__groundShade", groundMat);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.7, d + 0.7), groundMat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.006;
  m.renderOrder = 1;
  m.userData.noMerge = true;
  return m;
}

// ── 실사 재질: 매장 사진에서 만든 벽·바닥 사진을 모형에 입힌다 (구매자 쪽 '실사 방'과 같은 사진) ──
const REAL = { dir: "media/rooms/", floor: { src: "floor1", size: 2.8 }, walls: { top: "side1", left: "side3" }, aspect: 2048 / 873 };
const texLoader = new THREE.TextureLoader();
function photoTexture(name, onLoad) {
  const t = texLoader.load(`${REAL.dir}${name}${quality.tier === "low" ? "_m" : ""}.webp`, onLoad);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
// 원목 결: 가구 상판·선반에 입히는 옅은 나뭇결 (색은 재질 색과 곱해진다)
let grainTex = null;
function woodGrain() {
  if (grainTex) return grainTex;
  const c = document.createElement("canvas"); c.width = 256; c.height = 256;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 150; i++) {
    const y = rnd(i, 7) * 256, a = 0.03 + rnd(i, 8) * 0.07, wob = 2 + rnd(i, 9) * 5;
    ctx.strokeStyle = rnd(i, 10) > 0.4 ? `rgba(92,58,28,${a})` : `rgba(255,246,228,${a * 1.3})`;
    ctx.lineWidth = 0.6 + rnd(i, 11) * 1.8;
    ctx.beginPath();
    for (let x = 0; x <= 256; x += 16) { const yy = y + Math.sin(x * 0.02 + i) * wob; if (x) ctx.lineTo(x, yy); else ctx.moveTo(x, yy); }
    ctx.stroke();
  }
  grainTex = new THREE.CanvasTexture(c);
  grainTex.colorSpace = THREE.SRGBColorSpace; grainTex.wrapS = grainTex.wrapT = THREE.RepeatWrapping; grainTex.repeat.set(1.5, 1.5); grainTex.anisotropy = 4;
  return grainTex;
}
// 벽과 바닥이 만나는 곳의 그늘 — 사진 벽이 바닥에 붙어 보이게 한다
let wallShadeMat = null;
function wallShade(len, depth = 1.5) {
  if (!wallShadeMat) {
    const c = document.createElement("canvas"); c.width = 4; c.height = 64;
    const ctx = c.getContext("2d"), g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, "rgba(30,24,18,0.5)"); g.addColorStop(0.35, "rgba(30,24,18,0.16)"); g.addColorStop(1, "rgba(30,24,18,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, 4, 64);
    wallShadeMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, toneMapped: false });
    matCache.set("__wallShade", wallShadeMat);
  }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(len, depth), wallShadeMat);
  m.rotation.x = -Math.PI / 2; m.renderOrder = 1; m.userData.noMerge = true;
  return m;
}

const DOOR_COLORS = { entrance: PALETTE.accent, exit: PALETTE.sage };
// 진열 상품 색 — 채도를 낮춘 리넨·모래·세이지·슬레이트. 장난감 같은 원색을 피한다.
const PRODUCT_COLORS = ["#EDE6DA", "#D9CBB7", "#B9A894", "#A9B4A2", "#8E9AA8", "#C9B8AE", "#5B6068", "#E3D6BF"];
const METAL = () => mat("#4A4C52", { rough: 0.5, metal: 0.35 });
const OAK = () => { const m = mat(PALETTE.oak, { rough: 0.58 }); if (!m.map) { m.map = woodGrain(); m.needsUpdate = true; } return m; };
const product = (i) => mat(PRODUCT_COLORS[i % PRODUCT_COLORS.length], { rough: 0.9 });

// 접어 올린 옷 한 더미.
function foldedStack(g, x, y, z, w, d, seed) {
  const n = 2 + Math.floor(rnd(seed, 7) * 3);
  for (let k = 0; k < n; k++) {
    const p = rbox(w, 0.035, d, product(Math.floor(rnd(seed, k) * 8)), { r: 0.014 });
    p.position.set(x + (rnd(seed, k + 20) - 0.5) * 0.012, y + 0.0175 + k * 0.035, z + (rnd(seed, k + 40) - 0.5) * 0.012);
    g.add(p);
  }
}

function buildElement(e, { lights }) {
  const g = new THREE.Group();
  g.userData = { id: e.id, kind: e.kind };
  const { w, h } = e;
  const seed = e.x * 3.1 + e.y * 7.7;
  if (e.kind === "counter") {
    const kick = box(w - 0.08, 0.08, h - 0.08, mat("#2F3238", { rough: 0.8 }));
    kick.position.y = 0.04;
    const base = rbox(w, 0.8, h, mat(PALETTE.white, { rough: 0.78 }), { r: 0.04, seg: 2 });
    base.position.y = 0.48;
    const top = rbox(w + 0.06, 0.045, h + 0.06, OAK(), { r: 0.02 });
    top.position.y = 0.9;
    g.add(kick, base, top);
    const n = Math.max(2, Math.floor(w / 0.5));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * (w / n), z = (rnd(seed, i) - 0.5) * Math.min(0.3, h * 0.3);
      if (i % 3 === 1) {            // 병 두세 개
        for (let k = 0; k < 3; k++) {
          const ph = 0.13 + rnd(seed, i * 5 + k) * 0.09;
          const b = cyl(0.03, ph, product(i + k + 3), { seg: 12 });
          b.position.set(x + (k - 1) * 0.085, 0.925 + ph / 2, z + (k % 2) * 0.05);
          g.add(b);
        }
      } else {                      // 상자 진열
        const ph = 0.07 + rnd(seed, i + 9) * 0.12;
        const p = rbox(0.22, ph, 0.16, product(i), { r: 0.015 });
        p.position.set(x, 0.925 + ph / 2, z);
        p.rotation.y = (rnd(seed, i + 3) - 0.5) * 0.3;
        g.add(p);
      }
    }
  } else if (e.kind === "experience") {
    const rug = rbox(w, 0.03, h, mat("#D8CDBD", { rough: 1 }), { r: 0.012, cast: false });
    rug.position.y = 0.015;
    const tw = Math.min(w * 0.6, 2.2), td = Math.min(h * 0.45, 1.1);
    const table = rbox(tw, 0.05, td, OAK(), { r: 0.022 });
    table.position.y = 0.76;
    g.add(rug, table);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = cyl(0.022, 0.72, METAL(), { seg: 10 });
      leg.position.set(sx * (tw / 2 - 0.09), 0.375, sz * (td / 2 - 0.09));
      g.add(leg);
    }
    const stools = Math.max(4, Math.round(tw / 0.55) * 2);
    for (let i = 0; i < stools; i++) {
      const side = i % 2 ? 1 : -1;
      const k = Math.floor(i / 2), per = Math.ceil(stools / 2);
      const x = -tw / 2 + ((k + 0.5) * tw) / per, z = side * (td / 2 + 0.38);
      const seat = cyl(0.17, 0.05, mat("#EFE9DF", { rough: 0.85 }), { seg: 20 });
      seat.position.set(x, 0.47, z);
      const stem = cyl(0.02, 0.44, METAL(), { seg: 8 });
      stem.position.set(x, 0.23, z);
      const foot = cyl(0.13, 0.015, METAL(), { seg: 20 });
      foot.position.set(x, 0.035, z);
      g.add(seat, stem, foot);
    }
    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.24, 0.2, 24, 1, true), mat("#F4EEE4", { rough: 0.7, key: "lamp-shade" }));
    shade.material.side = THREE.DoubleSide;
    shade.position.y = 2.1; shade.castShadow = true;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 10), mat("#FFE9C4", { emissive: PALETTE.amber, emissiveIntensity: 1.5 }));
    bulb.position.y = 2.04;
    const cord = cyl(0.006, 0.55, mat(PALETTE.ink), { seg: 6, cast: false });
    cord.position.y = 2.47;
    g.add(shade, bulb, cord);
    if (lights.count < 4) {
      const pl = new THREE.PointLight(0xffc27a, 5, 5.5, 1.6);
      pl.position.y = 1.95;
      g.add(pl);
      lights.count++;
    }
  } else if (e.kind === "photo") {
    const r = Math.min(w, h) * 0.42;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 48), mat("#E7DACB", { rough: 1 }));
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(0, 0.012, h * 0.08);
    disc.receiveShadow = true;
    const panel = rbox(w, 2.3, 0.1, mat(PALETTE.rose, { rough: 0.95 }), { r: 0.04, seg: 2 });
    panel.position.set(0, 1.15, -h / 2 + 0.05);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.035, 12, 56), mat("#FFE6BD", { emissive: PALETTE.amber, emissiveIntensity: 1.6 }));
    ring.position.set(0, 1.35, -h / 2 + 0.13);
    const stand = cyl(0.015, 1.3, METAL(), { seg: 8 });
    stand.position.set(w * 0.3, 0.65, h * 0.25);
    const head = rbox(0.18, 0.12, 0.1, mat(PALETTE.ink), { r: 0.02 });
    head.position.set(w * 0.3, 1.34, h * 0.25);
    g.add(disc, panel, ring, stand, head);
  } else if (e.kind === "rack") {
    const long = Math.max(w, h), along = w >= h;   // 봉은 긴 쪽 방향
    const metal = METAL();
    for (const sgn of [-1, 1]) {
      const post = cyl(0.016, 1.55, metal, { seg: 10 });
      const foot = rbox(0.04, 0.025, Math.min(0.5, Math.min(w, h)), metal, { r: 0.01 });
      const off = sgn * (long / 2 - 0.05);
      post.position.set(along ? off : 0, 0.78, along ? 0 : off);
      foot.position.set(along ? off : 0, 0.0125, along ? 0 : off);
      if (!along) foot.rotation.y = Math.PI / 2;
      g.add(post, foot);
    }
    const bar = cyl(0.014, long, metal, { seg: 10 });
    bar.rotation.z = Math.PI / 2;
    if (!along) bar.rotation.y = Math.PI / 2;
    bar.position.y = 1.54;
    g.add(bar);
    // 옷: 어깨가 둥근 얇은 판. 길이·색을 조금씩 달리한다.
    const n = Math.max(3, Math.floor(long / 0.11));
    for (let i = 0; i < n; i++) {
      const t = -long / 2 + 0.14 + (i * (long - 0.28)) / Math.max(1, n - 1);
      const len = 0.62 + rnd(seed, i) * 0.42;
      const cloth = rbox(along ? 0.045 : 0.4, len, along ? 0.4 : 0.045, product(Math.floor(rnd(seed, i + 50) * 8)), { r: 0.02 });
      cloth.position.set(along ? t : 0, 1.47 - len / 2, along ? 0 : t);
      g.add(cloth);
    }
  } else if (e.kind === "table") {
    const top = rbox(w, 0.045, h, OAK(), { r: 0.02 });
    top.position.y = 0.72;
    g.add(top);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = cyl(0.02, 0.7, METAL(), { seg: 10 });
      leg.position.set(sx * (w / 2 - 0.08), 0.35, sz * (h / 2 - 0.08));
      g.add(leg);
    }
    const cols = Math.max(2, Math.floor(w / 0.42)), rws = Math.max(1, Math.floor(h / 0.42));
    for (let i = 0; i < cols; i++) for (let j = 0; j < rws; j++) {
      foldedStack(g, -w / 2 + (i + 0.5) * (w / cols), 0.7425, -h / 2 + (j + 0.5) * (h / rws), Math.min(0.28, (w / cols) * 0.74), Math.min(0.22, (h / rws) * 0.7), seed + i * 13 + j * 31);
    }
  } else if (e.kind === "shelf") {
    const height = 1.9;
    const along = w >= h, long = Math.max(w, h), depth = Math.min(w, h);
    const metal = METAL();
    // 가는 철제 프레임 + 원목 선반
    for (const sgn of [-1, 1]) for (const dz of [-1, 1]) {
      const post = cyl(0.014, height, metal, { seg: 8 });
      const a = sgn * (long / 2 - 0.02), b = dz * (depth / 2 - 0.02);
      post.position.set(along ? a : b, height / 2, along ? b : a);
      g.add(post);
    }
    for (let k = 0; k < 4; k++) {
      const y = 0.1 + k * 0.58;
      const board = rbox(along ? long : depth, 0.028, along ? depth : long, OAK(), { r: 0.01 });
      board.position.y = y;
      g.add(board);
      if (k === 3) continue;
      const n = Math.max(2, Math.floor(long / 0.3));
      for (let i = 0; i < n; i++) {
        const t = -long / 2 + (i + 0.5) * (long / n);
        const s2 = seed + i * 3 + k * 17;
        if (rnd(s2, 1) < 0.18) continue;                       // 군데군데 비워 둔다
        const ph = 0.14 + rnd(s2, 2) * 0.22;
        const pw = 0.14 + rnd(s2, 3) * 0.08;
        const p = rbox(along ? pw : depth * 0.62, ph, along ? depth * 0.62 : pw, product(Math.floor(rnd(s2, 4) * 8)), { r: 0.015 });
        p.position.set(along ? t : 0, y + 0.014 + ph / 2, along ? 0 : t);
        g.add(p);
      }
    }
  } else if (e.kind === "fixture") {
    const small = w * h < 1.2;
    const height = small ? WALL_HIGH : 2.35;
    const b = rbox(w, height, h, mat(small ? PALETTE.concrete : "#E6E0D6", { rough: 0.95 }), { r: small ? 0.02 : 0.03 });
    b.position.y = height / 2;
    g.add(b);
    if (!small) {
      const door = box(Math.min(0.9, w * 0.5), 2.0, 0.02, mat("#D3CBBE"), { cast: false });
      door.position.set(0, 1.0, h / 2 + 0.011);
      const knob = cyl(0.012, 0.14, METAL(), { seg: 8, cast: false });
      knob.position.set(Math.min(0.9, w * 0.5) / 2 - 0.09, 1.0, h / 2 + 0.03);
      g.add(door, knob);
    }
  } else if (e.kind === "entrance" || e.kind === "exit") {
    const color = DOOR_COLORS[e.kind];
    const matPlane = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.1), new THREE.MeshStandardMaterial({ map: textTexture(e.kind === "entrance" ? "입구  IN" : "출구  OUT", { bg: color, w: 512, h: 236, radius: 26 }), roughness: 1, transparent: true }));
    matPlane.rotation.x = -Math.PI / 2;
    matPlane.position.y = 0.015;
    matPlane.receiveShadow = true;
    matPlane.userData.doorMat = true;
    g.add(matPlane);
  }
  // 요소 하나를 재질별로 합쳐 그리기 횟수를 줄인다 (고를 때 쓰는 elementId는 그대로 남는다).
  if (g.children.length > 3) mergeStatic(g);
  if (e.kind !== "entrance" && e.kind !== "exit") g.add(groundShade(w, h));
  g.traverse((o) => { if (o.isMesh) o.userData.elementId = e.id; });
  return g;
}

// 창: 얇은 틀 + 십자 살 + 은은하게 밝은 유리. 벽 안쪽 면에 붙인다.
function windowUnit() {
  const g = new THREE.Group();
  const frame = mat("#6B675F", { rough: 0.6, metal: 0.2 });
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 1.36), mat("#EEF4F5", { emissive: "#D5E7EE", emissiveIntensity: 0.6, rough: 0.25 }));
  glass.position.z = 0.006;
  g.add(glass);
  for (const [x, y, ww, hh] of [[0, 0.7, 1.46, 0.05], [0, -0.7, 1.46, 0.05], [-0.705, 0, 0.05, 1.4], [0.705, 0, 0.05, 1.4], [0, 0, 0.026, 1.4], [0, 0, 1.4, 0.026]]) {
    const b = box(ww, hh, 0.03, frame, { cast: false });
    b.position.set(x, y, 0.016);
    g.add(b);
  }
  const sill = box(1.56, 0.03, 0.09, mat(PALETTE.white, { rough: 0.8 }), { cast: false });
  sill.position.set(0, -0.74, 0.045);
  g.add(sill);
  return g;
}

function addWalls(group, layout, { real = false } = {}) {
  const { width: W, height: H } = layout;
  const photoMats = {};
  const photoMat = (side) => (photoMats[side] ||= (() => { const t = photoTexture(REAL.walls[side]); t.wrapS = THREE.MirroredRepeatWrapping; const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.92 }); m.envMapIntensity = 0.25; return m; })());
  const doors = layout.elements.filter((e) => e.kind === "entrance" || e.kind === "exit");
  const wallMat = mat(PALETTE.wall, { rough: 0.94 });
  const capMat = mat(PALETTE.wallTop, { rough: 0.9 });
  const baseMat = mat("#DDD6CA", { rough: 0.9 });
  const railMat = mat("#8A857C", { rough: 0.6, metal: 0.2 });
  const glassMat = mat("#BFD9E2", { rough: 0.08, transparent: true, opacity: 0.26, key: "storefront-glass" });
  glassMat.depthWrite = false;
  const sides = [
    { name: "top", len: W, high: true, place: (a, b, hh) => [(a + b) / 2, hh / 2, -WALL_T / 2], size: (l, hh) => [l, hh, WALL_T] },
    { name: "left", len: H, high: true, place: (a, b, hh) => [-WALL_T / 2, hh / 2, (a + b) / 2], size: (l, hh) => [WALL_T, hh, l] },
    { name: "bottom", len: W, high: false, place: (a, b, hh) => [(a + b) / 2, hh / 2, H + WALL_T / 2], size: (l, hh) => [l, hh, WALL_T] },
    { name: "right", len: H, high: false, place: (a, b, hh) => [W + WALL_T / 2, hh / 2, (a + b) / 2], size: (l, hh) => [WALL_T, hh, l] },
  ];
  for (const s of sides) {
    const horiz = s.name === "top" || s.name === "bottom";
    const gaps = doors
      .filter((d) => {
        const dist = { top: d.y, bottom: H - d.y, left: d.x, right: W - d.x }[s.name];
        return dist < 1;
      })
      .map((d) => {
        const along = horiz ? d.x : d.y;
        const half = Math.max(d.w, d.h) / 2;
        return [along - half, along + half];
      })
      .sort((a, b) => a[0] - b[0]);
    let cur = -WALL_T;
    const segs = [];
    for (const [a, b] of gaps) { if (a > cur) segs.push([cur, a]); cur = Math.max(cur, b); }
    if (cur < s.len + WALL_T) segs.push([cur, s.len + WALL_T]);
    for (const [a, b] of segs) {
      if (s.high) {
        const [sx, sy, sz] = s.size(b - a, WALL_HIGH);
        const m = box(sx, sy, sz, wallMat);
        m.position.set(...s.place(a, b, WALL_HIGH));
        const cap = box(sx + 0.002, 0.02, sz + 0.002, capMat, { cast: false });
        cap.position.set(m.position.x, WALL_HIGH + 0.01, m.position.z);
        // 걸레받이: 안쪽 면에 얇게
        const skirt = box(horiz ? b - a : 0.016, 0.09, horiz ? 0.016 : b - a, baseMat, { cast: false });
        const mid = (a + b) / 2;
        skirt.position.set(horiz ? mid : 0.008, 0.045, horiz ? 0.008 : mid);
        group.add(m, cap, skirt);
        if (real) {
          // 안쪽 면에 실제 매장 벽 사진을 붙인다 (높이에 맞춰 한 장이 약 6.3m, 이음매는 거울 반복으로 숨긴다)
          const a0 = Math.max(0, a), b0 = Math.min(s.len, b), tile = WALL_HIGH * REAL.aspect;
          if (b0 - a0 > 0.05) {
            const geo = new THREE.PlaneGeometry(b0 - a0, WALL_HIGH), uv = geo.attributes.uv;
            const u0 = horiz ? a0 / tile : (s.len - a0) / tile, u1 = horiz ? b0 / tile : (s.len - b0) / tile;
            uv.setX(0, u0); uv.setX(2, u0); uv.setX(1, u1); uv.setX(3, u1);
            const face = new THREE.Mesh(geo, photoMat(s.name));
            face.receiveShadow = true; face.userData.noMerge = true;
            if (horiz) face.position.set((a0 + b0) / 2, WALL_HIGH / 2, 0.004);
            else { face.position.set(0.004, WALL_HIGH / 2, (a0 + b0) / 2); face.rotation.y = Math.PI / 2; }
            const shade = wallShade(b0 - a0);
            if (horiz) shade.position.set((a0 + b0) / 2, 0.008, 0.75);
            else { shade.rotation.z = Math.PI / 2; shade.position.set(0.75, 0.008, (a0 + b0) / 2); }
            group.add(face, shade);
          }
        }
      } else {
        // 앞쪽 두 면은 낮은 턱 + 유리 — 안이 들여다보이는 쇼윈도.
        const [cx, cy, cz] = s.size(b - a, CURB);
        const curb = box(cx, cy, cz, baseMat);
        curb.position.set(...s.place(a, b, CURB));
        const [gx, , gz] = s.size(b - a - 0.02, 1);
        const gh = GLASS_TOP - CURB;
        const pane = new THREE.Mesh(new THREE.BoxGeometry(horiz ? gx : 0.02, gh, horiz ? 0.02 : gz), glassMat);
        pane.position.set(curb.position.x, CURB + gh / 2, curb.position.z);
        pane.renderOrder = 3;
        pane.userData.noMerge = true;
        const rail = box(horiz ? cx : 0.03, 0.025, horiz ? 0.03 : cz, railMat, { cast: false });
        rail.position.set(curb.position.x, GLASS_TOP + 0.0125, curb.position.z);
        group.add(curb, pane, rail);
        // 유리 사이 세로 살 (끝과 2.4m 간격)
        const n = Math.max(1, Math.round((b - a) / 2.4));
        for (let i = 0; i <= n; i++) {
          const t = a + ((b - a) * i) / n;
          const post = box(0.025, gh, 0.025, railMat, { cast: false });
          post.position.set(horiz ? t : curb.position.x, CURB + gh / 2, horiz ? curb.position.z : t);
          group.add(post);
        }
      }
    }
    if (s.high && !real) {
      const n = Math.floor(s.len / 3.6);
      for (let i = 0; i < n; i++) {
        const along = ((i + 0.5) * s.len) / n;
        if (gaps.some(([a, b]) => along > a - 1 && along < b + 1)) continue;
        const win = windowUnit();
        if (s.name === "top") win.position.set(along, 1.7, 0);
        else { win.position.set(0, 1.7, along); win.rotation.y = Math.PI / 2; }
        group.add(win);
      }
    }
  }
}

// 빈 구석에 놓는 화분 — 가구와 겹치지 않을 때만.
function plant(seed) {
  const g = new THREE.Group();
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.14, 0.36, 20), mat("#E9E3D9", { rough: 0.85 }));
  pot.position.y = 0.18; pot.castShadow = true; pot.receiveShadow = true;
  const soil = cyl(0.17, 0.02, mat("#4A4038", { rough: 1 }), { seg: 20, cast: false });
  soil.position.y = 0.35;
  g.add(pot, soil);
  const leafA = mat("#6F8F76", { rough: 0.9 }), leafB = mat("#86A58B", { rough: 0.9 });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + rnd(seed, i), r = 0.1 + rnd(seed, i + 9) * 0.16;
    const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.15 + rnd(seed, i + 3) * 0.09, 12, 9), i % 2 ? leafA : leafB);
    leaf.scale.set(0.8, 1.25, 0.8);
    leaf.position.set(Math.cos(a) * r, 0.62 + rnd(seed, i + 5) * 0.62, Math.sin(a) * r);
    leaf.castShadow = true;
    g.add(leaf);
  }
  const trunk = cyl(0.018, 0.5, mat("#6B5B4B", { rough: 0.9 }), { seg: 6 });
  trunk.position.y = 0.58;
  g.add(trunk);
  mergeStatic(g);
  g.add(groundShade(0.3, 0.3));
  return g;
}

// layout 좌표(m, 좌상단 원점) → 월드 좌표. 장면 중심을 공간 중심에 맞춘다.
// bare: 받침·낮은 벽·화분 없이 바닥과 가구만 (실사 방 껍데기 안에 넣을 때)
export function buildStore(layout, { floorImage, bare = false, look = "real" } = {}) {
  const real = look === "real" && !bare; // 실사: 바닥·벽에 매장 사진을 입힌다. "model"이면 예전의 흰 모형
  const { width: W, height: H } = layout;
  const root = new THREE.Group();
  const inner = new THREE.Group();
  inner.position.set(-W / 2, 0, -H / 2);
  root.add(inner);

  // 받침: 밝은 석재 판 + 아래로 살짝 들어간 어두운 띠 (떠 있는 모형처럼 보인다)
  const slab = rbox(W + 1.2, 0.2, H + 1.2, mat(PALETTE.plinthTop, { rough: 0.9 }), { r: 0.05, seg: 2, cast: false });
  slab.position.set(W / 2, -0.1, H / 2);
  const reveal = box(W + 0.9, 0.1, H + 0.9, mat(PALETTE.plinth, { rough: 0.9 }), { cast: false, receive: false });
  reveal.position.set(W / 2, -0.25, H / 2);
  const shadow = contactShadow(W + 1.2, H + 1.2, { opacity: 0.3, spread: 1.3 });
  shadow.position.set(W / 2, -0.31, H / 2 + 0.5);
  if (!bare) inner.add(slab, reveal, shadow);

  const floorMat = new THREE.MeshStandardMaterial({ map: floorTexture(W, H), roughness: 0.78 });
  floorMat.envMapIntensity = 0.5;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(W / 2, 0.001, H / 2);
  floor.receiveShadow = true;
  floor.userData.isFloor = true;
  inner.add(floor);
  if (real && !floorImage) {
    const t = photoTexture(REAL.floor.src, () => { floorMat.map = t; floorMat.roughness = 0.62; floorMat.needsUpdate = true; });
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(W / REAL.floor.size, H / REAL.floor.size);
  }
  if (floorImage) {
    new THREE.TextureLoader().load(floorImage, (t) => {
      t.colorSpace = THREE.SRGBColorSpace;
      floorMat.map = t;
      floorMat.needsUpdate = true;
    });
  }

  if (!bare) addWalls(inner, layout, { real });

  const elements = new Map();
  const lights = { count: 0 };
  for (const e of layout.elements) {
    const g = buildElement(e, { lights });
    g.position.set(e.x, 0, e.y);
    g.rotation.y = -((e.rot || 0) * Math.PI) / 180;
    inner.add(g);
    elements.set(e.id, g);
  }

  // 높은 벽 쪽 구석 가운데 비어 있는 곳에 화분을 하나씩 둔다.
  const reach = (e) => Math.hypot(e.w, e.h) / 2 + 0.55;
  for (const [cx, cy, i] of [[0.55, 0.55, 0], [W - 0.6, 0.55, 1], [0.55, H - 0.6, 2]]) {
    if (bare || W < 5 || H < 5) break;
    if (layout.elements.some((e) => Math.hypot(e.x - cx, e.y - cy) < reach(e))) continue;
    const p = plant(W * 1.3 + i * 5.1);
    p.position.set(cx, 0, cy);
    inner.add(p);
  }

  const toWorld = (x, y, yUp = 0) => new THREE.Vector3(x - W / 2, yUp, y - H / 2);
  return { root, inner, floor, elements, toWorld, W, H };
}

let roomEnv = null; // 렌더러마다 다시 굽는다 (WebGL 컨텍스트가 다르면 텍스처를 같이 못 쓴다)
// look "store": 공간 모형용 — 부드러운 실내 반사광 + 필름 톤. look "city": 미니어처 도시가 쓰던 기존 조명 그대로.
export function addStudioLights(scene, span = 20, { look = "store" } = {}) {
  const store = look === "store";
  const hemi = new THREE.HemisphereLight("#FFF6E8", store ? "#D8CDBB" : "#CFC6B8", store ? 0.8 : 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(store ? "#FFEBD0" : "#FFF1DE", store ? 1.75 : 1.9);
  sun.position.set(-span * 0.55, span * 1.1, span * 0.45);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = span * 0.85;
  Object.assign(sun.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 1, far: span * 4 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 4;
  scene.add(sun);
  const fill = new THREE.DirectionalLight("#DDE3FF", store ? 0.3 : 0.35);
  fill.position.set(span, span * 0.4, -span * 0.6);
  scene.add(fill);
  const renderer = scene.userData.renderer;
  if (store && renderer) {
    renderer.toneMapping = THREE.LinearToneMapping; // 히트맵·브랜드 색이 토큰 그대로 보이게 필름 톤은 쓰지 않는다
    renderer.toneMappingExposure = 1.0;
    try {
      const key = renderer.id ?? renderer;
      if (!roomEnv || roomEnv.key !== key) {
        const pmrem = new THREE.PMREMGenerator(renderer);
        roomEnv = { key, tex: pmrem.fromScene(new RoomEnvironment(), 0.04).texture };
        pmrem.dispose();
      }
      scene.environment = roomEnv.tex;
    } catch { /* 환경광 없이도 그린다 */ }
  }
  return { hemi, sun, fill };
}

// 공간 크기에 맞춰 3/4 시점 카메라 위치를 잡는다.
// fit < 1이면 더 가까이: 좌우로 넓고 낮은 카드에서는 모형이 작게 잡혀서 당겨 쓴다.
export function storeView(W, H, { fov = 30, aspect = 1.6, fit = 1 } = {}) {
  const diag = Math.hypot(W, H);
  const dist = ((diag * 0.62) / Math.tan(((fov / 2) * Math.PI) / 180) / Math.min(1.2, Math.max(0.7, aspect / 1.6))) * fit;
  const dir = new THREE.Vector3(0.62, 0.82, 1).normalize();
  return { position: dir.multiplyScalar(dist).toArray(), target: [0, 0.4, 0], distance: dist };
}
