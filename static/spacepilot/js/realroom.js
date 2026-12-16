// 구매자 · 매장 안 실사 방 — 벽과 바닥을 실사 사진으로 두르고 천장까지 닫은, 실제 높이의 가게 안.
// 가구·미션은 내부 구성 모형(buildStore)을 그대로 쓰고, 이 파일은 그 바깥 껍데기(벽·바닥·천장·조명)만 만든다.
// 사진은 데모용 생성 이미지다(roomdata.js). 실제로는 판매자가 올린 매장 사진·스캔이 이 자리에 들어간다.

import { THREE } from "./miniature.js";
import { ROOMS, ROOM_SHARED, ROOM_MEDIA } from "./roomdata.js";

export const CEIL = 4.2;          // 천장 높이(m) — 성수 창고형 매장
const RELIEF = 0.16;              // 안쪽 벽 진열이 벽에서 튀어나오는 최대 깊이(m)
const SEG_X = 128, SEG_Y = 72;

export const hasRealRoom = (p) => !!ROOMS[p.id];

// 깊이 사진으로 벽면을 방 안쪽으로 밀어낸다: 벽(가장 먼 면)은 그대로, 선반·가구는 앞으로.
function relief(img, geo) {
  const nx = SEG_X + 1, ny = SEG_Y + 1, c = document.createElement("canvas"); c.width = nx; c.height = ny;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, nx, ny);
  const px = g.getImageData(0, 0, nx, ny).data, d = new Float32Array(nx * ny);
  for (let i = 0; i < d.length; i++) d[i] = px[i * 4] / 255;
  // 깊이 사진의 잔물결을 눌러 선반·기둥의 곧은 선이 울렁거리지 않게 한다 (3×3 평균 두 번)
  for (let pass = 0; pass < 2; pass++) {
    const src = Float32Array.from(d);
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && xx < nx && yy >= 0 && yy < ny) { sum += src[yy * nx + xx]; n++; } }
      d[y * nx + x] = sum / n;
    }
  }
  const sorted = Float32Array.from(d).sort(), far = sorted[Math.floor(sorted.length * 0.22)], near = sorted[Math.floor(sorted.length * 0.985)];
  const span = Math.max(0.06, near - far), pos = geo.attributes.position;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    let t = Math.min(1, Math.max(0, (d[y * nx + x] - far) / span)); t = t * t * (3 - 2 * t);
    // 가장자리는 0으로 모아 옆 칸·기둥과 틈이 생기지 않게 한다
    const edge = Math.min(1, Math.min(x, nx - 1 - x) / 4, Math.min(y, ny - 1 - y) / 3);
    pos.setZ(y * nx + x, t * RELIEF * edge);
  }
  pos.needsUpdate = true; geo.computeVertexNormals();
}

const canvasTex = (w, h, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };

export function buildRealRoom(layout, p, { lite = false, renderer } = {}) {
  const spec = ROOMS[p.id], { width: W, height: H } = layout;
  const root = new THREE.Group(), trash = [];
  const keep = (o) => { trash.push(o); return o; };
  const aniso = Math.min(8, renderer?.capabilities.getMaxAnisotropy?.() || 1);
  const loader = new THREE.TextureLoader();
  const url = (name) => `${ROOM_MEDIA}${name}${lite ? "_m" : ""}.webp`;
  const photo = (name, onLoad) => loader.load(url(name), (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; keep(t); onLoad(t); });
  const basic = (o) => keep(new THREE.MeshBasicMaterial(o));
  const add = (mesh) => { root.add(mesh); return mesh; };

  // ── 벽: 사진 한 장이 벽 한 칸. 안쪽 벽은 두 칸(가게마다 다른 사진), 옆벽·앞 유리벽은 한 장씩 ──
  function wallBay(name, tone, w, x, z, ry, { flip = false, depth = false } = {}) {
    const seg = depth && !lite ? [SEG_X, SEG_Y] : [1, 1];
    const geo = keep(new THREE.PlaneGeometry(w, CEIL, ...seg));
    if (flip) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i)); }
    const m = basic({ color: new THREE.Color(tone || "#8d8377") });
    const mesh = add(new THREE.Mesh(geo, m)); mesh.position.set(x, CEIL / 2, z); mesh.rotation.y = ry;
    photo(name, (t) => { m.map = t; m.color.set(0xffffff); m.needsUpdate = true; });
    if (depth && !lite) { const img = new Image(); img.onload = () => relief(img, geo); img.src = `${ROOM_MEDIA}${name}_d.jpg`; }
    return mesh;
  }
  const [bayA, bayB] = spec.back;
  wallBay(bayA.src, bayA.tone, W / 2, -W / 4, -H / 2, 0, { depth: bayA.depth });
  wallBay(bayB.src, bayB.tone, W / 2, W / 4, -H / 2, 0, { depth: bayB.depth });
  const [sl, sr] = spec.sides.map((i) => ROOM_SHARED.sides[i % ROOM_SHARED.sides.length]);
  wallBay(sl.src, sl.tone, H, -W / 2, 0, Math.PI / 2);
  wallBay(sr.src, sr.tone, H, W / 2, 0, -Math.PI / 2, { flip: true });
  const fr = ROOM_SHARED.front;
  wallBay(fr.src, fr.tone, W / 2, W / 4, H / 2, Math.PI);
  wallBay(fr.src, fr.tone, W / 2, -W / 4, H / 2, Math.PI, { flip: true });

  // ── 콘크리트 기둥: 모서리와 벽 칸이 만나는 자리 (사진 이음매를 가린다) ──
  const concrete = keep(canvasTex(128, 512, (g, w, h) => {
    g.fillStyle = "#b3aca1"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? "60,54,48" : "236,230,220"},${0.03 + Math.random() * 0.05})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 5, 1 + Math.random() * 9); }
    g.strokeStyle = "rgba(70,62,54,0.22)"; g.lineWidth = 2; for (const y of [h * 0.3, h * 0.62]) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  }));
  const colMat = keep(new THREE.MeshStandardMaterial({ map: concrete, roughness: 0.95 })), colGeo = keep(new THREE.BoxGeometry(1, 1, 1));
  const column = (x, z, w = 0.44, d = 0.44, y0 = 0) => { const m = add(new THREE.Mesh(colGeo, colMat)); m.scale.set(w, CEIL - y0, d); m.position.set(x, y0 + (CEIL - y0) / 2, z); m.castShadow = y0 === 0; m.receiveShadow = true; };
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) column(sx * (W / 2 - 0.2), sz * (H / 2 - 0.2));
  column(0, -H / 2 + 0.16, 0.5, 0.36); column(0, H / 2 - 0.16, 0.5, 0.36);
  // 배치도에 있는 기둥(2.7m)은 천장까지 이어 붙인다
  for (const e of layout.elements) if (e.kind === "fixture" && Math.max(e.w, e.h) < 1.2) column(e.x - W / 2, e.y - H / 2, e.w, e.h, 2.69);

  // ── 천장: 어두운 노출 천장 + 보 + 조명 레일과 스폿 ──
  const ceilMat = basic({ color: 0x26221f, side: THREE.BackSide });
  const ceil = add(new THREE.Mesh(keep(new THREE.PlaneGeometry(W, H)), ceilMat)); ceil.rotation.x = -Math.PI / 2; ceil.position.y = CEIL;
  const beamMat = basic({ color: 0x1b1816 }), railMat = basic({ color: 0x0f0e0d });
  for (let i = 1; i < 5; i++) { const b = add(new THREE.Mesh(colGeo, beamMat)); b.scale.set(0.2, 0.34, H); b.position.set(-W / 2 + (W * i) / 5, CEIL - 0.17, 0); }
  const rails = [-H / 2 + 1.5, 0, H / 2 - 1.9], spots = [];
  for (const z of rails) {
    const r = add(new THREE.Mesh(colGeo, railMat)); r.scale.set(W - 1.2, 0.05, 0.07); r.position.set(0, CEIL - 0.42, z);
    const n = Math.max(4, Math.round(W / 1.9));
    for (let i = 0; i < n; i++) spots.push([-W / 2 + 1 + ((W - 2) * i) / (n - 1), z]);
  }
  const dummy = new THREE.Object3D();
  const inst = (geo, material, each) => { const m = add(new THREE.InstancedMesh(keep(geo), material, spots.length)); spots.forEach((s, i) => { each(dummy, s); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); }); m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; return m; };
  inst(new THREE.CylinderGeometry(0.055, 0.07, 0.2, 12), railMat, (o, [x, z]) => { o.position.set(x, CEIL - 0.55, z); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); });
  inst(new THREE.CircleGeometry(0.06, 14), basic({ color: 0xfff0d2 }), (o, [x, z]) => { o.position.set(x, CEIL - 0.652, z); o.rotation.set(Math.PI / 2, 0, 0); o.scale.set(1, 1, 1); });
  // 바닥에 떨어지는 스폿 빛
  const pool = keep(canvasTex(128, 128, (g, w) => { const k = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); k.addColorStop(0, "rgba(255, 226, 180, 0.5)"); k.addColorStop(0.5, "rgba(255, 220, 170, 0.16)"); k.addColorStop(1, "rgba(255, 220, 170, 0)"); g.fillStyle = k; g.fillRect(0, 0, w, w); }));
  const pools = inst(new THREE.PlaneGeometry(1, 1), basic({ map: pool, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 }), (o, [x, z]) => { o.position.set(x, 0.012, z); o.rotation.set(-Math.PI / 2, 0, 0); o.scale.set(2.5, 2.5, 1); });
  pools.renderOrder = 2;

  // ── 벽과 바닥이 만나는 자리의 그늘 ──
  const shade = keep(canvasTex(8, 64, (g, w, h) => { const k = g.createLinearGradient(0, 0, 0, h); k.addColorStop(0, "rgba(20, 16, 14, 0.5)"); k.addColorStop(1, "rgba(20, 16, 14, 0)"); g.fillStyle = k; g.fillRect(0, 0, w, h); }));
  const shadeMat = basic({ map: shade, transparent: true, depthWrite: false });
  for (const [len, x, z, ry] of [[W, 0, -H / 2 + 0.45, 0], [W, 0, H / 2 - 0.45, Math.PI], [H, -W / 2 + 0.45, 0, Math.PI / 2], [H, W / 2 - 0.45, 0, -Math.PI / 2]]) {
    const m = add(new THREE.Mesh(keep(new THREE.PlaneGeometry(len, 0.9)), shadeMat)); m.rotation.set(-Math.PI / 2, 0, ry); m.position.set(x, 0.008, z); m.renderOrder = 1;
  }

  // 바닥 사진을 내부 구성 모형의 바닥에 입힌다 (그림자를 받는 그 바닥 그대로)
  function applyFloor(floor) {
    const f = ROOM_SHARED.floors[spec.floor % ROOM_SHARED.floors.length];
    photo(f.src, (t) => {
      t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.repeat.set(W / f.size, H / f.size);
      floor.material.map = t; floor.material.color?.set(0xffffff); floor.material.roughness = f.rough ?? 0.6; floor.material.needsUpdate = true;
    });
  }

  return {
    root, applyFloor,
    dispose() { for (const o of trash) o.dispose?.(); },
  };
}
