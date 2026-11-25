// 시뮬레이션 결과를 3D 공간 모형 위에 얹는 레이어 — 대시보드와 배치 비교가 같이 쓴다.
// 결과 구조는 sim.js의 simulate() 반환값.

import { THREE } from "./miniature.js";
import { heatAt, levelOf, LEVELS } from "./sim.js";
import { PERSONAS } from "./data.js";

// 히트맵 색 — CSS --heat-1..4와 같은 값. 0명/㎡은 투명.
const STOPS = [
  [0, [185, 220, 207], 0],
  [0.4, [185, 220, 207], 0.55],
  [1.1, [233, 210, 124], 0.7],
  [2.0, [228, 143, 91], 0.78],
  [3.2, [184, 64, 94], 0.85],
];
export function heatRGBA(d) {
  if (d <= 0) return [0, 0, 0, 0];
  for (let i = 1; i < STOPS.length; i++) {
    if (d <= STOPS[i][0]) {
      const [d0, c0, a0] = STOPS[i - 1], [d1, c1, a1] = STOPS[i];
      const k = (d - d0) / (d1 - d0);
      return [0, 1, 2].map((j) => c0[j] + (c1[j] - c0[j]) * k).concat(a0 + (a1 - a0) * k);
    }
  }
  const last = STOPS.at(-1);
  return [...last[1], last[2]];
}

export const LEVEL_CSS = Object.fromEntries(LEVELS.map((l) => [l.key, `level-${l.key}`]));

// 최근 15초(기록 8프레임) 평균 밀도 — 순간값은 칸 사이를 오가며 깜빡여서 읽기 어렵다.
export function smoothedHeat(result, frame, window = 8) {
  const n = result.heat.w * result.heat.h;
  const out = new Float32Array(n);
  const f0 = Math.max(0, frame - window + 1);
  for (let f = f0; f <= frame; f++) {
    const hm = heatAt(result, f);
    for (let i = 0; i < n; i++) out[i] += hm[i];
  }
  const k = 1 / (frame - f0 + 1);
  for (let i = 0; i < n; i++) out[i] *= k / (result.heat.cell * result.heat.cell);
  return out;
}

export function createHeatOverlay(model, result) {
  const { w, h } = result.heat;
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(w * result.heat.cell, h * result.heat.cell),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.95 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.copy(model.toWorld((w * result.heat.cell) / 2, (h * result.heat.cell) / 2, 0.03));
  mesh.renderOrder = 2;
  model.root.add(mesh);
  let last = -1;
  return {
    mesh,
    update(frame) {
      frame = Math.max(0, Math.min(result.frames - 1, Math.round(frame)));
      if (frame === last) return;
      last = frame;
      const d = smoothedHeat(result, frame);
      for (let i = 0; i < d.length; i++) {
        const [r, g, b, a] = heatRGBA(d[i]);
        img.data.set([r, g, b, Math.round(a * 255)], i * 4);
      }
      ctx.putImageData(img, 0, 0);
      tex.needsUpdate = true;
    },
    set visible(v) { mesh.visible = v; },
    dispose() { model.root.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); tex.dispose(); },
  };
}

// 방문자: 분리된 팔다리와 이동 방향에 맞춘 보행. 유형별 옷 색과 대기 표시는 유지한다.
export function createVisitors(model, result) {
  const max = Math.max(1, result.agents.length);
  const material = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
  const part = (geometry, mat, capacity = max) => {
    const mesh = new THREE.InstancedMesh(geometry, mat, capacity);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    model.root.add(mesh);
    return mesh;
  };
  const body = part(new THREE.CapsuleGeometry(0.14, 0.30, 4, 10), material("#FFFFFF"));
  const head = part(new THREE.SphereGeometry(0.12, 12, 8), material("#E8C9AC"));
  const arms = part(new THREE.CapsuleGeometry(0.045, 0.34, 3, 8), material("#FFFFFF"), max * 2);
  const hands = part(new THREE.SphereGeometry(0.047, 8, 6), material("#E8C9AC"), max * 2);
  const legs = part(new THREE.CapsuleGeometry(0.06, 0.36, 3, 8), material("#414954"), max * 2);
  const shoes = part(new THREE.BoxGeometry(0.12, 0.085, 0.21), material("#33363D"), max * 2);
  const mark = part(new THREE.OctahedronGeometry(0.09), new THREE.MeshStandardMaterial({ color: "#E8A447", emissive: "#E8A447", emissiveIntensity: 0.6 }));
  const meshes = [body, head, arms, hands, legs, shoes, mark];
  const colors = Object.fromEntries(Object.entries(PERSONAS).map(([k, p]) => [k, new THREE.Color(p.color)]));
  const dummy = new THREE.Object3D();
  const off = model.toWorld(0, 0, 0);
  const headings = new Float32Array(result.agents.length);
  // 누적 이동 거리로 걸음을 맞춰 정지 중에는 발을 구르지 않는다.
  const distances = result.agents.map((a) => {
    const d = new Float32Array(a.states.length);
    for (let i = 1; i < d.length; i++) d[i] = d[i - 1] + Math.hypot(a.track[i * 2] - a.track[(i - 1) * 2], a.track[i * 2 + 1] - a.track[(i - 1) * 2 + 1]);
    return d;
  });
  return {
    update(t) {
      const fr = t / result.rec;
      let n = 0, q = 0;
      result.agents.forEach((a, agentIndex) => {
        const len = a.states.length, local = fr - a.spawnFrame;
        if (local < 0 || local > len - 1 || len === 0) return;
        const i = Math.floor(local), k = local - i, j = Math.min(len - 1, i + 1);
        const dx = a.track[j * 2] - a.track[i * 2];
        const dz = a.track[j * 2 + 1] - a.track[i * 2 + 1];
        const x = a.track[i * 2] + dx * k + off.x;
        const z = a.track[i * 2 + 1] + dz * k + off.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 0.015) headings[agentIndex] = Math.atan2(dx, dz);
        const heading = headings[agentIndex], sin = Math.sin(heading), cos = Math.cos(heading);
        const speed = distance / result.rec;
        const stride = Math.min(1, speed / 0.65);
        const phase = (distances[agentIndex][i] + distance * k) * Math.PI * 2 / 0.95 + agentIndex * 1.7;
        const swing = Math.sin(phase) * 0.52 * stride;
        const bob = Math.abs(Math.sin(phase)) * 0.025 * stride;
        const place = (mesh, index, lx, height, lz = 0, tilt = 0) => {
          dummy.position.set(x + lx * cos + lz * sin, height, z - lx * sin + lz * cos);
          dummy.rotation.set(0, heading, 0);
          dummy.rotateX(tilt);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
        };
        place(body, n, 0, 0.84 + bob);
        body.setColorAt(n, colors[a.persona]);
        place(head, n, 0, 1.23 + bob);
        for (let side = 0; side < 2; side++) {
          const sign = side === 0 ? -1 : 1, index = n * 2 + side;
          const legAngle = swing * sign, armAngle = -legAngle * 0.8;
          // 어깨와 골반을 중심으로 회전시켜 팔다리 연결을 유지한다.
          place(legs, index, sign * 0.085, 0.51 + bob - Math.cos(legAngle) * 0.22, -Math.sin(legAngle) * 0.22, legAngle);
          place(shoes, index, sign * 0.085, 0.51 + bob - Math.cos(legAngle) * 0.44, -Math.sin(legAngle) * 0.44 + 0.035, legAngle * 0.35);
          place(arms, index, sign * 0.195, 1.01 + bob - Math.cos(armAngle) * 0.19, -Math.sin(armAngle) * 0.19, armAngle);
          arms.setColorAt(index, colors[a.persona]);
          place(hands, index, sign * 0.195, 1.01 + bob - Math.cos(armAngle) * 0.40, -Math.sin(armAngle) * 0.40);
        }
        if (a.states[i] === 1) place(mark, q++, 0, 1.57 + bob);
        n++;
      });
      for (const mesh of meshes) {
        mesh.count = mesh === mark ? q : [arms, hands, legs, shoes].includes(mesh) ? n * 2 : n;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      return { visible: n, queued: q };
    },
    set visible(v) { for (const mesh of meshes) mesh.visible = v; },
    dispose() { for (const mesh of meshes) { model.root.remove(mesh); mesh.geometry.dispose(); mesh.material.dispose(); } },
  };
}

// 특정 시점의 지표 — 화면의 숫자와 3D 장면이 같은 시간 기준을 쓰도록 한 곳에서 계산한다.
export function metricsAt(result, frame) {
  frame = Math.max(0, Math.min(result.frames - 1, Math.round(frame)));
  const d = smoothedHeat(result, frame);
  let peak = 0, peakIdx = 0;
  d.forEach((v, i) => { if (v > peak) { peak = v; peakIdx = i; } });
  const zones = result.zones.map((z) => {
    const v = z.visits[frame];
    return { id: z.id, label: z.label, kind: z.kind, x: z.x, y: z.y, occ: z.occ[frame], queue: z.queue[frame], visits: v, avgDwell: v ? z.dwell[frame] / v : 0, abandons: z.abandon[frame], cap: z.cap };
  });
  return {
    frame,
    inside: result.inside[frame],
    outside: result.outside[frame],
    peak, peakAt: [(peakIdx % result.heat.w) + 0.5, Math.floor(peakIdx / result.heat.w) + 0.5],
    level: levelOf(peak),
    zones,
    queued: zones.reduce((s, z) => s + z.queue, 0),
  };
}

export { levelOf, LEVELS };
