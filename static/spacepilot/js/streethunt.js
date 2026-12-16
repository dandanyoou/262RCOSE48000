// 성수 보물찾기 — 거리 걷기 안에 숨겨 둔 물건을 걸어 다니며 찾는다.
// 선물 상자: 실제 팝업 문 옆에 하나씩 / 풍선: 샛길 전봇대에 묶여 있다 / 황금 고양이: 골목 벽 아래에 숨어 있다.
// 어디에 숨길지는 길·건물 데이터에서 매번 같은 결과가 나오게 고른다. 보상은 전부 데모다.
// 연결 지점: 판매자가 등록한 보물 위치(GET /hunts/{region})와 찾은 기록(POST /hunts/{region}/found) — 어느 골목까지 들어갔는지가 동선 데이터가 된다.
import { h, icon, reducedMotion } from "./ui.js";

const REACH = 2.4;     // 이만큼 다가가면 줍는다
const TAP_REACH = 16;  // 이 거리 안에서는 눌러서 줍는다
const KINDS = {
  gift: { label: "선물 상자", obj: "선물 상자를", where: "실제 팝업 문 옆에 하나씩 놓여 있어요" },
  balloon: { label: "풍선", obj: "풍선을", where: "샛길 전봇대에 묶여 있어요" },
  cat: { label: "황금 고양이", obj: "황금 고양이를", where: "골목 벽 아래 어딘가에 숨어 있어요" },
};
export const HUNT_REWARDS = [
  { at: 5, name: "성수 산책 배지" },
  { at: 14, name: "골목 탐험가 배지" },
  { at: 28, name: "성수 마스터 배지 · 팝업 굿즈 교환권" },
];
const rnd = (x, z) => { const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - Math.floor(v); };

export function createStreetHunt({ THREE, scene, lit, basic, keep, data, popLots, streetById, centreOf, gapTo, found = [], onChange, onFound }) {
  const got = new Set(found);
  const items = [];
  const far = (x, z, min, list = items) => list.every((it) => Math.hypot(it.x - x, it.z - z) >= min);

  // ── 어디에 숨길지 ──
  for (const lot of popLots) { // 선물 상자: 문에서 한두 걸음 옆, 벽 바로 앞
    const tx = Math.cos(lot.ry), tz = -Math.sin(lot.ry), lx = (lot.door[0] - lot.x) * tx + (lot.door[1] - lot.z) * tz;
    const side = lx > 0 ? -1 : 1, off = Math.min(1.7, Math.max(1.1, lot.w / 2 - Math.abs(lx) - 0.5));
    items.push({ id: `g-${lot.id}`, kind: "gift", x: lot.door[0] + tx * side * off + lot.n[0] * 0.42, z: lot.door[1] + tz * side * off + lot.n[1] * 0.42, y: 0.2, ry: rnd(lot.x, lot.z) * 3, place: `${lot.name} 문 옆`, street: streetById[lot.s]?.name });
  }
  const busy = new Set(popLots.map((l) => l.s));
  const poles = data.poles.filter((p) => p.s !== "ymj" && p.s !== "ssi").map((p) => ({ p, k: rnd(p.x, p.z) })).sort((a, b) => a.k - b.k);
  let n = 0;
  for (const want of [240, 170, 120]) for (const { p } of poles) { // 풍선: 서로 멀리, 되도록 팝업이 없는 샛길에
    if (n >= 8) break;
    if (!far(p.x, p.z, want) || (want > 170 && busy.has(p.s)) || gapTo(p.x, p.z) > 2.2) continue; // 걸어서 닿는 전봇대만
    const c = centreOf(p.s, p.x, p.z), d = Math.hypot(c.x - p.x, c.z - p.z) || 1;
    items.push({ id: `b-${p.s}-${Math.round(p.x)}_${Math.round(p.z)}`, kind: "balloon", x: p.x, z: p.z, y: 3.9, ux: (c.x - p.x) / d, uz: (c.z - p.z) / d, hue: n, place: `${streetById[p.s]?.name} 전봇대`, street: streetById[p.s]?.name, phase: rnd(p.z, p.x) * 6 });
    n++;
  }
  const walls = data.lots.filter((l) => !l.pop && !l.far && l.w >= 8 && (streetById[l.s]?.len || 0) < 330 && l.t > 12 && l.t < (streetById[l.s]?.len || 0) - 12)
    .map((l) => ({ l, k: rnd(l.z, l.x) })).sort((a, b) => a.k - b.k);
  n = 0;
  for (const want of [230, 160, 110]) for (const { l } of walls) { // 황금 고양이: 짧은 골목의 벽 아래
    if (n >= 6) break;
    const tx = Math.cos(l.ry), tz = -Math.sin(l.ry), nx = Math.sin(l.ry), nz = Math.cos(l.ry), u = (rnd(l.x, l.t) - 0.5) * 0.6 * l.w;
    const x = l.x + tx * u + nx * 0.3, z = l.z + tz * u + nz * 0.3;
    if (!far(x, z, want) || gapTo(x, z) > 1.8) continue;
    items.push({ id: `c-${l.s}-${Math.round(l.t)}${l.side}`, kind: "cat", x, z, y: 0.3, ry: Math.atan2(nx, nz) + (rnd(l.t, l.x) - 0.5) * 0.8, place: `${streetById[l.s]?.name} 골목 벽 아래`, street: streetById[l.s]?.name });
    n++;
  }
  const total = items.length;
  const count = (kind) => items.filter((it) => (!kind || it.kind === kind) && got.has(it.id)).length;

  // ── 물건 ──
  const ball = keep(new THREE.SphereGeometry(1, 18, 12)), box = keep(new THREE.BoxGeometry(1, 1, 1)), cone = keep(new THREE.ConeGeometry(1, 1, 10)), disc = keep(new THREE.CylinderGeometry(1, 1, 1, 16));
  const mat = (color) => lit({ color });
  const M = { cream: mat(0xf3e6c8), gold: mat(0xe0b03c), goldDark: mat(0xb98a22), red: mat(0xc8402f), dark: mat(0x2a2622), white: mat(0xf6f1e6),
    gifts: [mat(0xc23b2e), mat(0x2f6b4f), mat(0x2f4f8a)], balloons: [mat(0xd9483b), mat(0xf0b13c), mat(0x4f9d8f), mat(0xd9618f)] };
  const lineMat = keep(new THREE.LineBasicMaterial({ color: 0xf4efe4, transparent: true, opacity: 0.85 }));
  const part = (grp, geo, m, x, y, z, sx, sy = sx, sz = sx) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.scale.set(sx, sy, sz); grp.add(o); return o; };
  const glintTex = (() => {
    const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d"), r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(255,246,214,1)"); r.addColorStop(0.25, "rgba(255,226,150,0.55)"); r.addColorStop(1, "rgba(255,210,120,0)"); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
    g.strokeStyle = "rgba(255,250,230,0.9)"; g.lineWidth = 1.6; g.beginPath(); g.moveTo(32, 4); g.lineTo(32, 60); g.moveTo(4, 32); g.lineTo(60, 32); g.stroke();
    const t = keep(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const pickMat = basic({ visible: false });
  const picks = [];
  for (const it of items) {
    const grp = new THREE.Group(); grp.position.set(it.x, 0, it.z);
    if (it.kind === "gift") {
      grp.rotation.y = it.ry; const m = M.gifts[items.indexOf(it) % 3];
      part(grp, box, m, 0, 0.19, 0, 0.38); part(grp, box, M.cream, 0, 0.19, 0, 0.075, 0.386, 0.386); part(grp, box, M.cream, 0, 0.19, 0, 0.386, 0.386, 0.075);
      part(grp, ball, M.cream, -0.06, 0.42, 0, 0.065, 0.045, 0.045); part(grp, ball, M.cream, 0.06, 0.42, 0, 0.065, 0.045, 0.045);
    } else if (it.kind === "balloon") {
      grp.position.y = 2.5; grp.rotation.y = Math.atan2(it.ux, it.uz) - Math.PI / 2; // 기둥에 묶인 자리가 원점, +x가 길 쪽
      const sway = new THREE.Group(); grp.add(sway); it.sway = sway;
      sway.add(new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0.14, 0, 0), new THREE.Vector3(0.3, 0.6, 0), new THREE.Vector3(0.42, 1.06, 0)])), lineMat));
      const m = M.balloons[it.hue % 4]; part(sway, ball, m, 0.44, 1.42, 0, 0.3, 0.37, 0.3); part(sway, cone, m, 0.425, 1.05, 0, 0.045, 0.07, 0.045);
    } else {
      grp.rotation.y = it.ry; // 앞(+z)이 길 쪽
      part(grp, ball, M.gold, 0, 0.16, 0, 0.135, 0.16, 0.125); part(grp, ball, M.gold, 0, 0.37, 0.01, 0.108);
      const e1 = part(grp, cone, M.gold, -0.062, 0.475, 0, 0.04, 0.075, 0.03), e2 = part(grp, cone, M.gold, 0.062, 0.475, 0, 0.04, 0.075, 0.03); e1.rotation.z = 0.25; e2.rotation.z = -0.25;
      part(grp, ball, M.gold, 0.115, 0.42, 0.05, 0.036, 0.055, 0.036); part(grp, ball, M.gold, -0.09, 0.2, 0.09, 0.034, 0.05, 0.034); // 든 앞발, 내린 앞발
      part(grp, disc, M.red, 0, 0.275, 0.005, 0.088, 0.022, 0.082); part(grp, ball, M.goldDark, 0, 0.25, 0.1, 0.024);
      part(grp, ball, M.dark, -0.04, 0.385, 0.096, 0.013); part(grp, ball, M.dark, 0.04, 0.385, 0.096, 0.013); part(grp, ball, M.white, 0, 0.15, 0.1, 0.07, 0.085, 0.04);
    }
    if (it.kind !== "balloon") {
      const sp = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: glintTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 })));
      sp.position.set(0.12, it.kind === "gift" ? 0.5 : 0.56, 0.1); sp.scale.setScalar(0.3); grp.add(sp); it.glint = sp;
    }
    const pick = new THREE.Mesh(ball, pickMat); pick.scale.setScalar(it.kind === "balloon" ? 0.62 : 0.5); pick.userData.item = it;
    if (it.kind === "balloon") pick.position.set(it.x + it.ux * 0.44, 3.9, it.z + it.uz * 0.44); else pick.position.set(it.x, it.y, it.z);
    scene.add(grp, pick); picks.push(pick);
    it.grp = grp; it.pick = pick; it.done = got.has(it.id); it.pop = 0; grp.visible = false;
  }

  // ── 화면 ──
  const tally = h("b", { class: "num" }, "");
  const toggle = h("button", { type: "button", class: "sw-hunt", "aria-expanded": "false", "aria-controls": "sw-hunt-panel" }, icon("gift", 15), h("span", {}, "보물찾기"), tally);
  const rows = Object.entries(KINDS).map(([kind, k]) => {
    const em = h("em", { class: "num" }, "");
    return { kind, em, el: h("li", {}, h("i", { class: `sw-hunt-dot is-${kind}`, "aria-hidden": "true" }), h("div", {}, h("b", {}, k.label), h("span", {}, k.where)), em) };
  });
  const bar = h("i", {}), nextText = h("p", { class: "sw-hunt-next" }, "");
  const hintText = h("p", { class: "sw-hunt-hint", role: "status" }, "");
  const hintBtn = h("button", { type: "button", class: "btn btn-secondary btn-sm" }, icon("search", 14), "가까운 보물 힌트");
  const resetBtn = h("button", { type: "button", class: "btn btn-ghost btn-sm", hidden: true }, "처음부터 다시");
  const closeBtn = h("button", { type: "button", class: "icon-btn", "aria-label": "닫기" }, icon("x", 15));
  const panel = h("div", { class: "sw-hunt-panel", id: "sw-hunt-panel", hidden: true },
    h("header", {}, h("div", {}, h("b", {}, "성수 보물찾기"), h("span", {}, `골목을 걸으면서 숨은 보물 ${total}개를 찾아보세요`)), closeBtn),
    h("ul", {}, ...rows.map((r) => r.el)),
    h("div", { class: "sw-hunt-bar", "aria-hidden": "true" }, bar), nextText,
    h("div", { class: "sw-hunt-foot" }, h("div", { class: "sw-hunt-btns" }, hintBtn, resetBtn), hintText),
    h("p", { class: "sw-hunt-note" }, "가까이 가거나 눌러서 주워요 · 보상은 데모예요"));
  const foundMsg = h("div", { class: "sw-found", role: "status", "aria-live": "polite", hidden: true });
  const el = h("div", { class: "sw-hunt-wrap" }, toggle, panel);
  let hint = null, hintUntil = 0, msgTimer = 0, pos = { x: 0, z: 0 }, yaw = 0;

  function refresh() {
    const c = count();
    tally.textContent = `${c}/${total}`;
    for (const r of rows) r.em.textContent = `${count(r.kind)}/${items.filter((it) => it.kind === r.kind).length}`;
    bar.style.width = `${(c / total) * 100}%`;
    const next = HUNT_REWARDS.find((r) => r.at > c && r.at <= total);
    nextText.textContent = c >= total ? "전부 찾았어요! 성수 골목을 다 돌았네요." : next ? `${next.at - c}개 더 찾으면 ${next.name} (데모)` : "";
    hintBtn.disabled = c >= total; resetBtn.hidden = !c;
    toggle.classList.toggle("is-done", c >= total);
  }
  const say = (title, sub) => {
    foundMsg.replaceChildren(h("span", { class: "sw-found-icon" }, icon("gift", 18)), h("div", {}, h("b", {}, title), h("span", {}, sub)));
    foundMsg.hidden = false; foundMsg.classList.remove("is-in"); void foundMsg.offsetWidth; foundMsg.classList.add("is-in");
    clearTimeout(msgTimer); msgTimer = setTimeout(() => { foundMsg.hidden = true; }, 3600);
  };
  function collect(it) {
    if (it.done) return false;
    it.done = true; it.pop = 1; got.add(it.id);
    if (hint === it) hint = null;
    const c = count(), reward = HUNT_REWARDS.find((r) => r.at === c);
    say(`${KINDS[it.kind].obj} 찾았어요 · ${c}/${total}`, reward ? `${reward.name} 획득! (데모 보상)` : it.place);
    refresh(); onChange?.([...got]); onFound?.(it);
    return true;
  }
  const nearestHidden = () => { let best = null, bd = Infinity; for (const it of items) { if (it.done) continue; const d = Math.hypot(it.x - pos.x, it.z - pos.z); if (d < bd) { bd = d; best = it; } } return best && { it: best, d: bd }; };
  const side = (it) => { // 지금 보는 방향 기준으로 어느 쪽인지
    let a = Math.atan2(it.x - pos.x, it.z - pos.z) - yaw; a = Math.atan2(Math.sin(a), Math.cos(a));
    const deg = (a * 180) / Math.PI; // +면 왼쪽
    return Math.abs(deg) < 30 ? "앞쪽으로" : Math.abs(deg) > 150 ? "뒤쪽으로" : `${deg > 0 ? "왼쪽" : "오른쪽"}${Math.abs(deg) < 80 ? " 앞으로" : Math.abs(deg) > 110 ? " 뒤로" : "으로"}`;
  };
  const showHint = () => {
    const n = nearestHidden(); if (!n) return;
    hint = n.it; hintUntil = performance.now() + 14000;
    hintText.textContent = `${KINDS[n.it.kind].label} · ${n.it.street} · ${side(n.it)} 약 ${Math.max(5, Math.round(n.d / 5) * 5)}m (지도에 표시했어요)`;
  };
  const open = (on) => { panel.hidden = !on; toggle.setAttribute("aria-expanded", String(on)); if (on) hintText.textContent = ""; };
  toggle.addEventListener("click", () => open(panel.hidden));
  closeBtn.addEventListener("click", () => { open(false); toggle.focus({ preventScroll: true }); });
  hintBtn.addEventListener("click", showHint);
  let armed = 0; // 한 번 누르면 되묻고, 3초 안에 다시 눌러야 지운다
  const reset = () => { got.clear(); for (const it of items) { it.done = false; it.pop = 0; it.grp.scale.setScalar(1); it.grp.position.y = it.kind === "balloon" ? 2.5 : 0; } hint = null; hintText.textContent = ""; refresh(); onChange?.([]); };
  resetBtn.addEventListener("click", () => {
    if (armed) { clearTimeout(armed); armed = 0; resetBtn.textContent = "처음부터 다시"; reset(); return; }
    resetBtn.textContent = "찾은 기록을 지울까요? 한 번 더 누르기";
    armed = setTimeout(() => { armed = 0; resetBtn.textContent = "처음부터 다시"; }, 3000);
  });
  panel.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); open(false); toggle.focus({ preventScroll: true }); } });
  refresh();

  return {
    el, foundEl: foundMsg, items, picks, total,
    get found() { return [...got]; },
    get hinting() { return !!hint && performance.now() < hintUntil; },
    update(p, heading, now, dt) {
      pos = p; yaw = heading;
      const still = reducedMotion();
      for (const it of items) {
        const d = Math.hypot(it.x - p.x, it.z - p.z);
        if (it.done) {
          if (it.pop > 0) { it.pop = Math.max(0, it.pop - dt * 2.4); const k = it.pop; it.grp.scale.setScalar(k > 0.7 ? 1 + (1 - k) * 1.6 : (k / 0.7) * 1.48); it.grp.position.y += dt * 1.2; if (!k) it.grp.visible = false; }
          else if (it.grp.visible) it.grp.visible = false;
          continue;
        }
        const on = d < 95; if (it.grp.visible !== on) it.grp.visible = on;
        if (!on) continue;
        if (it.sway && !still) { it.sway.rotation.z = Math.sin(now * 0.0011 + it.phase) * 0.07; it.sway.rotation.x = Math.sin(now * 0.0008 + it.phase * 2) * 0.05; }
        if (it.glint) { const near = d < 18 ? Math.min(1, (18 - d) / 8) : 0, tw = still ? 0.7 : 0.5 + 0.5 * Math.sin(now * 0.004 + it.x); it.glint.material.opacity = near * (0.25 + 0.65 * tw); it.glint.scale.setScalar(0.2 + 0.22 * tw); }
        if (d < (it.kind === "balloon" ? REACH + 1.4 : REACH)) collect(it); // 풍선은 길가 전봇대 위라 그 밑을 지나가면 줍는다
      }
      if (hint && (hint.done || now > hintUntil)) { hint = null; hintText.textContent = ""; }
    },
    // 화면을 눌렀을 때: 가까우면 줍고, 멀면 그쪽으로 걸어가게 자리를 돌려준다
    tap(ray) {
      const hit = ray.intersectObjects(picks, false).find((x) => !x.object.userData.item.done);
      if (!hit || hit.distance > 60) return null;
      const it = hit.object.userData.item;
      if (Math.hypot(it.x - pos.x, it.z - pos.z) <= TAP_REACH) { collect(it); return { collected: true, it }; }
      return { collected: false, it };
    },
    drawMap(mg, mx, mz, now) {
      for (const it of items) if (it.done) { mg.fillStyle = "rgba(126, 214, 170, 0.95)"; mg.beginPath(); mg.arc(mx(it.x), mz(it.z), 1.8, 0, Math.PI * 2); mg.fill(); }
      if (hint && now < hintUntil) {
        const k = reducedMotion() ? 0.5 : (now % 1200) / 1200;
        mg.strokeStyle = `rgba(255, 221, 120, ${(1 - k * 0.7).toFixed(2)})`; mg.lineWidth = 2; mg.beginPath(); mg.arc(mx(hint.x), mz(hint.z), 4 + k * 7, 0, Math.PI * 2); mg.stroke();
        mg.fillStyle = "#ffdd78"; mg.beginPath(); mg.arc(mx(hint.x), mz(hint.z), 2.6, 0, Math.PI * 2); mg.fill();
      }
    },
    reset,
    dispose() { clearTimeout(msgTimer); clearTimeout(armed); },
  };
}
