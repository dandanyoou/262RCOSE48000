import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

// 혼잡도 히트맵을 캔버스 텍스처로 구워서 바닥(PlaneGeometry)에 입힌다 —
// 2D 히트맵의 색 로직을 그대로 재사용하면서 3D 장면 복잡도는 낮게 유지한다.
function densityColor(t) {
  t = Math.max(0, Math.min(1, t));
  if (t < 0.5) {
    const k = t / 0.5;
    return [Math.round(74 + (250 - 74) * k), Math.round(222 + (204 - 222) * k), Math.round(128 + (21 - 128) * k)];
  }
  const k = (t - 0.5) / 0.5;
  return [Math.round(250 + (220 - 250) * k), Math.round(204 + (38 - 204) * k), Math.round(21 + (38 - 21) * k)];
}

function buildFloorTexture(venueWidth, venueHeight, heatmap, maxDensity) {
  const px = 4; // 1 world unit = 4 texture px
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(2, Math.round(venueWidth * px));
  canvas.height = Math.max(2, Math.round(venueHeight * px));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f5f5f4";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const cellSize = heatmap.cell_size || 1;
  heatmap.cells.forEach((c) => {
    const [r, g, b] = densityColor(c.density / maxDensity);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.globalAlpha = 0.85;
    ctx.fillRect((c.x - cellSize / 2) * px, (c.y - cellSize / 2) * px, cellSize * px, cellSize * px);
  });
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function labelSprite(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(15,23,42,0.85)";
  ctx.font = "bold 28px -apple-system, sans-serif";
  const w = ctx.measureText(text).width;
  ctx.fillText(text, (256 - w) / 2, 42);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.4, 0.6, 1);
  return sprite;
}

export function render3DVenue(container, geometry, heatmap, opts) {
  opts = opts || {};
  const vw = geometry.venue_width, vh = geometry.venue_height;
  const width = container.clientWidth || 440;
  const height = opts.height || 360;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#eef2f7");

  const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 500);
  const diag = Math.sqrt(vw * vw + vh * vh);
  camera.position.set(vw * 0.5, diag * 0.75, vh * 1.3);

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  container.innerHTML = "";
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(vw / 2, 0, vh / 2);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49; // 바닥 아래로는 못 돌아가게

  scene.add(new THREE.AmbientLight(0xffffff, 0.75));
  const sun = new THREE.DirectionalLight(0xffffff, 0.9);
  sun.position.set(vw * 0.3, diag, vh * 0.8);
  scene.add(sun);

  const maxDensity = opts.maxDensity || Math.max(1, ...heatmap.cells.map((c) => c.density));
  const floorTex = buildFloorTexture(vw, vh, heatmap, maxDensity);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(vw, vh),
    new THREE.MeshStandardMaterial({ map: floorTex })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(vw / 2, 0, vh / 2);
  scene.add(floor);

  const boothMat = new THREE.MeshStandardMaterial({ color: 0x475569 });
  const boothHeight = Math.max(1, diag * 0.04);
  geometry.booths.forEach((b) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(b.w, boothHeight, b.h), boothMat);
    box.position.set(b.x + b.w / 2, boothHeight / 2, b.y + b.h / 2);
    scene.add(box);
    const label = labelSprite(b.name);
    label.position.set(b.x + b.w / 2, boothHeight + 0.5, b.y + b.h / 2);
    scene.add(label);
  });

  const marker = (pos, color, text) => {
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 16), new THREE.MeshStandardMaterial({ color }));
    cone.position.set(pos.x, 0.7, pos.y);
    scene.add(cone);
    const label = labelSprite(text);
    label.position.set(pos.x, 1.8, pos.y);
    scene.add(label);
  };
  marker(geometry.entrance, 0x2563eb, "입구");
  marker(geometry.exit, 0x16a34a, "출구");

  function animate() {
    controls.update();
    renderer.render(scene, camera);
    requestAnimationFrame(animate);
  }
  animate();

  return { renderer, scene, camera };
}
