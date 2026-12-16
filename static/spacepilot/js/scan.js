// 영상 기반 공간 스캔 — 촬영 안내 → 영상 선택 → 업로드 → 분석·재구성 → 결과.
// Flask 서버로 열면 실제 영상을 POST /scan/upload로 올리고 GET /scan/<id>.json을
// 폴링해 재구성된 점군(있으면 메시)을 보여준다. 서버가 없거나 "예시 영상으로
// 해보기"를 고르면 진행 상태만 흉내 내고 결과는 "예시 스캔 결과"로 분명히 표시한다.

import { h, icon, badge, toast, reducedMotion } from "./ui.js";
import { store } from "./store.js";
import { createStage, THREE } from "./miniature.js";
import { api } from "./api.js";

const ACCEPT = ["mp4", "mov", "webm", "m4v"];
const MAX_BYTES = 500 * 1024 * 1024;
const STEPS = [
  { key: "guide", label: "촬영 안내" },
  { key: "select", label: "영상 선택" },
  { key: "upload", label: "업로드" },
  { key: "analyze", label: "분석·재구성" },
  { key: "result", label: "결과 확인" },
];
const STAGES = [
  { key: "frames", label: "프레임 추출", desc: "영상에서 1초에 4장씩 장면을 뽑아요" },
  { key: "features", label: "특징점 매칭", desc: "장면끼리 겹치는 모서리·무늬를 찾아요" },
  { key: "points", label: "점군 생성", desc: "겹치는 지점으로 3D 점을 계산해요" },
  { key: "planes", label: "바닥·벽 추정", desc: "점들이 모인 평면을 바닥과 벽으로 묶어요" },
  { key: "dims", label: "치수 추정", desc: "가로·세로 길이와 오차 범위를 계산해요" },
];
// 예시 결과의 추정 치수 (m) — 실제 측정값이 아니다
const EST = { width: 18.2, widthErr: 0.6, height: 12.1, heightErr: 0.5, ceiling: 3.0, ceilingErr: 0.3 };

const fmtMB = (b) => (b >= 1024 * 1024 * 1024 ? `${(b / 1024 ** 3).toFixed(1)}GB` : `${Math.max(0.1, b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)}MB`);

// 촬영 안내용 작은 선 그림 (64×48)
const ART = {
  loop: '<rect x="10" y="8" width="44" height="32" rx="2"/><path d="M22 30a10 8 0 1 0 6-14"/><path d="m28 12 1 4-4 1"/><circle cx="22" cy="30" r="2" fill="currentColor"/>',
  corner: '<path d="M12 8v26l40 6"/><path d="M12 34 4 40"/><path d="M8 26l8 4 0 8" stroke-dasharray="2 2"/><circle cx="12" cy="34" r="3"/>',
  light: '<path d="M32 6v6M20 10l3 4M44 10l-3 4"/><path d="M24 22a8 8 0 1 1 16 0c0 4-3 5-3 9h-10c0-4-3-5-3-9z"/><path d="M28 35h8M29 39h6"/>',
  time: '<circle cx="32" cy="24" r="14"/><path d="M32 16v8l6 4"/><path d="M14 44h36"/>',
  people: '<circle cx="24" cy="16" r="4"/><path d="M17 34v-6a7 7 0 0 1 14 0v6"/><circle cx="42" cy="18" r="3.5" opacity=".45"/><path d="M36 34v-5a6 6 0 0 1 12 0v5" opacity=".45"/><path d="M10 40 54 8" opacity=".6"/>',
};
const art = (k) => h("span", { class: "scan-art", "aria-hidden": "true", html: `<svg viewBox="0 0 64 48" width="64" height="48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ART[k]}</svg>` });

export function mount(root) {
  let alive = true;
  let step = "guide";
  let file = null; // { name, size, url?, demo? }
  let fileError = null;
  let failDemo = false;
  let analysisFailed = false;
  let stage = null;
  let scanId = null; // 서버 스캔 세션 id (실제 업로드일 때만)
  let scanData = null; // GET /scan/<id>.json 결과
  let scanError = null;
  const pollSignal = { cancelled: false };
  const timers = new Set();
  const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); if (alive) fn(); }, reducedMotion() ? Math.min(ms, 120) : ms); timers.add(id); return id; };
  const clearTimers = () => { for (const id of timers) clearTimeout(id); timers.clear(); };

  const stepper = h("ol", { class: "scan-steps", "aria-label": "스캔 단계" });
  const body = h("div", { class: "scan-body" });
  root.append(h("div", { class: "scan" },
    h("header", { class: "scan-head" },
      h("p", { class: "t-overline" }, "공간 등록 · 영상 기반 공간 스캔"),
      h("h1", { class: "t-title" }, "휴대폰 영상으로 공간을 스캔해요"),
      h("p", { class: "t-body" }, "매장 안을 천천히 한 바퀴 찍은 영상을 올리면, 바닥과 벽을 찾아 3D 공간과 치수를 추정해요. 추정 치수는 꼭 실측으로 확인해 주세요."),
    ),
    stepper, body,
  ));

  function renderSteps() {
    const idx = STEPS.findIndex((s) => s.key === step);
    stepper.replaceChildren(...STEPS.map((s, i) => {
      const state = i < idx ? "done" : i === idx ? (analysisFailed && s.key === "analyze" ? "fail" : "current") : "todo";
      return h("li", { class: `scan-step is-${state}`, "aria-current": i === idx ? "step" : null },
        h("span", { class: "scan-step-dot" }, state === "done" ? icon("check", 13) : state === "fail" ? icon("x", 13) : String(i + 1)),
        h("span", { class: "scan-step-label" }, s.label, h("span", { class: "sr-only" }, { done: " (완료)", current: " (현재 단계)", fail: " (실패)", todo: "" }[state])),
      );
    }));
  }

  function go(next) {
    if (step === "result" && next !== "result") disposeStage();
    step = next;
    renderSteps();
    body.replaceChildren();
    body.classList.remove("scan-enter");
    void body.offsetWidth;
    body.classList.add("scan-enter");
    ({ guide: renderGuide, select: renderSelect, upload: renderUpload, analyze: renderAnalyze, result: renderResult })[next]();
  }

  // ① 촬영 안내
  function renderGuide() {
    const tips = [
      ["loop", "천천히 한 바퀴", "벽을 따라 걸으며 매장 전체를 한 바퀴 찍어요. 빠르게 돌리면 흐려져요."],
      ["corner", "모서리와 바닥 경계 포함", "벽이 만나는 모서리와 바닥선이 화면에 같이 보여야 치수를 잡을 수 있어요."],
      ["light", "조명은 모두 켜고", "어두운 구석은 인식이 불확실해져요. 유리창은 반사가 적은 각도로 찍어요."],
      ["time", "30 – 90초 분량", "너무 짧으면 장면이 부족하고, 너무 길면 업로드가 오래 걸려요."],
      ["people", "사람이 적을 때", "움직이는 사람은 벽이나 바닥으로 잘못 인식될 수 있어요."],
    ];
    body.append(
      h("section", { class: "panel scan-panel" },
        h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "이렇게 찍어 주세요"), h("span", { class: "t-small" }, "가로·세로 촬영 모두 괜찮아요")),
        h("ul", { class: "scan-tips" }, ...tips.map(([k, t, d], i) => h("li", { class: "scan-tip" }, art(k), h("div", {}, h("p", { class: "t-h3" }, `${i + 1}. ${t}`), h("p", { class: "t-small" }, d))))),
        h("div", { class: "scan-actions" },
          h("button", { class: "btn btn-primary", onclick: () => go("select") }, "영상 선택하기", icon("arrow-right", 15)),
          h("a", { class: "btn btn-ghost", href: "#/seller/editor?upload=1" }, "스캔 없이 도면으로 시작"),
        ),
      ),
    );
  }

  // ② 영상 선택
  function validate(f) {
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!f.name.includes(".") || !ACCEPT.includes(ext)) return { title: "지원하지 않는 파일 형식이에요", body: `“${f.name}”은(는) 영상 파일이 아니거나 지원하지 않는 형식이에요. MP4, MOV, WEBM, M4V 영상만 올릴 수 있어요.` };
    if (f.size === 0) return { title: "빈 파일이에요", body: "파일 크기가 0바이트예요. 촬영이 끝까지 저장됐는지 확인한 뒤 다시 선택해 주세요." };
    if (f.size > MAX_BYTES) return { title: "파일이 너무 커요", body: `${fmtMB(f.size)} 영상이에요. 500MB 이하로 올려 주세요. 휴대폰 카메라 설정에서 해상도를 1080p로 낮추거나 90초 이내로 다시 찍으면 돼요.` };
    return null;
  }
  function pick(f) {
    if (file?.url) URL.revokeObjectURL(file.url);
    fileError = validate(f);
    file = fileError ? null : { name: f.name, size: f.size, url: f instanceof File ? URL.createObjectURL(f) : null, demo: !(f instanceof File), raw: f instanceof File ? f : null };
    scanId = null; scanData = null; scanError = null;
    go("select");
  }
  function renderSelect() {
    const input = h("input", { type: "file", accept: ACCEPT.map((e) => `.${e}`).join(",") + ",video/*", class: "sr-only", id: "scan-file", tabindex: "-1", onchange: (e) => e.target.files[0] && pick(e.target.files[0]) });
    const drop = h("label", { class: `scan-drop${file ? " has-file" : ""}${fileError ? " has-error" : ""}`, for: "scan-file", tabindex: "0", role: "button", "aria-label": file ? `선택한 영상 ${file.name}, 눌러서 다른 영상 선택` : "영상 파일 선택",
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } } });
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    drop.addEventListener("dragenter", (e) => { stop(e); drop.classList.add("is-over"); });
    drop.addEventListener("dragover", (e) => { stop(e); drop.classList.add("is-over"); });
    drop.addEventListener("dragleave", (e) => { stop(e); if (!drop.contains(e.relatedTarget)) drop.classList.remove("is-over"); });
    drop.addEventListener("drop", (e) => { stop(e); drop.classList.remove("is-over"); const f = e.dataTransfer.files[0]; if (f) pick(f); });

    if (file) {
      const meta = h("p", { class: "t-small num" }, `${fmtMB(file.size)}${file.demo ? " · 데모용 가상 파일" : ""}`);
      const preview = file.url
        ? h("video", { class: "scan-video", src: file.url, muted: true, playsinline: true, preload: "metadata", "aria-label": "선택한 영상 미리보기" })
        : h("div", { class: "scan-video scan-video-demo" }, icon("video", 26));
      if (file.url) preview.addEventListener("loadedmetadata", () => {
        const d = preview.duration;
        if (isFinite(d)) meta.textContent = `${fmtMB(file.size)} · ${Math.floor(d / 60)}분 ${Math.round(d % 60)}초`;
        if (isFinite(d) && d < 15) meta.append(h("span", { class: "scan-warn-inline" }, icon("warning", 13), " 15초보다 짧아 장면이 부족할 수 있어요"));
      });
      drop.append(preview, h("div", { class: "scan-file-info" }, h("p", { class: "t-h3" }, file.name), meta, h("span", { class: "btn btn-ghost btn-sm scan-change" }, "다른 영상 선택")));
    } else {
      drop.append(
        h("span", { class: "empty-icon" }, icon("video", 22)),
        h("p", { class: "empty-title" }, "아직 선택한 영상이 없어요"),
        h("p", { class: "t-small" }, "영상을 여기로 끌어다 놓거나 눌러서 선택하세요"),
        h("span", { class: "btn btn-secondary btn-sm" }, icon("upload", 14), "파일 선택"),
      );
    }

    const real = isReal();
    const failToggle = real ? null : h("label", { class: "scan-demo-toggle" },
      h("input", { type: "checkbox", checked: failDemo, onchange: (e) => { failDemo = e.target.checked; } }),
      h("span", {}, "분석 실패 시나리오로 보기 ", badge("데모", "outline")),
    );

    body.append(h("section", { class: "panel scan-panel" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "촬영한 영상을 선택하세요"), h("span", { class: "t-small" }, "MP4 · MOV · WEBM · M4V, 최대 500MB")),
      api.online ? null : h("p", { class: "t-small scan-offline" }, icon("info", 13), " 서버에 연결되지 않아 업로드한 영상은 분석되지 않고 예시 결과만 보여드려요. ", h("code", {}, "python app.py"), "로 서버를 켜고 열어 주세요."),
      input, drop,
      fileError ? h("div", { class: "alert alert-danger scan-error", role: "alert" }, icon("warning", 16),
        h("div", {}, h("b", {}, fileError.title), h("p", { class: "scan-error-body" }, fileError.body),
          h("button", { class: "btn btn-secondary btn-sm", onclick: () => input.click() }, "다시 선택"))) : null,
      h("div", { class: "scan-actions scan-actions-split" },
        h("div", { class: "scan-actions-left" },
          h("button", { class: "btn btn-ghost btn-sm", onclick: () => pick({ name: "매장_한바퀴_데모.mp4", size: 148 * 1024 * 1024 }) }, icon("sparkle", 14), "예시 영상으로 해보기"),
          failToggle,
        ),
        h("div", { class: "scan-actions-right" },
          h("button", { class: "btn btn-ghost", onclick: () => go("guide") }, icon("chevron-left", 15), "촬영 안내"),
          h("button", { class: "btn btn-primary", disabled: !file, onclick: () => go("upload") }, icon("upload", 15), "업로드 시작"),
        ),
      ),
    ));
  }

  const isReal = () => api.online && !!file?.raw;

  // ③ 업로드 — 서버가 있으면 실제 POST /scan/upload, 아니면 진행만 흉내
  function renderUpload() {
    const bar = h("span", { style: { width: "0%" } });
    const pctEl = h("span", { class: "num scan-pct" }, "0%");
    const sizeEl = h("p", { class: "t-small num" });
    body.append(h("section", { class: "panel scan-panel scan-center", role: "status", "aria-live": "polite" },
      h("span", { class: "empty-icon" }, icon("upload", 22)),
      h("h2", { class: "t-h2" }, "영상을 올리는 중이에요"),
      h("p", { class: "t-small scan-fname" }, file.name),
      h("div", { class: "scan-progress-row" }, h("div", { class: "progress scan-progress" }, bar), pctEl),
      sizeEl,
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => { clearTimers(); api.abortScanUpload(); toast("업로드를 취소했어요"); go("select"); } }, "취소"),
    ));
    const show = (p, sent) => {
      bar.style.width = `${(p * 100).toFixed(1)}%`;
      pctEl.textContent = `${Math.round(p * 100)}%`;
      sizeEl.textContent = `${fmtMB(file.size)} 중 ${fmtMB(sent)} 전송`;
    };
    if (isReal()) {
      show(0, 0);
      const name = file.name.replace(/\.[^.]+$/, "");
      api.uploadScan(file.raw, name, (p, sent) => alive && show(p, sent))
        .then((res) => { if (!alive || step !== "upload") return; scanId = res.scan_id; show(1, file.size); later(() => go("analyze"), 250); })
        .catch((e) => {
          if (!alive || e.aborted) return;
          fileError = { title: "업로드하지 못했어요", body: e.message };
          go("select");
        });
      return;
    }
    const total = Math.min(5200, Math.max(2200, file.size / (40 * 1024 * 1024) * 1000));
    const start = performance.now();
    const tick = () => {
      const p = Math.min(1, (performance.now() - start) / total);
      const eased = 1 - Math.pow(1 - p, 1.6);
      bar.style.width = `${(eased * 100).toFixed(1)}%`;
      pctEl.textContent = `${Math.round(eased * 100)}%`;
      sizeEl.textContent = `${fmtMB(file.size)} 중 ${fmtMB(file.size * eased)} 전송`;
      if (p < 1) later(tick, 90); else later(() => go("analyze"), 300);
    };
    tick();
  }

  // ④ 분석·재구성
  function renderAnalyze() {
    analysisFailed = false;
    renderSteps();
    const states = STAGES.map(() => "pending");
    const real = scanId != null;
    const list = h("ol", { class: "scan-stages" });
    const failBox = h("div");
    const cancelBtn = h("button", { class: "btn btn-ghost btn-sm", onclick: () => { clearTimers(); pollSignal.cancelled = true; toast(real ? "화면을 닫았어요. 서버에서는 분석이 계속돼요." : "분석을 멈췄어요"); go("select"); } }, real ? "기다리지 않기" : "분석 취소");
    const draw = () => list.replaceChildren(...STAGES.map((s, i) => {
      const st = states[i];
      const mark = st === "done" ? icon("check", 14) : st === "running" ? h("span", { class: "spinner" }) : st === "fail" ? icon("x", 14) : h("span", { class: "scan-stage-num" }, String(i + 1));
      const label = { pending: "대기", running: "진행 중", done: "완료", fail: "실패" }[st];
      return h("li", { class: `scan-stage is-${st}` },
        h("span", { class: "scan-stage-mark" }, mark),
        h("div", {}, h("p", { class: "t-h3" }, s.label), h("p", { class: "t-small" }, s.desc)),
        h("span", { class: "scan-stage-state t-tiny" }, label),
      );
    }));
    draw();
    body.append(h("section", { class: "panel scan-panel", "aria-live": "polite" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "공간을 분석하고 있어요"), h("span", { class: "t-small" }, real ? `스캔 #${scanId} · 영상 길이에 따라 수십 초~몇 분 걸려요` : "보통 1~3분 걸려요 (데모는 몇 초)")),
      list, failBox,
      h("div", { class: "scan-actions" }, cancelBtn),
    ));
    const showFail = (title, msg) => {
      analysisFailed = true;
      draw();
      renderSteps();
      cancelBtn.remove();
      failBox.replaceChildren(h("div", { class: "alert alert-danger scan-error", role: "alert" }, icon("warning", 16),
        h("div", {},
          h("b", {}, title),
          h("p", { class: "scan-error-body" }, msg),
          h("p", { class: "t-small scan-tips-head" }, "다시 찍을 때 이렇게 해 보세요"),
          h("ul", { class: "scan-retry-tips" },
            h("li", {}, "매장 조명을 모두 켜고 밝은 시간대에 찍기"),
            h("li", {}, "걷는 속도를 절반으로 줄이고, 휴대폰을 두 손으로 잡기"),
            h("li", {}, "흰 벽만 길게 찍지 말고 진열대·모서리가 함께 보이게 찍기"),
          ),
          h("div", { class: "scan-actions" },
            h("button", { class: "btn btn-secondary btn-sm", onclick: () => { file = null; go("select"); } }, "다른 영상 선택"),
          ),
        )));
    };
    if (real) {
      // 서버는 단계별 진행률을 주지 않는다(pending → running → done/failed). running 동안은
      // 걸린 시간에 맞춰 단계 표시만 앞으로 옮기고, 마지막 단계는 done이 와야 끝난다.
      pollSignal.cancelled = false;
      const t0 = performance.now();
      const advance = (status) => {
        const secs = (performance.now() - t0) / 1000;
        const upto = status === "pending" ? 0 : Math.min(STAGES.length - 1, 1 + Math.floor(secs / 8));
        STAGES.forEach((_, i) => { states[i] = i < upto ? "done" : i === upto ? "running" : "pending"; });
        draw();
      };
      advance("pending");
      api.poll(`/scan/${scanId}.json`, { interval: 1500, signal: pollSignal, onTick: (b) => alive && advance(b.status) })
        .then((b) => {
          if (!alive || step !== "analyze") return;
          if (b.status === "failed") {
            const i = Math.max(0, states.indexOf("running"));
            states[i] = "fail";
            scanError = b.error;
            showFail("영상에서 공간을 재구성하지 못했어요", b.error || "알 수 없는 오류");
            return;
          }
          states.fill("done");
          draw();
          scanData = b;
          later(() => go("result"), 350);
        })
        .catch((e) => { if (alive && !e.aborted) { states[Math.max(0, states.indexOf("running"))] = "fail"; showFail("서버와 연결이 끊겼어요", e.message); } });
      return;
    }
    const durations = [1100, 1500, 1400, 1100, 900];
    const run = (i) => {
      if (i >= STAGES.length) { later(() => go("result"), 350); return; }
      states[i] = "running";
      draw();
      later(() => {
        if (failDemo && STAGES[i].key === "features") {
          states[i] = "fail";
          analysisFailed = true;
          draw();
          renderSteps();
          cancelBtn.remove();
          failBox.replaceChildren(h("div", { class: "alert alert-danger scan-error", role: "alert" }, icon("warning", 16),
            h("div", {},
              h("b", {}, "특징점 매칭 단계에서 분석이 멈췄어요"),
              h("p", { class: "scan-error-body" }, "영상이 어둡거나 흔들려 특징점을 충분히 찾지 못했어요. 장면끼리 겹치는 무늬·모서리가 부족하면 3D 점을 계산할 수 없어요."),
              h("p", { class: "t-small scan-tips-head" }, "다시 찍을 때 이렇게 해 보세요"),
              h("ul", { class: "scan-retry-tips" },
                h("li", {}, "매장 조명을 모두 켜고 밝은 시간대에 찍기"),
                h("li", {}, "걷는 속도를 절반으로 줄이고, 휴대폰을 두 손으로 잡기"),
                h("li", {}, "흰 벽만 길게 찍지 말고 진열대·모서리가 함께 보이게 찍기"),
                h("li", {}, "같은 곳을 2~3초씩 겹쳐서 지나가기"),
              ),
              h("div", { class: "scan-actions" },
                h("button", { class: "btn btn-primary btn-sm", onclick: () => go("analyze") }, icon("restart", 14), "다시 시도"),
                h("button", { class: "btn btn-secondary btn-sm", onclick: () => { file = null; go("select"); } }, "다른 영상 선택"),
                failDemo ? h("span", { class: "t-tiny" }, "데모: 실패 시나리오가 켜져 있으면 다시 시도해도 실패해요") : null,
              ),
            )));
          return;
        }
        states[i] = "done";
        draw();
        run(i + 1);
      }, durations[i]);
    };
    run(0);
  }

  // ⑤ 결과 — 실제 재구성 결과 (서버)
  function renderRealResult() {
    const geo = analyzeCloud(scanData.points || []);
    const stageEl = h("div", { class: "stage scan-3d" });
    const ratio = geo.ratio; // 세로 / 가로 (점군의 수평 두 축 비율)
    const mk = (label, key, value, hint) => {
      const id = `scan-dim-${key}`;
      const inp = h("input", { id, type: "number", min: 4, max: 60, step: 0.1, value: value.toFixed(1), inputmode: "decimal", "aria-describedby": `${id}-hint` });
      return { inp, el: h("div", { class: "field scan-dim" },
        h("label", { class: "field-label", for: id }, label, h("span", { class: "t-tiny num", id: `${id}-hint` }, hint)),
        h("div", { class: "input-group" }, inp, h("span", { class: "unit" }, "m")),
      ) };
    };
    const w0 = 10;
    const wIn = mk("가로 (긴 벽) 실측", "w", w0, "줄자로 잰 값을 넣어 주세요");
    const hIn = mk("세로", "h", Math.min(60, Math.max(4, w0 * ratio)), `점군 비율 1 : ${ratio.toFixed(2)}로 자동 계산`);
    let heightTouched = false;
    hIn.inp.addEventListener("input", () => { heightTouched = true; });
    wIn.inp.addEventListener("input", () => {
      const w = parseFloat(wIn.inp.value);
      if (!heightTouched && w > 0) hIn.inp.value = Math.min(60, Math.max(4, w * ratio)).toFixed(1);
    });
    const dimErr = h("p", { class: "scan-dim-err", role: "alert" });
    const meshLabel = { poisson: "Poisson 표면", ball_pivoting: "Ball-pivoting 표면" }[scanData.mesh_method] || null;
    body.append(
      h("div", { class: "alert alert-info scan-demo-banner", role: "note" }, icon("info", 17),
        h("div", {}, h("b", {}, `업로드한 영상(${file?.name || scanData.name})으로 서버에서 재구성한 결과예요.`), " 휴대폰 영상 한 대로 만든 점군에는 실제 축척이 없어서, 치수는 아래에서 실측값으로 맞춰 주세요.")),
      h("div", { class: "scan-result" },
        h("section", { class: "panel scan-viewer" },
          h("div", { class: "scan-viewer-head" },
            h("div", {}, h("h2", { class: "t-h2" }, "재구성된 공간"), h("p", { class: "t-small" }, "드래그해서 돌리고, 스크롤해서 확대해요")),
            badge(`스캔 #${scanData.id}`, "outline", "info"),
          ),
          stageEl,
          h("div", { class: "scan-legend t-tiny" },
            h("span", {}, h("i", { class: "scan-sw scan-sw-pt" }), "인식된 점 (높이별 색)"),
            meshLabel ? h("span", {}, h("i", { class: "scan-sw scan-sw-floor" }), meshLabel) : null,
            h("span", {}, "세로축은 점이 가장 얇게 퍼진 방향으로 추정했어요"),
          ),
        ),
        h("aside", { class: "panel scan-side" },
          h("section", { class: "section" },
            h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "치수 확인"), badge("실측 필요", "warn", "warning")),
            h("p", { class: "t-small scan-side-lead" }, "점군에서 바닥 가로·세로 비율만 알 수 있어요. 긴 벽 길이를 재서 넣으면 세로를 비율로 맞춰 드려요."),
            wIn.el, hIn.el, dimErr,
          ),
          h("section", { class: "section" },
            h("dl", { class: "kv-list" },
              h("div", { class: "kv" }, h("dt", {}, "인식된 점"), h("dd", { class: "num" }, `${(scanData.point_count || 0).toLocaleString()}개`)),
              h("div", { class: "kv" }, h("dt", {}, "복원된 카메라 위치"), h("dd", { class: "num" }, `${scanData.camera_count ?? "-"}개`)),
              h("div", { class: "kv" }, h("dt", {}, "표면(메시)"), h("dd", {}, meshLabel || "없음 · 점군만")),
            ),
            (scanData.point_count || 0) < 2000 ? h("p", { class: "t-small scan-warn-inline" }, icon("warning", 13), " 점이 적어 형태가 부정확할 수 있어요. 더 천천히, 밝게 다시 찍어 보세요.") : null,
          ),
          h("section", { class: "section scan-side-actions" },
            h("button", { class: "btn btn-primary btn-block", onclick: () => {
              const w = parseFloat(wIn.inp.value), hh = parseFloat(hIn.inp.value);
              const bad = [[w, wIn.inp], [hh, hIn.inp]].filter(([v]) => !(v >= 4 && v <= 60));
              for (const i of [wIn.inp, hIn.inp]) i.removeAttribute("aria-invalid");
              if (bad.length) {
                bad.forEach(([, i]) => i.setAttribute("aria-invalid", "true"));
                dimErr.textContent = "가로·세로는 4m에서 60m 사이로 입력해 주세요.";
                bad[0][1].focus();
                return;
              }
              store.seller.scan = { width: Math.round(w * 10) / 10, height: Math.round(hh * 10) / 10 };
              location.hash = "#/seller/editor?fromScan=1";
            } }, icon("edit", 15), "이 치수로 배치 편집 시작"),
            h("a", { class: "btn btn-ghost btn-block", href: `/scan/${scanData.id}`, target: "_blank", rel: "noopener" }, "서버 스캔 결과 페이지 열기"),
            h("button", { class: "btn btn-ghost btn-block", onclick: () => { file = null; go("select"); } }, icon("restart", 14), "다시 스캔"),
          ),
        ),
      ),
    );
    requestAnimationFrame(() => alive && step === "result" && buildRealScene(stageEl, geo));
  }

  function buildRealScene(stageEl, geo) {
    stage = createStage(stageEl, { fov: 32, position: [17, 19, 25], target: [0, 0, 0], minDistance: 4, maxDistance: 80, maxPolar: 1.45, shadows: false });
    stage.scene.add(new THREE.HemisphereLight("#ffffff", "#d8d0c4", 1.2));
    const dir = new THREE.DirectionalLight("#ffffff", 1.1);
    dir.position.set(8, 14, 6);
    stage.scene.add(dir);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(geo.positions, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(geo.colors, 3));
    stage.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.08, vertexColors: true, sizeAttenuation: true })));
    if (scanData.mesh_vertices?.length && scanData.mesh_faces?.length) {
      const mg = new THREE.BufferGeometry();
      mg.setAttribute("position", new THREE.Float32BufferAttribute(geo.transform(scanData.mesh_vertices), 3));
      mg.setIndex(scanData.mesh_faces.flat());
      mg.computeVertexNormals();
      stage.scene.add(new THREE.Mesh(mg, new THREE.MeshStandardMaterial({ color: "#c9c2b6", roughness: 0.9, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })));
    }
    const { W, D } = geo;
    const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-W / 2, -D / 2], [W / 2, -D / 2], [W / 2, D / 2], [-W / 2, D / 2]].map(([x, z]) => new THREE.Vector3(x, geo.floor + 0.01, z))), new THREE.LineBasicMaterial({ color: "#4E5BC6", transparent: true, opacity: 0.7 }));
    stage.scene.add(outline);
    stage.labels.add("dim-w", h("span", { class: "scan-dim-label num" }, "가로 (실측으로 입력)"), new THREE.Vector3(0, geo.floor + 0.1, D / 2 + 0.9));
    stage.labels.add("dim-h", h("span", { class: "scan-dim-label num" }, `세로 = 가로 × ${geo.ratio.toFixed(2)}`), new THREE.Vector3(W / 2 + 1.2, geo.floor + 0.1, 0));
    stage.start();
  }

  // ⑤ 결과 — 예시 점군
  function renderResult() {
    if (scanData) return renderRealResult();
    const stageEl = h("div", { class: "stage scan-3d" });
    const dimInput = (label, est, err, key) => {
      const id = `scan-dim-${key}`;
      const inp = h("input", { id, type: "number", min: 4, max: 60, step: 0.1, value: est.toFixed(1), inputmode: "decimal", "aria-describedby": `${id}-hint` });
      return { inp, el: h("div", { class: "field scan-dim" },
        h("label", { class: "field-label", for: id }, label, h("span", { class: "t-tiny num", id: `${id}-hint` }, `추정 ${est.toFixed(1)}m · 범위 ${(est - err).toFixed(1)}–${(est + err).toFixed(1)}m`)),
        h("div", { class: "input-group" }, inp, h("span", { class: "unit" }, "m")),
      ) };
    };
    const wIn = dimInput("가로 (긴 벽)", EST.width, EST.widthErr, "w");
    const hIn = dimInput("세로", EST.height, EST.heightErr, "h");
    const dimErr = h("p", { class: "scan-dim-err", role: "alert" });
    const focusBtn = (label, target, pos) => h("button", { class: "scan-issue", onclick: () => stage?.flyTo(target, pos) }, label);
    const issues = [
      { title: "유리창 반사", body: "북쪽 벽 왼쪽(창가) 점이 비어 있거나 튀어요. 실제 벽 위치와 창 폭을 확인해 주세요.", target: [-4, 1.5, -6], pos: [-4, 9, 8] },
      { title: "어두운 구석", body: "남서쪽 모서리의 바닥 점이 적어 모서리 위치가 ±0.5m 정도 흔들려요.", target: [-7.5, 0, 4.5], pos: [-1, 10, 16] },
    ];
    body.append(
      h("div", { class: "alert alert-warn scan-demo-banner", role: "note" }, icon("info", 17),
        h("div", {}, h("b", {}, "예시 스캔 결과 — 업로드한 영상으로 만든 결과가 아닙니다."), " 이 프로토타입에는 영상 → 3D 재구성이 연결돼 있지 않아 미리 만든 예시 공간을 보여드려요.")),
      h("div", { class: "scan-result" },
        h("section", { class: "panel scan-viewer" },
          h("div", { class: "scan-viewer-head" },
            h("div", {}, h("h2", { class: "t-h2" }, "재구성된 공간"), h("p", { class: "t-small" }, "드래그해서 돌리고, 스크롤해서 확대해요")),
            badge("예시 데이터", "outline", "info"),
          ),
          stageEl,
          h("div", { class: "scan-legend t-tiny" },
            h("span", {}, h("i", { class: "scan-sw scan-sw-pt" }), "인식된 점"),
            h("span", {}, h("i", { class: "scan-sw scan-sw-floor" }), "추정 바닥면"),
            h("span", {}, icon("warning", 13), "불확실 구역"),
          ),
        ),
        h("aside", { class: "panel scan-side" },
          h("section", { class: "section" },
            h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "치수 확인"), badge("실측 확인 필요", "warn", "warning")),
            h("p", { class: "t-small scan-side-lead" }, "영상만으로는 실제 길이를 정확히 알 수 없어요. 줄자로 잰 값이 있으면 고쳐 주세요."),
            wIn.el, hIn.el,
            h("div", { class: "kv" }, h("dt", {}, "천장 높이 (참고)"), h("dd", { class: "num" }, `${EST.ceiling.toFixed(1)}m ± ${EST.ceilingErr}m`)),
            dimErr,
          ),
          h("section", { class: "section" },
            h("h3", { class: "t-h3 scan-issues-head" }, `인식이 불확실한 구역 ${issues.length}곳`),
            h("ul", { class: "scan-issues" }, ...issues.map((it) => h("li", {},
              focusBtn(h("span", { class: "scan-issue-inner" }, icon("warning", 15), h("span", {}, h("b", {}, it.title), h("span", { class: "t-small" }, it.body)), icon("eye", 15)), it.target, it.pos),
            ))),
          ),
          h("section", { class: "section scan-side-actions" },
            h("button", { class: "btn btn-primary btn-block", onclick: () => {
              const w = parseFloat(wIn.inp.value), hh = parseFloat(hIn.inp.value);
              const bad = [[w, wIn.inp], [hh, hIn.inp]].filter(([v]) => !(v >= 4 && v <= 60));
              for (const i of [wIn.inp, hIn.inp]) i.removeAttribute("aria-invalid");
              if (bad.length) {
                bad.forEach(([, i]) => i.setAttribute("aria-invalid", "true"));
                dimErr.textContent = "가로·세로는 4m에서 60m 사이로 입력해 주세요.";
                bad[0][1].focus();
                return;
              }
              store.seller.scan = { width: Math.round(w * 10) / 10, height: Math.round(hh * 10) / 10 };
              location.hash = "#/seller/editor?fromScan=1";
            } }, icon("edit", 15), "이 치수로 배치 편집 시작"),
            h("button", { class: "btn btn-ghost btn-block", onclick: () => { file = null; go("select"); } }, icon("restart", 14), "다시 스캔"),
          ),
          h("p", { class: "t-tiny scan-integration" },
            "실제 연동: 기존 Flask ", h("code", {}, "POST /scan/upload"), "(영상) → ", h("code", {}, "scan_id"), " → ", h("code", {}, "GET /scan/<id>.json"),
            "을 폴링해 status(pending·running·done·failed), error, point_count, camera_count, points([[x,y,z], …]), 있으면 mesh_vertices·mesh_faces를 받아요. 휴대폰 영상 한 대로 재구성해 점군에 실제 축척이 없으므로 치수는 이 화면에서 사람이 확인해야 해요."),
        ),
      ),
    );
    requestAnimationFrame(() => alive && step === "result" && buildScene(stageEl, issues));
  }

  function buildScene(stageEl, issues) {
    stage = createStage(stageEl, { fov: 32, position: [13, 15, 19], target: [0, 0.8, 0], minDistance: 8, maxDistance: 60, maxPolar: 1.35, shadows: false });
    stage.scene.add(new THREE.HemisphereLight("#ffffff", "#d8d0c4", 1.2));
    const { points, colors } = demoCloud();
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    stage.scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, sizeAttenuation: true })));
    const W = EST.width, H = EST.height;
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ color: "#4E5BC6", transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }));
    plane.rotation.x = -Math.PI / 2;
    plane.position.y = -0.01;
    stage.scene.add(plane);
    const outline = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-W / 2, -H / 2], [W / 2, -H / 2], [W / 2, H / 2], [-W / 2, H / 2]].map(([x, z]) => new THREE.Vector3(x, 0.01, z))), new THREE.LineBasicMaterial({ color: "#4E5BC6", transparent: true, opacity: 0.7 }));
    stage.scene.add(outline);
    // 불확실 구역 표시 (점선 사각형 + HTML 라벨)
    const marks = [
      { c: [-5, 1.6, -6.05], w: 6, hgt: 2, vertical: true },
      { c: [-7.5, 0.02, 4.5], w: 3.2, hgt: 3, vertical: false },
    ];
    marks.forEach((m, i) => {
      const geo = m.vertical ? new THREE.PlaneGeometry(m.w, m.hgt) : new THREE.PlaneGeometry(m.w, m.hgt).rotateX(-Math.PI / 2);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineDashedMaterial({ color: "#a8701c", dashSize: 0.25, gapSize: 0.18 }));
      edges.computeLineDistances();
      edges.position.set(...m.c);
      stage.scene.add(edges);
      const it = issues[i];
      stage.labels.add(`issue-${i}`, h("button", { class: "scan-scene-label", onclick: () => stage.flyTo(it.target, it.pos) }, icon("warning", 13), it.title), new THREE.Vector3(m.c[0], m.vertical ? m.c[1] + m.hgt / 2 + 0.3 : 0.8, m.c[2]));
    });
    stage.labels.add("dim-w", h("span", { class: "scan-dim-label num" }, `가로 ${W.toFixed(1)}m (추정)`), new THREE.Vector3(0, 0.1, H / 2 + 0.9));
    stage.labels.add("dim-h", h("span", { class: "scan-dim-label num" }, `세로 ${H.toFixed(1)}m (추정)`), new THREE.Vector3(W / 2 + 1.2, 0.1, 0));
    stage.start();
  }

  function disposeStage() { stage?.dispose(); stage = null; }

  go("guide");

  return () => {
    alive = false;
    pollSignal.cancelled = true;
    api.abortScanUpload();
    clearTimers();
    disposeStage();
    if (file?.url) URL.revokeObjectURL(file.url);
  };
}

// 서버 점군([[x,y,z], …])을 화면용으로 정리한다. 축척·방향이 없는 재구성이라
// ① 중앙값으로 가운데 맞추고 ② 2–98% 범위로 이상치를 무시한 크기를 재고
// ③ 가장 얇게 퍼진 축을 위(y)로 보고 ④ 긴 수평 축이 18 단위가 되게 늘린다.
export function analyzeCloud(points) {
  const n = points.length;
  if (!n) return { positions: [], colors: [], W: 18, D: 12, ratio: 12 / 18, floor: 0, transform: () => [] };
  const q = (arr, t) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(t * (arr.length - 1))))];
  const axes = [0, 1, 2].map((k) => {
    const v = points.map((p) => p[k]).sort((a, b) => a - b);
    return { k, mid: q(v, 0.5), lo: q(v, 0.02), hi: q(v, 0.98), span: q(v, 0.98) - q(v, 0.02) || 1e-6 };
  });
  const byspan = [...axes].sort((a, b) => a.span - b.span);
  const up = byspan[0], short = byspan[1], long = byspan[2];
  const scale = 18 / long.span;
  const W = 18, D = short.span * scale;
  const yLo = (up.lo - up.mid) * scale, yHi = (up.hi - up.mid) * scale;
  const floor = yLo;
  const transform = (pts) => {
    const out = new Array(pts.length * 3);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      out[i * 3] = (p[long.k] - (long.lo + long.hi) / 2) * scale;
      out[i * 3 + 1] = (p[up.k] - up.mid) * scale;
      out[i * 3 + 2] = (p[short.k] - (short.lo + short.hi) / 2) * scale;
    }
    return out;
  };
  const positions = transform(points);
  const colors = new Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = Math.min(1, Math.max(0, (positions[i * 3 + 1] - yLo) / ((yHi - yLo) || 1)));
    // 바닥은 따뜻한 회색, 위로 갈수록 남색
    colors[i * 3] = 0.72 - 0.42 * t; colors[i * 3 + 1] = 0.68 - 0.32 * t; colors[i * 3 + 2] = 0.62 + 0.16 * t;
  }
  return { positions, colors, W, D, ratio: D / W, floor, transform };
}

// 18×12m 매장을 흉내 낸 예시 점군 — 바닥·벽·기둥·창고, 창가와 남서쪽 구석은 일부러 성기게.
function demoCloud() {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const n = (s) => (rnd() + rnd() + rnd() - 1.5) * s;
  const W = 18, H = 12, CEIL = 3;
  const P = [], C = [];
  const add = (x, y, z, tone = 0.62, amber = 0) => {
    P.push(x + n(0.03), y + n(0.03), z + n(0.03));
    const v = tone + n(0.08);
    C.push(Math.min(1, v + 0.06 + amber * 0.3), Math.min(1, v + 0.02 + amber * 0.12), Math.max(0, v - 0.04 - amber * 0.2));
  };
  const dark = (x, z) => x < -6 && z > 3; // 남서쪽 어두운 구석
  for (let i = 0; i < 9000; i++) {
    const x = (rnd() - 0.5) * W, z = (rnd() - 0.5) * H;
    if (dark(x, z) && rnd() < 0.75) continue;
    add(x, 0, z, 0.72);
  }
  const wall = (count, fn) => { for (let i = 0; i < count; i++) fn(rnd(), rnd()); };
  // 북쪽 벽 (z = -6) — 창가 구간(x -8 ~ -2, 높이 0.6~2.6)은 반사로 비고 튐
  wall(3200, (u, v) => {
    const x = (u - 0.5) * W, y = v * CEIL;
    const glass = x > -8 && x < -2 && y > 0.6 && y < 2.6;
    if (glass) { if (rnd() < 0.2) add(x, y, -H / 2 + n(0.6) + 0.4, 0.55, 1); return; }
    add(x, y, -H / 2, 0.58);
  });
  wall(2200, (u, v) => add(-W / 2, v * CEIL, (u - 0.5) * H, 0.55)); // 서쪽 벽
  wall(1400, (u, v) => { const z = (u - 0.5) * H; if (dark(-8, z) && rnd() < 0.5) return; add(W / 2, v * CEIL * 0.6, z, 0.52); }); // 동쪽 (낮게 찍힘)
  wall(1400, (u, v) => { const x = (u - 0.5) * W; if (x > -7.8 && x < -5.4 && v < 0.85) return; add(x, v * CEIL * 0.55, H / 2, 0.5); }); // 남쪽, 입구 뚫림
  const boxPts = (cx, cz, w, d, hgt, count, tone) => {
    for (let i = 0; i < count; i++) {
      const f = Math.floor(rnd() * 5), u = rnd() - 0.5, v = rnd();
      if (f === 0) add(cx + u * w, v * hgt, cz - d / 2, tone);
      else if (f === 1) add(cx + u * w, v * hgt, cz + d / 2, tone);
      else if (f === 2) add(cx - w / 2, v * hgt, cz + u * d, tone);
      else if (f === 3) add(cx + w / 2, v * hgt, cz + u * d, tone);
      else add(cx + u * w, hgt, cz + (rnd() - 0.5) * d, tone + 0.08);
    }
  };
  boxPts(3.6, 0.8, 0.6, 0.6, CEIL, 500, 0.6); // 기둥
  boxPts(7.8, 0.6, 2, 2.4, 2.35, 900, 0.56); // 창고
  boxPts(0.6, 3.3, 3.2, 1, 0.9, 500, 0.66); // 진열대
  // 흩어진 이상치 몇 개 (실제 재구성에서도 남는다)
  for (let i = 0; i < 120; i++) add((rnd() - 0.5) * W * 1.1, rnd() * CEIL * 1.2, (rnd() - 0.5) * H * 1.1, 0.5);
  return { points: P, colors: C };
}
