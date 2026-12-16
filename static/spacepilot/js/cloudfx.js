// 구름 사이로 지나가기 — 하늘에서 보기와 거리 걷기 사이를 오갈 때 화면을 덮는 구름 효과.
// 내려갈 때는 구름이 화면 가운데에서 바깥으로 쓕 지나가고(뚫고 들어감), 올라갈 때는 바깥에서 가운데로 모인다(뒤로 물러남).
//   hint(p)      스크롤로 채워지는 동안(0~1) 옅은 구름이 끼기 시작한다
//   cover(dir)   구름이 화면을 다 덮을 때까지 — Promise (덮인 동안 뒤에서 화면을 바꾼다)
//   reveal()     구름이 걷힌다 — Promise
import { h, reducedMotion } from "./ui.js";

const COVER_MS = 680, REVEAL_MS = 900, N = 44;

// 시간대별 구름 빛깔: 하늘(위·아래), 구름 속(가운데·가장자리), 송이(밝은 곳·중간·가장자리·아래 그늘)
const TONES = {
  day:     { top: "#6c9dd6", bot: "#cfe2f3", fin: "#ffffff", fout: "#e4edf7", core: "255, 255, 255", mid: "243, 248, 253", edge: "222, 233, 246", shade: "rgba(92, 116, 152, 0.44)" },
  morning: { top: "#8db3dc", bot: "#f3e3d2", fin: "#fffdf8", fout: "#f0e8e0", core: "255, 255, 255", mid: "250, 246, 240", edge: "236, 228, 222", shade: "rgba(138, 128, 152, 0.38)" },
  sunset:  { top: "#b9688c", bot: "#f6b57a", fin: "#ffe6cc", fout: "#f5c29c", core: "255, 238, 216", mid: "252, 208, 172", edge: "238, 168, 140", shade: "rgba(118, 58, 98, 0.46)" },
  night:   { top: "#0b1330", bot: "#26355e", fin: "#56658e", fout: "#2a3860", core: "156, 170, 204", mid: "106, 122, 162", edge: "70, 84, 124", shade: "rgba(8, 12, 32, 0.58)" },
};

function puffSprite(seed, T) {
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d"); let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  // 둥근 덩어리 여러 개를 겹쳐 뭉게구름 한 송이를 만든다: 위는 밝고 아래는 노을빛 그늘
  for (let i = 0; i < 9; i++) {
    const x = 128 + (rnd() - 0.5) * 120, y = 132 + (rnd() - 0.5) * 70, r = 44 + rnd() * 46;
    const k = g.createRadialGradient(x, y - r * 0.25, 0, x, y, r);
    k.addColorStop(0, `rgba(${T.core}, 0.92)`); k.addColorStop(0.55, `rgba(${T.mid}, 0.6)`); k.addColorStop(1, `rgba(${T.edge}, 0)`);
    g.fillStyle = k; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // 송이 아래쪽에 그늘을 넣어 덩어리가 또렷이 보이게 한다
  g.globalCompositeOperation = "source-atop";
  const sh = g.createLinearGradient(0, 104, 0, 222); sh.addColorStop(0, T.shade.replace(/[\d.]+\)$/, "0)")); sh.addColorStop(1, T.shade);
  g.fillStyle = sh; g.fillRect(0, 0, 256, 256); g.globalCompositeOperation = "source-over";
  return c;
}

export function createCloudFx(host) {
  const canvas = h("canvas", { class: "cloudfx-canvas" });
  const root = h("div", { class: "cloudfx", hidden: true, "aria-hidden": "true" }, canvas);
  host.append(root);
  const g = canvas.getContext("2d");
  const cache = {}; // 시간대별 송이 그림 (처음 쓸 때 만든다)
  const spritesOf = (name) => (cache[name] ??= [7, 91, 533].map((sd) => puffSprite(sd, TONES[name])));
  let tone = "day", sprites = spritesOf(tone);
  let seed = 4242; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const puffs = Array.from({ length: N }, (_, i) => ({ a: rnd() * Math.PI * 2, r: 0.16 + rnd() * 0.95, z: 0.08 + (i / N) * 0.92, size: 0.5 + rnd() * 0.7, sp: i % 3, rot: rnd() * Math.PI * 2, spin: (rnd() - 0.5) * 0.5 }));
  let W = 1, H = 1, raf = 0, last = 0;
  let cover = 0;      // 흰 구름이 화면을 덮은 정도 0~1
  let hintTo = 0;     // 스크롤로 채운 정도
  let phase = "idle"; // idle | hint | cover | hold | reveal
  let dir = 1;        // 1 내려감(뚫고 들어감), -1 올라감
  let t0 = 0, done = null, speed = 0;

  function size() {
    const r = host.getBoundingClientRect(); W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    const k = Math.min(1, 1100 / Math.max(W, H)); // 부드러운 구름이라 해상도를 낮춰 그려도 티가 안 난다
    canvas.width = Math.round(W * k); canvas.height = Math.round(H * k);
  }
  const ease = (x) => x * x * (3 - 2 * x);
  function draw(dt) {
    const cw = canvas.width, ch = canvas.height, R = Math.hypot(cw, ch) * 0.5;
    g.clearRect(0, 0, cw, ch);
    // 구름층에 들어서면 먼저 하늘빛 안개가 옅게 낀다 (흰 송이가 그 위에서 또렷하다)
    if (cover > 0.001) { g.globalAlpha = Math.min(0.86, cover * 1.5); const sk = g.createLinearGradient(0, 0, 0, ch); sk.addColorStop(0, TONES[tone].top); sk.addColorStop(1, TONES[tone].bot); g.fillStyle = sk; g.fillRect(0, 0, cw, ch); }
    // 구름 송이: 깊이 z가 줄어들수록(가까워질수록) 가운데에서 바깥으로 커지며 밀려난다
    const dens = Math.min(1, cover * 2.4 + 0.05);
    for (const p of puffs) {
      p.z -= dir * speed * dt;
      if (p.z < 0.06) { p.z += 0.94; p.a = rnd() * Math.PI * 2; } else if (p.z > 1) { p.z -= 0.94; p.a = rnd() * Math.PI * 2; }
      p.rot += p.spin * dt;
      const k = 1 / p.z, d = p.r * R * 0.32 * k, x = cw / 2 + Math.cos(p.a) * d, y = ch / 2 + Math.sin(p.a) * d * 0.82, s = p.size * R * 0.3 * k;
      if (x < -s || x > cw + s || y < -s || y > ch + s) continue;
      const near = Math.min(1, (p.z - 0.06) / 0.12), far = Math.min(1, (1 - p.z) / 0.3);
      g.globalAlpha = Math.max(0, Math.min(1, dens * near * far * 0.95));
      g.save(); g.translate(x, y); g.rotate(p.rot);
      // 빠를수록 지나가는 방향으로 길게 늘어져 속도감이 난다
      const stretch = 1 + Math.min(1.4, speed * 0.9);
      g.rotate(p.a - p.rot); g.scale(stretch, 1); g.rotate(p.rot - p.a);
      g.drawImage(sprites[p.sp], -s, -s, s * 2, s * 2); g.restore();
    }
    // 온통 흰 구름 속
    if (cover > 0.001) {
      g.globalAlpha = Math.pow(Math.max(0, (cover - 0.62) / 0.38), 1.8); // 온통 하얘지는 것은 마지막 순간뿐
      const k = g.createRadialGradient(cw / 2, ch / 2, 0, cw / 2, ch / 2, R);
      k.addColorStop(0, TONES[tone].fin); k.addColorStop(1, TONES[tone].fout);
      g.fillStyle = k; g.fillRect(0, 0, cw, ch);
    }
    g.globalAlpha = 1;
  }
  function tick(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (phase === "hint") { cover += (hintTo * 0.5 - cover) * Math.min(1, dt * 10); speed = 0.1 + hintTo * 0.5; if (hintTo <= 0 && cover < 0.01) return stop(); }
    else if (phase === "cover") { const u = Math.min(1, (now - t0) / COVER_MS); cover = Math.max(cover, u * u); speed = 0.5 + u * 2.6; if (u >= 1) { cover = 1; phase = "hold"; const f = done; done = null; f?.(); } }
    else if (phase === "hold") { speed = 1.6; }
    else if (phase === "reveal") { const u = Math.min(1, (now - t0) / REVEAL_MS); cover = (1 - u) * (1 - u); speed = 2.2 * (1 - u) + 0.15; if (u >= 1) { const f = done; done = null; stop(); f?.(); return; } }
    draw(dt);
    raf = requestAnimationFrame(tick);
  }
  function run() { if (root.hidden) { root.hidden = false; size(); } if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; phase = "idle"; cover = 0; hintTo = 0; root.hidden = true; g.clearRect(0, 0, canvas.width, canvas.height); }
  const ro = new ResizeObserver(() => { if (!root.hidden) size(); }); ro.observe(host);

  return {
    el: root,
    get busy() { return phase === "cover" || phase === "hold" || phase === "reveal"; },
    hint(p, d = 1) {
      if (phase !== "idle" && phase !== "hint") return;
      hintTo = Math.max(0, Math.min(1, p)); dir = d;
      if (reducedMotion()) return;
      if (hintTo > 0 || phase === "hint") { phase = "hint"; run(); }
    },
    cover(d = 1) {
      dir = d;
      if (reducedMotion()) { root.hidden = false; size(); cover = 1; phase = "hold"; draw(0); return Promise.resolve(); }
      return new Promise((res) => { done = res; phase = "cover"; t0 = performance.now() - Math.sqrt(cover) * COVER_MS; run(); });
    },
    reveal() {
      if (phase === "idle") return Promise.resolve();
      if (reducedMotion()) { stop(); return Promise.resolve(); }
      return new Promise((res) => { done = res; phase = "reveal"; t0 = performance.now(); run(); });
    },
    // 시간대(morning | day | sunset | night)에 맞춰 구름 빛깔을 바꾼다
    setTone(name) { if (TONES[name]) { tone = name; sprites = spritesOf(name); } },
    cancel: stop,
    dispose() { stop(); ro.disconnect(); root.remove(); },
  };
}
