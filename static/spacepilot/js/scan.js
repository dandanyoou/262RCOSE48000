// 영상 기반 동선 스캔 — 촬영 안내 → 영상 선택 → 업로드 → 사람 추적 → 결과.
// 매장 영상을 POST /api/tracks로 올리면 서버가 YOLO로 사람을 찾고 한 명씩 따라가
// 동선을 긋는다(prototypes/person_tracking_demo.py). GET /api/tracks/<id>를 폴링해
// 단계·진행률을 보여주고, 끝나면 동선을 얹은 영상과 동선 지도를 보여준다.
// 서버 없이 열면 분석할 수 없어서 업로드를 막는다 — 가짜 결과는 보여주지 않는다.

import { h, icon, badge, toast, segmented } from "./ui.js";
import { api } from "./api.js";

const ACCEPT = ["mp4", "mov", "webm", "m4v"];
const MAX_BYTES = 500 * 1024 * 1024;
const STEPS = [
  { key: "guide", label: "촬영 안내" },
  { key: "select", label: "영상 선택" },
  { key: "upload", label: "업로드" },
  { key: "analyze", label: "사람 추적" },
  { key: "result", label: "결과 확인" },
];
// 서버가 알려주는 단계(stage) 순서 그대로
const STAGES = [
  { key: "detect", label: "사람 인식·추적", desc: "초당 10장씩 보면서 사람을 찾고, 같은 사람을 이어서 따라가요" },
  { key: "clean", label: "동선 정리", desc: "잘못 이어진 동선은 끊고, 잠깐 가려져 끊긴 동선은 다시 이어요" },
  { key: "look", label: "진열물·직원 구분", desc: "마네킹 같은 진열물을 빼고, 직원 색을 골랐다면 직원을 갈라내요" },
  { key: "render", label: "영상·지도 그리기", desc: "동선을 얹은 영상과 전체 동선 지도를 만들어요" },
];
const STAFF_COLORS = [
  ["", "구분 안 함"], ["black", "검정"], ["white", "흰색"], ["red", "빨강"], ["orange", "주황"],
  ["yellow", "노랑"], ["green", "초록"], ["blue", "파랑"], ["purple", "보라"], ["pink", "분홍"],
];

const fmtMB = (b) => (b >= 1024 * 1024 * 1024 ? `${(b / 1024 ** 3).toFixed(1)}GB` : `${Math.max(0.1, b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0)}MB`);
const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${s}초`);

// 촬영 안내용 작은 선 그림 (64×48)
const ART = {
  fixed: '<rect x="22" y="8" width="20" height="14" rx="2"/><circle cx="32" cy="15" r="3.5"/><path d="M32 22v8M32 30 20 42M32 30l12 12M32 30v12"/>',
  high: '<path d="M8 10h14l4 6"/><rect x="24" y="14" width="12" height="8" rx="1.5" transform="rotate(28 30 18)"/><path d="M36 24 54 42M34 27 30 42" stroke-dasharray="2 2"/><circle cx="42" cy="40" r="2.5"/><path d="M8 44h48"/>',
  light: '<path d="M32 6v6M20 10l3 4M44 10l-3 4"/><path d="M24 22a8 8 0 1 1 16 0c0 4-3 5-3 9h-10c0-4-3-5-3-9z"/><path d="M28 35h8M29 39h6"/>',
  time: '<circle cx="32" cy="24" r="14"/><path d="M32 16v8l6 4"/><path d="M14 44h36"/>',
  people: '<circle cx="22" cy="16" r="4"/><path d="M15 34v-6a7 7 0 0 1 14 0v6"/><circle cx="42" cy="18" r="3.5"/><path d="M36 34v-5a6 6 0 0 1 12 0v5"/><path d="M12 42c8-4 14 2 22-1s10-3 18 0" stroke-dasharray="3 2"/>',
};
const art = (k) => h("span", { class: "scan-art", "aria-hidden": "true", html: `<svg viewBox="0 0 64 48" width="64" height="48" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ART[k]}</svg>` });

export function mount(root, params = {}) {
  let alive = true;
  let step = "guide";
  let file = null; // { name, size, url, raw }
  let fileError = null;
  let staffColor = "";
  let analysisFailed = false;
  let trackId = null;
  let track = null; // GET /api/tracks/<id> 결과 (done일 때)
  const pollSignal = { cancelled: false };

  const stepper = h("ol", { class: "scan-steps", "aria-label": "스캔 단계" });
  const body = h("div", { class: "scan-body" });
  root.append(h("div", { class: "scan" },
    h("header", { class: "scan-head" },
      h("p", { class: "t-overline" }, "방문자 분석 · 영상 기반 동선 스캔"),
      h("h1", { class: "t-title" }, "매장 영상으로 방문자 동선을 추적해요"),
      h("p", { class: "t-body" }, "매장을 내려다보는 영상을 올리면, 사람을 찾아 한 명씩 따라가며 어디서 어디로 움직였는지 선으로 그려요. 얼굴이나 신원은 보지 않고 위치만 따라가요."),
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
      ["fixed", "카메라는 고정", "삼각대나 선반에 올려 두고 찍어요. 들고 걸으면 화면이 움직여서 동선이 맞지 않아요."],
      ["high", "높은 곳에서 내려다보게", "2m 이상 높이에서 매장 바닥이 넓게 보이게 두면 사람끼리 덜 가려져요."],
      ["light", "조명은 모두 켜고", "어두우면 사람을 놓쳐요. 역광이 되는 창 쪽을 향하지 않게 해요."],
      ["time", "30초 – 2분 분량", "앞에서부터 2분까지만 분석해요. 분석에는 영상 길이의 몇 배 시간이 걸려요."],
      ["people", "손님이 있을 때", "평소 운영 중인 모습을 그대로 찍어요. 직원 유니폼 색을 알려 주면 직원은 따로 빼요."],
    ];
    body.append(
      h("section", { class: "panel scan-panel" },
        h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "이렇게 찍어 주세요"), h("span", { class: "t-small" }, "가로·세로 촬영 모두 괜찮아요")),
        h("ul", { class: "scan-tips" }, ...tips.map(([k, t, d], i) => h("li", { class: "scan-tip" }, art(k), h("div", {}, h("p", { class: "t-h3" }, `${i + 1}. ${t}`), h("p", { class: "t-small" }, d))))),
        h("div", { class: "scan-actions" },
          h("button", { class: "btn btn-primary", onclick: () => go("select") }, "영상 선택하기", icon("arrow-right", 15)),
        ),
      ),
    );
  }

  // ② 영상 선택
  function validate(f) {
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (!f.name.includes(".") || !ACCEPT.includes(ext)) return { title: "지원하지 않는 파일 형식이에요", body: `“${f.name}”은(는) 영상 파일이 아니거나 지원하지 않는 형식이에요. MP4, MOV, WEBM, M4V 영상만 올릴 수 있어요.` };
    if (f.size === 0) return { title: "빈 파일이에요", body: "파일 크기가 0바이트예요. 촬영이 끝까지 저장됐는지 확인한 뒤 다시 선택해 주세요." };
    if (f.size > MAX_BYTES) return { title: "파일이 너무 커요", body: `${fmtMB(f.size)} 영상이에요. 500MB 이하로 올려 주세요. 휴대폰 카메라 설정에서 해상도를 1080p로 낮추거나 2분 이내로 다시 찍으면 돼요.` };
    return null;
  }
  function pick(f) {
    if (file?.url) URL.revokeObjectURL(file.url);
    fileError = validate(f);
    file = fileError ? null : { name: f.name, size: f.size, url: URL.createObjectURL(f), raw: f };
    trackId = null; track = null;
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
      const meta = h("p", { class: "t-small num" }, fmtMB(file.size));
      const preview = h("video", { class: "scan-video", src: file.url, muted: true, playsinline: true, preload: "metadata", "aria-label": "선택한 영상 미리보기" });
      preview.addEventListener("loadedmetadata", () => {
        const d = preview.duration;
        if (!isFinite(d)) return;
        meta.textContent = `${fmtMB(file.size)} · ${Math.floor(d / 60)}분 ${Math.round(d % 60)}초`;
        if (d > 120) meta.append(h("span", { class: "scan-warn-inline" }, icon("info", 13), " 앞 2분만 분석해요"));
        else if (d < 10) meta.append(h("span", { class: "scan-warn-inline" }, icon("warning", 13), " 10초보다 짧으면 동선이 거의 안 나와요"));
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

    const staffSel = h("select", { id: "scan-staff", class: "scan-staff-select", onchange: (e) => { staffColor = e.target.value; } },
      ...STAFF_COLORS.map(([v, label]) => h("option", { value: v, selected: v === staffColor }, label)));

    body.append(h("section", { class: "panel scan-panel" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "촬영한 영상을 선택하세요"), h("span", { class: "t-small" }, "MP4 · MOV · WEBM · M4V, 최대 500MB")),
      api.online ? null : h("p", { class: "t-small scan-offline" }, icon("info", 13), " 서버에 연결되지 않아 영상을 분석할 수 없어요. ", h("code", {}, "python app.py"), "로 서버를 켜고 열어 주세요."),
      input, drop,
      fileError ? h("div", { class: "alert alert-danger scan-error", role: "alert" }, icon("warning", 16),
        h("div", {}, h("b", {}, fileError.title), h("p", { class: "scan-error-body" }, fileError.body),
          h("button", { class: "btn btn-secondary btn-sm", onclick: () => input.click() }, "다시 선택"))) : null,
      h("div", { class: "scan-staff" },
        h("label", { class: "field-label", for: "scan-staff" }, "직원 상의 색 ", h("span", { class: "t-tiny" }, "선택 사항")),
        staffSel,
        h("p", { class: "t-small" }, "유니폼 색을 고르면 그 색 상의를 입은 사람을 직원으로 보고 손님 집계와 동선에서 빼요. 같은 색 옷을 입은 손님도 직원으로 잡힐 수 있어요."),
      ),
      h("div", { class: "scan-actions scan-actions-split" },
        h("div", { class: "scan-actions-left" }),
        h("div", { class: "scan-actions-right" },
          h("button", { class: "btn btn-ghost", onclick: () => go("guide") }, icon("chevron-left", 15), "촬영 안내"),
          h("button", { class: "btn btn-primary", disabled: !file || !api.online, onclick: () => go("upload") }, icon("upload", 15), "업로드 시작"),
        ),
      ),
    ));
  }

  // ③ 업로드 — POST /api/tracks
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
      h("button", { class: "btn btn-ghost btn-sm", onclick: () => { api.abortTrackUpload(); toast("업로드를 취소했어요"); go("select"); } }, "취소"),
    ));
    const show = (p, sent) => {
      bar.style.width = `${(p * 100).toFixed(1)}%`;
      pctEl.textContent = `${Math.round(p * 100)}%`;
      sizeEl.textContent = `${fmtMB(file.size)} 중 ${fmtMB(sent)} 전송`;
    };
    show(0, 0);
    api.uploadTrack(file.raw, file.name.replace(/\.[^.]+$/, ""), staffColor, (p, sent) => alive && show(p, sent))
      .then((res) => { if (!alive || step !== "upload") return; trackId = res.track_id; show(1, file.size); go("analyze"); })
      .catch((e) => {
        if (!alive || e.aborted) return;
        fileError = { title: "업로드하지 못했어요", body: e.message };
        go("select");
      });
  }

  // ④ 사람 추적 — 서버가 알려주는 단계와 진행률을 그대로 보여준다
  function renderAnalyze() {
    analysisFailed = false;
    renderSteps();
    let current = -1, frac = 0, failedAt = -1;
    const list = h("ol", { class: "scan-stages" });
    const failBox = h("div");
    const queueNote = h("p", { class: "t-small", role: "status" });
    const cancelBtn = h("button", { class: "btn btn-ghost btn-sm", onclick: () => { pollSignal.cancelled = true; toast("화면을 닫았어요. 서버에서는 분석이 계속돼요."); go("select"); } }, "기다리지 않기");
    const draw = () => list.replaceChildren(...STAGES.map((s, i) => {
      const st = i === failedAt ? "fail" : i < current ? "done" : i === current ? "running" : "pending";
      const mark = st === "done" ? icon("check", 14) : st === "running" ? h("span", { class: "spinner" }) : st === "fail" ? icon("x", 14) : h("span", { class: "scan-stage-num" }, String(i + 1));
      const pct = st === "running" && frac > 0 ? `${Math.round(frac * 100)}%` : null;
      return h("li", { class: `scan-stage is-${st}` },
        h("span", { class: "scan-stage-mark" }, mark),
        h("div", {}, h("p", { class: "t-h3" }, s.label), h("p", { class: "t-small" }, s.desc)),
        h("span", { class: "scan-stage-state t-tiny num" }, pct || { pending: "대기", running: "진행 중", done: "완료", fail: "실패" }[st]),
      );
    }));
    draw();
    body.append(h("section", { class: "panel scan-panel", "aria-live": "polite" },
      h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "영상 속 사람을 따라가고 있어요"), h("span", { class: "t-small" }, `분석 #${trackId} · 영상 길이의 몇 배 시간이 걸려요`)),
      queueNote, list, failBox,
      h("div", { class: "scan-actions" }, cancelBtn),
    ));
    const showFail = (title, msg) => {
      analysisFailed = true;
      failedAt = Math.max(0, current);
      draw();
      renderSteps();
      cancelBtn.remove();
      failBox.replaceChildren(h("div", { class: "alert alert-danger scan-error", role: "alert" }, icon("warning", 16),
        h("div", {},
          h("b", {}, title),
          h("p", { class: "scan-error-body" }, msg),
          h("div", { class: "scan-actions" },
            h("button", { class: "btn btn-secondary btn-sm", onclick: () => { file = null; go("select"); } }, "다른 영상 선택"),
          ),
        )));
    };
    pollSignal.cancelled = false;
    const onTick = (b) => {
      if (!alive || step !== "analyze") return;
      queueNote.textContent = b.stage === "queued" ? "다른 영상을 분석하고 있어요. 그 분석이 끝나면 바로 시작해요." : "";
      const i = STAGES.findIndex((s) => s.key === b.stage);
      if (i >= 0) { current = i; frac = b.progress || 0; }
      else if (b.status === "running" && current < 0) current = 0;   // 모델을 불러오는 동안
      draw();
    };
    api.poll(`/api/tracks/${trackId}`, { interval: 1500, signal: pollSignal, onTick })
      .then((b) => {
        if (!alive || step !== "analyze") return;
        if (b.status === "failed") return showFail("영상을 분석하지 못했어요", b.error || "알 수 없는 오류");
        current = STAGES.length;
        draw();
        track = b;
        go("result");
      })
      .catch((e) => { if (alive && !e.aborted) showFail("서버와 연결이 끊겼어요", e.message); });
  }

  // ⑤ 결과 — 동선을 얹은 영상 · 동선 지도 · 요약
  function renderResult() {
    const s = track.summary, f = track.files;
    const media = h("div", { class: "scan-media" });
    const legend = h("div", { class: "scan-legend t-tiny" });
    const views = {
      video: () => {
        media.replaceChildren(h("video", { src: f["tracked.mp4"], controls: true, autoplay: true, muted: true, loop: true, playsinline: true, "aria-label": "동선을 얹은 영상" }));
        legend.replaceChildren(...[h("span", {}, "색 선 = 손님 한 명이 지나온 길"), h("span", {}, "숫자 = 추적 번호"), s.staff_color ? h("span", {}, "흰 박스 STAFF = 직원") : null].filter(Boolean));
      },
      map: () => {
        media.replaceChildren(h("img", { src: f["paths.jpg"], alt: "사람을 지운 매장 배경 위에 그린 전체 동선 지도" }));
        legend.replaceChildren(...[h("span", {}, "빈 원 = 출발"), h("span", {}, "채운 원 = 도착"), h("span", {}, "배경은 사람을 지운 빈 매장"), s.staff_color ? h("span", {}, "가는 회색 선 = 직원") : null].filter(Boolean));
      },
      staff: () => {
        media.replaceChildren(h("img", { class: "scan-media-sheet", src: f["staff.jpg"], alt: "직원으로 판정된 사람들 모음" }));
        legend.replaceChildren(h("span", {}, "직원으로 판정된 동선마다 앞·중간·뒤 3장 — 손님이 섞여 있는지 눈으로 확인해 주세요"));
      },
    };
    const tabs = [
      { value: "video", label: "영상", icon: "video" },
      { value: "map", label: "동선 지도", icon: "route" },
      ...(f["staff.jpg"] ? [{ value: "staff", label: "직원 확인", icon: "users" }] : []),
    ];
    const firstView = tabs.some((t) => t.value === params.view) ? params.view : "video";
    const staffLabel = STAFF_COLORS.find(([v]) => v === s.staff_color)?.[1];
    const kv = (k, v) => h("div", { class: "kv" }, h("dt", {}, k), h("dd", { class: "num" }, v));

    body.append(
      s.camera_moved
        ? h("div", { class: "alert alert-warn scan-demo-banner", role: "alert" }, icon("warning", 17),
          h("div", {}, h("b", {}, "카메라가 움직인 영상으로 보여요 — 이 동선은 믿기 어려워요."), " 화면이 움직이면 화면 속 위치가 매장 바닥 위치와 맞지 않아요. 카메라를 고정하고 다시 찍어 주세요."))
        : h("div", { class: "alert alert-info scan-demo-banner", role: "note" }, icon("info", 17),
          h("div", {}, h("b", {}, `업로드한 영상(${file?.name || track.name})에서 추적한 결과예요.`), " 위치는 영상 화면 기준이에요. 매장 도면 위에 올리려면 오른쪽 '도면에 올려 배치 추천 받기'에서 영상과 도면의 같은 지점 4곳을 찍어 주세요.")),
      h("div", { class: "scan-result" },
        h("section", { class: "panel scan-viewer" },
          h("div", { class: "scan-viewer-head" },
            h("div", {}, h("h2", { class: "t-h2" }, "추적 결과"), h("p", { class: "t-small" }, s.paths ? `손님 동선 ${s.paths}개를 찾았어요` : "따라갈 만큼 오래 보인 사람이 없었어요")),
            segmented(tabs, firstView, (v) => views[v](), { label: "보기 방식", size: "sm" }),
          ),
          media, legend,
        ),
        h("aside", { class: "panel scan-side" },
          h("section", { class: "section" },
            h("div", { class: "section-head" }, h("h2", { class: "t-h2" }, "요약"), badge(`분석 #${track.id}`, "outline", "info")),
            h("dl", { class: "kv-list" },
              kv("손님 동선", `${s.paths}개`),
              kv("화면 안 손님", `평균 ${s.avg_people}명 · 최대 ${s.peak_people}명`),
              kv("동선 길이", `중앙값 ${s.median_path_seconds}초 · 최장 ${s.longest_path_seconds}초`),
              s.staff_color ? kv(`직원 (${staffLabel} 상의)`, s.staff_paths ? `${s.staff_paths}개 동선 제외` : "찾지 못함") : null,
              kv("진열물로 제외", `${s.fixtures_dropped}개`),
              kv("분석한 구간", `${fmtSec(s.seconds)}${s.truncated ? " (앞부분만)" : ""}`),
            ),
            h("p", { class: "t-small scan-side-note" }, icon("info", 13), " 동선 개수는 방문자 수가 아니에요. 매대에 가려졌다 다시 나오면 새 동선으로 세요."),
            s.staff_color && !s.staff_paths
              ? h("p", { class: "t-small scan-side-note" }, icon("info", 13), ` ${staffLabel} 상의를 입은 사람을 찾지 못했어요. 매대에 가려 잠깐만 보인 사람은 판정에서 빠져요. 직원이 있었다면 유니폼 색을 확인하고 다시 분석해 보세요.`)
              : null,
          ),
          h("section", { class: "section scan-side-actions" },
            h("a", { class: "btn btn-primary btn-block", href: `#/seller/insight?track=${track.id}` }, icon("route", 15), "도면에 올려 배치 추천 받기"),
            h("a", { class: "btn btn-secondary btn-block", href: f["tracks.json"], download: `tracks-${track.id}.json` }, icon("download", 15), "동선 좌표 내려받기"),
            h("button", { class: "btn btn-ghost btn-block", onclick: () => { file = null; go("select"); } }, icon("restart", 14), "다른 영상 분석"),
          ),
        ),
      ),
    );
    views[firstView]();
  }

  // #/seller/scan?track=<id>[&view=map] — 이미 끝난 분석 결과를 바로 연다 (시연 모드가 쓴다).
  async function openTrack(id) {
    body.replaceChildren(h("section", { class: "panel scan-panel" }, h("span", { class: "spinner" }), h("p", { class: "t-small" }, `분석 #${id} 결과를 불러오고 있어요…`)));
    try {
      const b = await api.json(`/api/tracks/${id}`);
      if (!alive) return;
      if (b.status !== "done") throw new Error(b.status === "failed" ? (b.error || "분석이 실패한 영상이에요.") : "아직 분석 중인 영상이에요.");
      track = b; trackId = b.id;
      go("result");
    } catch (e) {
      if (!alive) return;
      toast(`분석 #${id}을(를) 열지 못했어요: ${e.message}`, { tone: "warn", duration: 5000 });
      go("guide");
    }
  }

  if (Number(params.track) && api.online) openTrack(Number(params.track));
  else go("guide");

  return () => {
    alive = false;
    pollSignal.cancelled = true;
    api.abortTrackUpload();
    if (file?.url) URL.revokeObjectURL(file.url);
  };
}
