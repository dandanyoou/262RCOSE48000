// 구매자 · 매장 안 걸어 다니기 — 내부 구성 모형(buildStore) 안에서 캐릭터를 방향키로 움직이며 미션을 한다.
// 배치·미션은 내부 구성(interiors.js)·미션(missions.js)과 같은 데이터라, 여기서 인증하면 상세 패널에도 바로 반영된다.
// 연결 지점: 현장에서는 구역의 QR·AR 마커 스캔이 인증이다. 여기서는 가까이 가서 누르면 인증된다(데모).

import { THREE, createStage, buildStore, addStudioLights, mat, box, rbox, PALETTE, quality } from "./miniature.js";
import { hasRealRoom, buildRealRoom, CEIL } from "./realroom.js";
import { h, icon, toast, reducedMotion } from "./ui.js";
import { on } from "./store.js";
import { popupInterior } from "./interiors.js";
import { popupEvent, missionsDone, markMission } from "./missions.js";

const R = 0.28;          // 캐릭터 반지름(m)
const SPEED = 3.3;       // 걷는 속도(m/s)
const REACH = 1.35;      // 이 거리 안이면 인증할 수 있다
const REVEAL = 1.9;      // 숨은 미션은 이만큼 가까이 가야 표시가 뜬다
const MOVE_KEYS = { ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };

// 구역 윗면 높이 — 미션 소품을 그 위에 올린다.
const topOf = (e) => (e.kind === "counter" ? 0.91 : e.kind === "experience" ? 0.79 : e.kind === "table" ? 0.75 : e.kind === "photo" ? 0 : 0.05);

// 부딪히는 상자 목록. 좌표는 배치도 기준(m), 각 상자는 구역 중심·회전 기준의 로컬 좌표.
function obstaclesOf(layout) {
  const out = [];
  for (const e of layout.elements) {
    const rot = ((e.rot || 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
    const add = (lx, ly, hw, hh) => out.push({ x: e.x + lx * c - ly * s, y: e.y + lx * s + ly * c, c, s, hw, hh });
    if (e.kind === "entrance" || e.kind === "exit") continue;
    if (e.kind === "photo") add(0, -e.h / 2 + 0.06, e.w / 2, 0.1);                       // 포토존은 뒤 패널만 막힌다 (안에 설 수 있다)
    else if (e.kind === "experience") { const tw = Math.min(e.w * 0.6, 2.2), td = Math.min(e.h * 0.45, 1.1); add(0, 0, tw / 2 + 0.08, td / 2 + 0.56); } // 테이블 + 의자
    else add(0, 0, Math.max(e.w / 2, 0.2) + 0.04, Math.max(e.h / 2, 0.2) + 0.04);
  }
  return out;
}

// 점을 상자 밖으로 밀어낸다.
function pushOut(pos, o) {
  const dx = pos.x - o.x, dy = pos.y - o.y;
  const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
  const cx = Math.max(-o.hw, Math.min(o.hw, lx)), cy = Math.max(-o.hh, Math.min(o.hh, ly));
  let nx = lx - cx, ny = ly - cy;
  const d = Math.hypot(nx, ny);
  if (d >= R) return;
  let ox, oy;
  if (d > 1e-5) { const k = R / d; ox = cx + nx * k; oy = cy + ny * k; }
  else if (o.hw - Math.abs(lx) < o.hh - Math.abs(ly)) { ox = Math.sign(lx || 1) * (o.hw + R); oy = ly; }  // 안에 들어와 있으면 가까운 변으로
  else { ox = lx; oy = Math.sign(ly || 1) * (o.hh + R); }
  pos.x = o.x + ox * o.c - oy * o.s;
  pos.y = o.y + ox * o.s + oy * o.c;
}

// 점에서 구역(바닥 면적)까지의 거리. 안에 있으면 0.
function distToElement(pos, e) {
  const rot = ((e.rot || 0) * Math.PI) / 180, c = Math.cos(rot), s = Math.sin(rot);
  const dx = pos.x - e.x, dy = pos.y - e.y;
  const lx = dx * c + dy * s, ly = -dx * s + dy * c;
  return Math.hypot(Math.max(0, Math.abs(lx) - e.w / 2), Math.max(0, Math.abs(ly) - e.h / 2));
}

// 둥근 실루엣의 캐릭터 — 판매자 화면의 방문자 피규어와 같은 계열. 팔·다리는 어깨·엉덩이를 축으로 흔든다.
function buildAvatar(color) {
  const g = new THREE.Group();
  const tone = new THREE.Color(color);
  const shirt = mat("#" + tone.getHexString(), { rough: 0.78 });
  const light = mat("#" + tone.clone().lerp(new THREE.Color("#F6EFE4"), 0.7).getHexString(), { rough: 0.85 });
  const dark = mat(PALETTE.ink, { rough: 0.8 });
  const solid = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; return o; };
  const limb = (r, len, m, x, y) => { const pivot = new THREE.Group(); pivot.position.set(x, y, 0); pivot.add(solid(new THREE.CapsuleGeometry(r, len - r * 2, 4, 12), m, 0, -len / 2, 0)); g.add(pivot); return pivot; };
  const legL = limb(0.085, 0.66, dark, -0.1, 0.68), legR = limb(0.085, 0.66, dark, 0.1, 0.68);
  const torso = solid(new THREE.CapsuleGeometry(0.2, 0.3, 6, 18), shirt, 0, 0.97, 0);
  torso.scale.set(1, 1, 0.74);
  const armL = limb(0.062, 0.56, shirt, -0.27, 1.2), armR = limb(0.062, 0.56, shirt, 0.27, 1.2);
  const head = solid(new THREE.SphereGeometry(0.19, 24, 18), light, 0, 1.5, 0);
  // 모자: 어느 쪽을 보는지 챙으로 알 수 있다
  const cap = solid(new THREE.SphereGeometry(0.198, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.5), dark, 0, 1.52, 0);
  const brim = solid(new THREE.CylinderGeometry(0.15, 0.15, 0.022, 20), dark, 0, 1.53, 0.15);
  brim.scale.set(1, 1, 0.8);
  const pack = rbox(0.26, 0.3, 0.11, mat(PALETTE.amber, { rough: 0.8 }), { r: 0.045, seg: 2 });
  pack.position.set(0, 1.0, -0.19);
  g.add(torso, head, cap, brim, pack);
  return { root: g, legL, legR, armL, armR };
}

// 숨은 미션 소품: 캐릭터 미션이면 작은 곰, 아니면 세워 둔 카드.
function buildHiddenProp(m) {
  const g = new THREE.Group();
  if (/캐릭터/.test(m.title)) {
    const fur = mat("#C89B6C", { rough: 0.95 }), dark = mat(PALETTE.ink);
    const ball = (r, m2, x, y, z) => { const b = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), m2); b.position.set(x, y, z); b.castShadow = true; g.add(b); return b; };
    ball(0.12, fur, 0, 0.12, 0).scale.set(1, 1.05, 0.9);
    ball(0.1, fur, 0, 0.3, 0);
    ball(0.04, fur, -0.08, 0.39, 0); ball(0.04, fur, 0.08, 0.39, 0);
    ball(0.035, mat("#EAD3B4", { rough: 0.95 }), 0, 0.28, 0.085);
    ball(0.014, dark, -0.04, 0.33, 0.085); ball(0.014, dark, 0.04, 0.33, 0.085);
  } else {
    const card = box(0.2, 0.28, 0.02, mat("#FFF6E2", { rough: 0.8, emissive: PALETTE.amber, emissiveIntensity: 0.25 }));
    card.position.y = 0.16; card.rotation.x = -0.2;
    const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), mat(PALETTE.amber, { emissive: PALETTE.amber, emissiveIntensity: 0.9 }));
    star.position.set(0, 0.18, 0.03);
    g.add(card, star);
  }
  return g;
}

export function createStoreGame(host, p, { onExit, color = PALETTE.accent } = {}) {
  const layout = popupInterior(p);
  const event = popupEvent(p, layout);
  const missions = event?.missions || [];
  const missionOf = new Map(missions.map((m) => [m.id, m]));
  const { width: W, height: H } = layout;
  const obstacles = obstaclesOf(layout);
  // 실사 방: 벽·바닥 사진이 준비된 가게는 천장까지 닫힌 실제 높이의 방 안에서 눈높이로 걷는다. 없으면 기존 모형 그대로.
  const real = hasRealRoom(p);

  // ── 화면 ──
  const stageEl = h("div", { class: "sg-stage" });
  const exitBtn = h("button", { type: "button", class: "sg-exit", "aria-label": "매장에서 나가기" }, icon("chevron-left", 16), "나가기");
  const hud = h("div", { class: "wk-hud sg-hud", role: "status" });
  const prompt = h("div", { class: "sg-prompt", hidden: true });
  const keys = h("div", { class: "sg-keys", "aria-hidden": "true" },
    h("kbd", {}, "←"), h("kbd", {}, "↑"), h("kbd", {}, "↓"), h("kbd", {}, "→"), h("span", {}, "이동"),
    h("kbd", {}, "Space"), h("span", {}, "점프"), h("kbd", {}, "E"), h("span", {}, "인증"), h("span", {}, "드래그로 둘러보기"));
  const focusNote = h("div", { class: "sg-focus", hidden: true }, "화면을 누르면 방향키로 움직여요");
  const flash = h("div", { class: "sg-flash", "aria-hidden": "true" });
  const root = h("div", { class: `sg${real ? " is-real" : ""}`, tabindex: "0", role: "application", "aria-label": `${p.name} 매장 안. 방향키로 걸어 다니고, 미션 구역에 가까이 가서 E 키나 클릭으로 인증해요.` },
    stageEl,
    h("div", { class: "sg-top" }, exitBtn, h("div", { class: "sg-cap" }, h("b", {}, p.name), h("span", {}, "매장 안 · 걸어 다니며 미션하기"))),
    hud, prompt, keys, focusNote, flash);
  host.replaceChildren(root);

  // ── 장면 ──
  const start = (() => {
    const ent = layout.elements.find((e) => e.kind === "entrance");
    const x = ent ? ent.x : W / 2, y = ent ? ent.y : H - 1;
    return { x: Math.max(0.9, Math.min(W - 0.9, x)), y: Math.max(0.9, Math.min(H - (real ? 3.7 : 0.9), y)) };
  })();
  const pos = { ...start };
  const world = (x, y, up = 0) => new THREE.Vector3(x - W / 2, up, y - H / 2);
  const EYE = real ? 1.3 : 1.05;
  const head0 = world(pos.x, pos.y, EYE);
  const D = real ? 4.3 : 8.4, POLAR = real ? 1.3 : 0.98, AZ = real ? 0.1 : 0.42;
  const stage = createStage(stageEl, {
    fov: real ? 58 : 38, target: head0.toArray(),
    position: [head0.x + D * Math.sin(POLAR) * Math.sin(AZ), head0.y + D * Math.cos(POLAR), head0.z + D * Math.sin(POLAR) * Math.cos(AZ)],
    minDistance: real ? 0.6 : 4, maxDistance: 12, minPolar: real ? 0.95 : 0.45, maxPolar: real ? 1.52 : 1.3, shadows: true,
  });
  if (real) stage.controls.enableZoom = false; // 거리는 벽에 닿지 않게 아래에서 직접 맞춘다
  else {
    // 높은 벽(위·왼쪽) 뒤로 시점이 넘어가지 않게 낮은 벽 쪽에서만 돌려 본다.
    stage.controls.minAzimuthAngle = 0;
    stage.controls.maxAzimuthAngle = Math.PI / 2;
  }
  const lights = addStudioLights(stage.scene, Math.max(W, H) * 1.1);
  lights.sun.shadow.mapSize.set(1024, 1024);
  const model = buildStore(layout, { bare: real });
  stage.scene.add(model.root);
  let room = null;
  if (real) {
    room = buildRealRoom(layout, p, { lite: quality.tier === "low", renderer: stage.renderer });
    stage.scene.add(room.root); room.applyFloor(model.floor);
    // 실내 조명: 천장 스폿처럼 위에서 따뜻하게, 전체는 조금 어둡게
    lights.sun.position.set(-2.5, 11, 3.5); lights.sun.intensity = 1.15; lights.sun.color.set("#FFE3BC");
    lights.hemi.intensity = 0.7; lights.fill.intensity = 0.2;
  }

  const avatar = buildAvatar(color);
  avatar.root.position.copy(world(pos.x, pos.y));
  avatar.root.rotation.y = Math.PI; // 입구에서 안쪽을 본다
  stage.scene.add(avatar.root);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 32), new THREE.MeshBasicMaterial({ color: PALETTE.accent, transparent: true, opacity: 0 }));
  ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
  stage.scene.add(ring);

  // ── 미션 지점: 구역 위에 뜨는 보석(숨은 미션은 소품) + 누를 수 있는 표시 ──
  const revealed = new Set();
  const marks = new Map();
  const pickables = [];
  for (const m of missions) {
    const e = m.e, top = topOf(e);
    const anchor = world(e.x, e.y, top);
    let prop;
    if (m.hidden) {
      prop = buildHiddenProp(m);
      // 구역 한쪽 끝, 진열 뒤에 반쯤 숨겨 둔다.
      const rot = ((e.rot || 0) * Math.PI) / 180, lx = -e.w / 2 + 0.22, ly = e.kind === "counter" ? -0.18 : 0;
      prop.position.copy(world(e.x + lx * Math.cos(rot) - ly * Math.sin(rot), e.y + lx * Math.sin(rot) + ly * Math.cos(rot), top));
      prop.rotation.y = -rot + Math.PI / 2;
      anchor.copy(prop.position);
    } else {
      prop = new THREE.Mesh(new THREE.OctahedronGeometry(0.17), new THREE.MeshStandardMaterial({ color: PALETTE.amber, emissive: PALETTE.amber, emissiveIntensity: 0.7, roughness: 0.35 }));
      prop.castShadow = true;
      prop.position.copy(anchor).setY(top + (e.kind === "photo" ? 1.5 : 0.62));
    }
    prop.traverse((o) => { o.userData.missionId = m.id; });
    stage.scene.add(prop);
    const el = h("button", { type: "button", class: `sg-mark${m.hidden ? " is-hidden-zone" : ""}`, "aria-label": m.title, hidden: !!m.hidden },
      h("span", { class: "sg-mark-dot" }, icon(m.type.icon, 15)), h("span", { class: "sg-mark-name" }, m.title));
    el.addEventListener("click", () => { root.focus({ preventScroll: true }); tryMission(m.id); });
    const labelAt = anchor.clone().setY(m.hidden ? anchor.y + 0.62 : top + (e.kind === "photo" ? 2.0 : 1.05));
    stage.labels.add(m.id, el, labelAt, { priority: 5 });
    marks.set(m.id, { m, el, prop, baseY: prop.position.y });
    pickables.push(prop, model.elements.get(e.id));
  }
  pickables.push(model.floor);

  // ── 상태 표시 ──
  const done = () => missionsDone(p, event);
  function renderHud() {
    if (!event) { hud.hidden = true; return; }
    const d = done(), all = d.size === missions.length;
    hud.classList.toggle("is-complete", all);
    hud.replaceChildren(
      h("span", { class: "wk-hud-kind" }, icon(all ? "gift" : "sparkle", 13), event.kind),
      h("b", { class: "wk-hud-title" }, all ? "미션 완료 · 리워드가 열렸어요" : event.title),
      h("div", { class: "wk-hud-row" },
        h("ol", { class: "mx-stamps" }, ...missions.map((m) => h("li", { class: d.has(m.id) ? "is-done" : "", title: m.title }, icon(d.has(m.id) ? "check" : m.type.icon, 14)))),
        h("span", { class: "mx-count num" }, h("b", {}, String(d.size)), ` / ${missions.length}`)),
      h("span", { class: "wk-hud-tip" }, all ? event.reward : "반짝이는 구역으로 걸어가 보세요. 숨은 것도 있어요."),
    );
    for (const { m, el, prop } of marks.values()) {
      const ok = d.has(m.id);
      el.classList.toggle("is-done", ok);
      el.firstChild.replaceChildren(icon(ok ? "check" : m.type.icon, 15));
      if (ok && m.hidden) el.hidden = false;
      if (!m.hidden) prop.visible = !ok;
    }
    stage.labels.remeasure();
    focusId = undefined; // 안내 말풍선을 다시 그린다
  }
  let focusId; // 지금 가까이 있는 미션 (없으면 null, 다시 그려야 하면 undefined)
  function renderPrompt(id) {
    focusId = id;
    for (const { m, el } of marks.values()) el.classList.toggle("is-near", m.id === id);
    const m = id && missionOf.get(id);
    prompt.hidden = !m;
    if (!m) return;
    const ok = done().has(m.id);
    prompt.replaceChildren(
      h("span", { class: "sg-prompt-icon" }, icon(ok ? "check" : m.type.icon, 18)),
      h("div", { class: "sg-prompt-text" },
        h("b", {}, m.title, m.hidden ? h("span", { class: "mx-hidden" }, "숨은 구역") : null),
        h("span", {}, ok ? `완료했어요 · ${m.e.label}` : m.desc)),
      ...[ok ? null : h("button", { type: "button", class: "btn btn-primary btn-sm", onclick: () => { root.focus({ preventScroll: true }); tryMission(m.id); } }, m.type.label === "포토" ? "사진 찍기" : "인증하기", h("kbd", {}, "E"))].filter(Boolean),
    );
  }

  // ── 미션 인증 ──
  let walkTo = null, pending = null, stuck = 0, celebrate = null;
  function complete(m) {
    const next = markMission(p, event, m.id, true);
    celebrate = { id: m.id, t: 0 };
    if (m.type.icon === "photo" && !reducedMotion()) { flash.classList.remove("is-on"); void flash.offsetWidth; flash.classList.add("is-on"); }
    if (next.size === missions.length) toast(`미션 완료! 리워드가 열렸어요 — ${event.reward}`, { tone: "success", duration: 3600 });
    else toast(`${m.type.icon === "photo" ? "찰칵! " : m.hidden ? "찾았다! " : ""}${m.title} · 스탬프 ${next.size}/${missions.length}`, { tone: "success", duration: 2000 });
  }
  function tryMission(id) {
    const m = missionOf.get(id);
    if (!m) return;
    if (done().has(id)) { toast(`이미 완료했어요 · ${m.title}`, { duration: 1400 }); return; }
    if (distToElement(pos, m.e) <= REACH) { walkTo = pending = null; complete(m); return; }
    walkTo = { x: m.e.x, y: m.e.y }; pending = id; stuck = 0; // 멀면 걸어가서 인증한다
  }

  // ── 조작 ──
  const held = new Set();
  let vy = 0, jumpY = 0, phase = 0, moving = 0;
  const inGame = () => root.contains(document.activeElement);
  const onKeyDown = (e) => {
    if (!inGame() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === "Escape") { e.preventDefault(); e.stopPropagation(); onExit?.(); return; }
    if (MOVE_KEYS[e.code]) { held.add(e.code); walkTo = pending = null; root.classList.add("is-moved"); e.preventDefault(); return; }
    const onButton = e.target instanceof HTMLButtonElement;
    if (e.code === "Space" && !onButton) { if (jumpY === 0) vy = 5.4; e.preventDefault(); return; }
    if (e.code === "KeyE" || (e.code === "Enter" && !onButton)) { if (focusId) tryMission(focusId); e.preventDefault(); }
  };
  const onKeyUp = (e) => { held.delete(e.code); };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  root.addEventListener("focusin", () => { focusNote.hidden = true; });
  root.addEventListener("focusout", () => { requestAnimationFrame(() => { if (!inGame()) { held.clear(); focusNote.hidden = false; } }); });
  exitBtn.addEventListener("click", () => onExit?.());

  // 드래그(둘러보기)가 아닌 클릭: 미션 구역이면 인증(멀면 걸어감), 바닥이면 그 자리로 걸어간다.
  const canvas = stage.renderer.domElement;
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => { downAt = [e.clientX, e.clientY]; root.focus({ preventScroll: true }); });
  canvas.addEventListener("pointerup", (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 6) { downAt = null; return; }
    downAt = null;
    const hit = stage.pick(pickables, e);
    if (!hit) return;
    let o = hit.object, id = null;
    for (; o && !id; o = o.parent) id = o.userData.missionId || (missionOf.has(o.userData.elementId) ? o.userData.elementId : null) || (missionOf.has(o.userData.id) ? o.userData.id : null);
    if (id) { tryMission(id); return; }
    walkTo = { x: Math.max(R, Math.min(W - R, hit.point.x + W / 2)), y: Math.max(R, Math.min(H - R, hit.point.z + H / 2)) };
    pending = null; stuck = 0;
    root.classList.add("is-moved");
  });

  // ── 매 프레임 ──
  const fwd = new THREE.Vector3(), tgt = new THREE.Vector3(), delta = new THREE.Vector3();
  let face = Math.PI, time = 0, camDist = D;
  function update(dt) {
    time += dt;
    // 입력 → 이동 방향 (카메라가 보는 쪽이 앞)
    let ix = 0, iy = 0;
    for (const code of held) { ix += MOVE_KEYS[code][0]; iy += MOVE_KEYS[code][1]; }
    let mx = 0, my = 0;
    if (ix || iy) {
      fwd.subVectors(stage.controls.target, stage.camera.position).setY(0).normalize();
      mx = fwd.x * iy - fwd.z * ix; my = fwd.z * iy + fwd.x * ix;
    } else if (walkTo) {
      mx = walkTo.x - pos.x; my = walkTo.y - pos.y;
      if (Math.hypot(mx, my) < 0.12) { walkTo = null; mx = my = 0; }
    }
    const len = Math.hypot(mx, my);
    const before = { x: pos.x, y: pos.y };
    if (len > 0) {
      pos.x += (mx / len) * SPEED * dt; pos.y += (my / len) * SPEED * dt;
      for (let k = 0; k < 2; k++) for (const o of obstacles) pushOut(pos, o);
      pos.x = Math.max(R, Math.min(W - R, pos.x)); pos.y = Math.max(R, Math.min(H - R, pos.y));
      const want = Math.atan2(mx, my);
      let d = want - face; d = Math.atan2(Math.sin(d), Math.cos(d));
      face += d * (1 - Math.pow(0.0001, dt));
    }
    const moved = Math.hypot(pos.x - before.x, pos.y - before.y);
    moving += ((moved > SPEED * dt * 0.25 ? 1 : 0) - moving) * (1 - Math.pow(0.001, dt));
    // 눌러서 걸어가는 중: 도착했거나 가구에 막혔으면 멈춘다.
    if (walkTo) {
      if (pending && distToElement(pos, missionOf.get(pending).e) <= REACH) { const m = missionOf.get(pending); walkTo = pending = null; complete(m); }
      else { stuck = moved < SPEED * dt * 0.2 ? stuck + dt : 0; if (stuck > 0.5) { if (pending) toast("가구에 막혔어요. 방향키로 돌아가 보세요.", { duration: 1800 }); walkTo = pending = null; } }
    }
    // 점프
    if (vy !== 0 || jumpY > 0) { vy -= 16 * dt; jumpY = Math.max(0, jumpY + vy * dt); if (jumpY === 0) vy = 0; }
    // 캐릭터
    phase += dt * 10 * moving;
    const swing = Math.sin(phase) * 0.75 * moving;
    avatar.legL.rotation.x = swing; avatar.legR.rotation.x = -swing;
    avatar.armL.rotation.x = -swing; avatar.armR.rotation.x = swing;
    avatar.root.position.set(pos.x - W / 2, jumpY + Math.abs(Math.sin(phase)) * 0.035 * moving, pos.y - H / 2);
    avatar.root.rotation.y = face;
    ring.material.opacity = walkTo ? 0.75 : 0;
    if (walkTo) ring.position.set(walkTo.x - W / 2, 0.02, walkTo.y - H / 2);
    // 카메라가 캐릭터를 따라온다 (드래그로 돌린 방향·거리는 그대로)
    tgt.set(pos.x - W / 2, EYE, pos.y - H / 2);
    delta.subVectors(tgt, stage.controls.target).multiplyScalar(1 - Math.pow(0.0004, dt));
    stage.controls.target.add(delta); stage.camera.position.add(delta);
    if (real) {
      // 세로 화면(휴대폰)에서는 화각을 넓혀 방이 답답하게 잘리지 않게 한다
      const wantFov = stage.camera.aspect < 0.8 ? 82 : stage.camera.aspect < 1.2 ? 70 : 58;
      if (stage.camera.fov !== wantFov) { stage.camera.fov = wantFov; stage.camera.updateProjectionMatrix(); }
      // 시점은 방 안에만 둔다: 캐릭터 뒤로 D만큼 물러나되 벽·천장에 닿으면 그 앞까지만
      const o = stage.controls.target, dir = delta.subVectors(stage.camera.position, o), len0 = dir.length() || 1; dir.divideScalar(len0);
      let t = D;
      const lim = (a, da, lo, hi) => { if (da > 1e-5) t = Math.min(t, (hi - a) / da); else if (da < -1e-5) t = Math.min(t, (lo - a) / da); };
      lim(o.x, dir.x, -W / 2 + 0.35, W / 2 - 0.35); lim(o.z, dir.z, -H / 2 + 0.7, H / 2 - 0.3); lim(o.y, dir.y, 0.35, CEIL - 0.5);
      t = Math.max(0.6, t);
      camDist = t < camDist ? t : camDist + (t - camDist) * (1 - Math.pow(0.02, dt));
      stage.camera.position.copy(o).addScaledVector(dir, camDist);
      avatar.root.visible = camDist > 1.35; // 벽에 바짝 붙어 시점이 당겨지면 1인칭처럼 캐릭터를 숨긴다
    }
    // 미션 지점: 가까운 것 찾기, 숨은 것은 가까이 가야 드러난다
    const d = done();
    let near = null, best = REACH;
    for (const { m, el, prop, baseY } of marks.values()) {
      const dist = distToElement(pos, m.e);
      if (m.hidden && !revealed.has(m.id) && dist <= REVEAL) { revealed.add(m.id); el.hidden = false; stage.labels.remeasure(); toast("근처에 뭔가 숨어 있어요!", { duration: 1600 }); }
      if (dist <= best && (!m.hidden || revealed.has(m.id))) { best = dist; near = m.id; }
      if (!m.hidden) { prop.rotation.y += dt * 1.6; prop.position.y = baseY + Math.sin(time * 2.2 + m.e.x) * 0.06; }
      else if (celebrate?.id === m.id) { prop.position.y = baseY + Math.abs(Math.sin(celebrate.t * 9)) * 0.22 * Math.max(0, 1 - celebrate.t); prop.rotation.y += dt * 9 * Math.max(0, 1 - celebrate.t); }
      else if (!d.has(m.id) && revealed.has(m.id)) prop.position.y = baseY + Math.abs(Math.sin(time * 3)) * 0.03;
    }
    if (celebrate && (celebrate.t += dt) > 1.1) celebrate = null;
    if (near !== focusId) renderPrompt(near);
  }
  stage.frameHooks.add(update);

  const off = on((topic, id) => { if (topic === "missions" && id === p.id) renderHud(); });
  renderHud();
  renderPrompt(null);
  stage.start();
  root.focus({ preventScroll: true });
  focusNote.hidden = inGame();

  return {
    el: root,
    get position() { return { ...pos }; },
    dispose() {
      off();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      stage.labels.clear();
      room?.dispose();
      stage.dispose();
      root.remove();
    },
  };
}
