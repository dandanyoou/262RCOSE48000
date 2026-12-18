// 배치도 업로드 및 편집 — 왼쪽: 도면 업로드·공간 크기·추가할 요소 / 가운데: 2D 편집 캔버스(3D 미리보기 전환)
// / 오른쪽: 선택한 요소 속성과 확인할 것. 좌표 규칙은 geometry.js 머리말 참고.

import { ELEMENT_KINDS } from "./data.js";
import { DOOR_KINDS, ZONE_KINDS, bounds, rectGap, rectsOverlap, toBackendLayout, wallOf } from "./geometry.js";
import { addStudioLights, buildStore, createStage, storeView } from "./miniature.js";
import { buildNav } from "./sim.js";
import { bumpLayout, on, resultStatus, saveNow, store } from "./store.js";
import { api } from "./api.js";
import { $, h, icon, segmented, toast } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
const s = (tag, attrs = {}, ...children) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of children.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
};
const KIND_STYLE = {
  entrance: { fill: "#E4E7F8", stroke: "#4E5BC6" },
  exit: { fill: "#E2EEE7", stroke: "#5E8B74" },
  counter: { fill: "#F5EFE6", stroke: "#B39878" },
  experience: { fill: "#ECE9F5", stroke: "#8A84B5" },
  photo: { fill: "#F6E6E0", stroke: "#C08A7A" },
  fixture: { fill: "url(#ed-hatch)", stroke: "#8C857A" },
  rack: { fill: "#EEF2EC", stroke: "#7E9A86" },
  table: { fill: "#F4EEE3", stroke: "#B0946E" },
  shelf: { fill: "#EDEAE4", stroke: "#8C857A" },
};
const SNAP = 0.1, ALIGN = 0.15, MIN_AISLE = 0.9;
// 이보다 좁은 틈은 사람이 못 지나가니 통로가 아니라 "붙여 둔 것"으로 본다 — 벽에 붙인 행거에 "통로 0.0m"라고 경고하지 않게.
// 붙여 둔 매대가 길을 막으면 아래 buildNav 검사가 "통로 막힘"으로 따로 잡는다.
const BODY_WIDTH = 0.45;
const DRAG_START_PX = 4; // 누른 채 이만큼(화면 px) 움직여야 끌기로 본다 — 클릭할 때 손 떨림으로 요소가 밀리지 않게
const IMG_TYPES = ["image/png", "image/jpeg", "image/webp"];
const IMG_MAX = 10 * 1024 * 1024, JSON_MAX = 2 * 1024 * 1024;
const r1 = (v) => Math.round(v * 100) / 100;
const snap = (v, step = SNAP) => r1(Math.round(v / step) * step); // r1: 87 * 0.1 = 8.700000000000001 같은 꼬리를 없앤다

export function mount(root, params = {}) {
  const S = store.seller;
  let id = params.layout && S.layouts[params.layout] ? params.layout : S.activeLayout;
  let L = S.layouts[id];
  let selected = null;
  let mode = "2d";
  let history = [], future = [];
  let drag = null; // { type: move|resize|rotate|pan, ... }
  // 집어 든 요소 — 선택된 요소를 한 번 더 누르면 버튼을 떼도 커서를 따라오고, 다시 누르면 내려놓는다.
  // 맥 트랙패드의 "탭하여 클릭"처럼 누른 채로 끌기 어려운 환경을 위한 방법. { id, orig, start, before }
  let carry = null;
  let guides = [];
  let issues = [];
  let stage3d = null, model3d = null;
  let vb = null;
  const cleanups = [];

  const snapshot = () => JSON.stringify({ width: L.width, height: L.height, elements: L.elements });
  const restore = (snap_) => { const o = JSON.parse(snap_); L.width = o.width; L.height = o.height; L.elements = o.elements; };
  const commit = (before) => {
    if (before === snapshot()) return;
    history.push(before);
    if (history.length > 100) history.shift();
    future = [];
    bumpLayout(id);
    S.progress.layout = true;
    renderAll();
  };

  // ── 뼈대 ──
  const palette = h("aside", { class: "ed-palette", "aria-label": "도면과 추가할 요소" });
  const svg = s("svg", { class: "ed-svg", tabindex: "0", role: "application", "aria-label": "배치도 편집 캔버스. 요소를 끌어서 옮기고, 방향키로 0.1m씩 움직입니다." });
  const canvasWrap = h("div", { class: "ed-canvas-wrap" }, svg);
  const toolbar = h("div", { class: "ed-toolbar" });
  const status = h("div", { class: "ed-status", role: "status" });
  const props = h("aside", { class: "ed-props", "aria-label": "선택한 요소 속성" });
  const note = h("div", { class: "alert alert-neutral ed-desktop-note", style: { margin: "10px", display: "none" } }, icon("info", 16), h("span", {}, "배치 편집은 데스크톱에서 할 수 있어요. 여기서는 배치를 확인하고 3D로 볼 수 있어요."));
  root.append(h("div", { class: "ed" }, palette, h("section", { class: "ed-main" }, note, toolbar, canvasWrap, status), props));

  const uploadState = { error: null, highlighted: false };
  const floorImg = () => S.floorImages[id]; // 지금 편집하는 배치안에 깐 도면 이미지

  // ── 왼쪽 ──
  function renderPalette() {
    const upload = renderUpload();
    const wIn = h("input", { type: "number", min: 4, max: 60, step: 0.1, value: L.width, "aria-label": "공간 가로(m)" });
    const hIn = h("input", { type: "number", min: 4, max: 60, step: 0.1, value: L.height, "aria-label": "공간 세로(m)" });
    const applyDims = () => {
      const w = Math.max(4, Math.min(60, +wIn.value || L.width)), hh = Math.max(4, Math.min(60, +hIn.value || L.height));
      if (w === L.width && hh === L.height) return;
      const before = snapshot();
      L.width = r1(w); L.height = r1(hh);
      fitView();
      commit(before);
    };
    wIn.addEventListener("change", applyDims);
    hIn.addEventListener("change", applyDims);
    palette.replaceChildren(
      upload,
      h("div", { class: "field" },
        h("span", { class: "field-label" }, "공간 크기와 축척", h("span", { class: "field-hint" }, `${r1(L.width * L.height)}㎡`)),
        h("div", { class: "prop-grid" },
          h("label", { class: "field" }, h("span", { class: "field-hint" }, "가로"), h("span", { class: "input-group" }, wIn, h("span", { class: "unit" }, "m"))),
          h("label", { class: "field" }, h("span", { class: "field-hint" }, "세로"), h("span", { class: "input-group" }, hIn, h("span", { class: "unit" }, "m"))),
        ),
        h("p", { class: "field-hint" }, floorImg() ? "도면 이미지는 가로·세로에 맞춰 늘어나요. 벽 끝에 맞춰 자른 도면을 올려 주세요." : "실측 치수를 입력하면 격자 1칸이 1m가 돼요."),
      ),
      h("div", { class: "pal-group" },
        h("span", { class: "field-label" }, "공간 요소 추가", h("span", { class: "field-hint" }, "끌어다 놓거나 클릭")),
        Object.entries(ELEMENT_KINDS).map(([kind, k]) => h("button", {
          class: "pal-item", draggable: "true", title: k.hint,
          onclick: () => addElement(kind),
          ondragstart: (e) => { e.dataTransfer.setData("text/x-kind", kind); e.dataTransfer.effectAllowed = "copy"; },
        },
          h("span", { class: "pal-ico" }, icon(k.icon, 18)),
          h("span", { style: { display: "grid" } }, h("span", { class: "pal-name" }, k.label), h("span", { class: "pal-size" }, `${k.size[0]} × ${k.size[1]}m`)),
          h("span", { class: "pal-plus" }, icon("plus", 15)),
        )),
      ),
    );
  }

  function renderUpload() {
    const input = h("input", { type: "file", accept: ".png,.jpg,.jpeg,.webp,.json,image/png,image/jpeg,image/webp,application/json", class: "sr-only", id: "ed-file", onchange: (e) => handleFile(e.target.files[0]) });
    const zone = h("div", { class: "ed-upload", id: "ed-upload" });
    if (uploadState.error) {
      zone.append(
        h("div", { class: "empty-icon", style: { color: "var(--danger)" } }, icon("warning", 20)),
        h("p", { class: "empty-title" }, "업로드하지 못했어요"),
        h("p", { class: "empty-body", style: { margin: 0 } }, uploadState.error),
        h("label", { class: "btn btn-secondary btn-sm", for: "ed-file" }, "다른 파일 선택"),
      );
    } else if (floorImg()) {
      zone.append(
        h("img", { class: "ed-upload-thumb", src: floorImg().url, alt: `업로드한 도면 ${floorImg().name}` }),
        h("p", { class: "t-small", style: { margin: 0 } }, h("b", { style: { color: "var(--ink)" } }, floorImg().name), floorImg().w ? ` · ${floorImg().w}×${floorImg().h}px` : ""),
        h("div", { class: "row-gap" },
          h("label", { class: "btn btn-ghost btn-sm", for: "ed-file" }, "바꾸기"),
          h("button", { class: "btn btn-ghost btn-sm", onclick: () => {
            delete S.floorImages[id];
            renderAll();
            if (api.online) api.removeFloorImage(id).catch((e) => toast(`서버에서 도면을 빼지 못했어요: ${e.message}`, { tone: "danger" }));
          } }, "도면 빼기"),
        ),
      );
    } else {
      zone.append(
        h("div", { class: "empty-icon" }, icon("upload", 20)),
        h("p", { class: "empty-title" }, "배치도 업로드"),
        h("p", { class: "empty-body", style: { margin: 0 } }, "도면 이미지(PNG·JPG·WEBP, 10MB 이하) 또는 배치 JSON(2MB 이하)을 끌어다 놓으세요."),
        h("div", { class: "row-gap" },
          h("label", { class: "btn btn-secondary btn-sm", for: "ed-file" }, "파일 선택"),
          h("button", { class: "btn btn-ghost btn-sm", onclick: loadSampleFloorplan }, "예시 도면"),
        ),
      );
    }
    zone.append(input);
    zone.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); zone.classList.add("is-over"); } });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
    zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("is-over"); handleFile(e.dataTransfer.files[0]); });
    if (params.upload && !uploadState.highlighted) {
      uploadState.highlighted = true;
      requestAnimationFrame(() => { zone.scrollIntoView({ block: "nearest" }); zone.classList.add("is-over"); setTimeout(() => zone.classList.remove("is-over"), 900); });
    }
    return zone;
  }

  async function handleFile(file) {
    if (!file) return;
    uploadState.error = null;
    const isJson = file.name.toLowerCase().endsWith(".json") || file.type === "application/json";
    if (!isJson && !IMG_TYPES.includes(file.type)) return failUpload(`${file.name}은(는) 지원하지 않는 형식이에요. PNG·JPG·WEBP 도면이나 JSON 배치 파일만 올릴 수 있어요.`);
    if (file.size > (isJson ? JSON_MAX : IMG_MAX)) return failUpload(`파일이 너무 커요 (${(file.size / 1048576).toFixed(1)}MB). ${isJson ? "JSON은 2MB" : "이미지는 10MB"} 이하로 올려 주세요.`);
    if (isJson) {
      try {
        const data = JSON.parse(await file.text());
        const parsed = parseLayoutJson(data);
        const before = snapshot();
        Object.assign(L, parsed);
        selected = null;
        fitView();
        commit(before);
        toast(`${file.name}에서 요소 ${parsed.elements.length}개를 불러왔어요.`, { tone: "success" });
      } catch (e) {
        failUpload(`JSON을 읽지 못했어요: ${e.message}`);
      }
      return;
    }
    const url = URL.createObjectURL(file);
    const slotAtUpload = id; // 올리는 사이에 다른 배치안으로 바꿔도 올린 배치안에 붙인다
    const img = new Image();
    img.onload = () => {
      if (S.floorImages[slotAtUpload]?.url?.startsWith("blob:")) URL.revokeObjectURL(S.floorImages[slotAtUpload].url);
      S.floorImages[slotAtUpload] = { url, name: file.name, w: img.naturalWidth, h: img.naturalHeight };
      S.progress.space = true;
      renderAll();
      toast("도면을 깔았어요. 실측 가로·세로를 입력해 축척을 맞춰 주세요.", { tone: "success" });
      if (api.online) {
        saveNow(slotAtUpload)
          .then(() => api.uploadFloorImage(slotAtUpload, file))
          .then((row) => { if (S.floorImages[slotAtUpload]?.url === url) S.floorImages[slotAtUpload].server = row.floor_image_url; })
          .catch((e) => toast(`도면을 서버에 저장하지 못했어요: ${e.message}`, { tone: "danger" }));
      }
    };
    img.onerror = () => { URL.revokeObjectURL(url); failUpload("이미지를 열 수 없어요. 파일이 손상됐을 수 있어요."); };
    img.src = url;
  }
  function failUpload(msg) { uploadState.error = msg; renderPalette(); toast("업로드하지 못했어요", { tone: "danger" }); }

  // 시연용 도면 — 건축 도면처럼 보이는 이미지를 캔버스로 그려서 업로드 흐름을 체험하게 한다.
  function loadSampleFloorplan() {
    const px = 40, c = document.createElement("canvas");
    c.width = L.width * px; c.height = L.height * px;
    const g = c.getContext("2d");
    g.fillStyle = "#fbfaf6"; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = "#d9d3c7"; g.lineWidth = 1;
    for (let x = 0; x <= L.width; x += 0.5) { g.beginPath(); g.moveTo(x * px, 0); g.lineTo(x * px, c.height); g.stroke(); }
    for (let y = 0; y <= L.height; y += 0.5) { g.beginPath(); g.moveTo(0, y * px); g.lineTo(c.width, y * px); g.stroke(); }
    g.strokeStyle = "#5a5650"; g.lineWidth = 10; g.strokeRect(5, 5, c.width - 10, c.height - 10);
    g.fillStyle = "#c9c2b6"; g.fillRect(12.3 * px, 6.5 * px, 0.6 * px, 0.6 * px);
    g.fillStyle = "#8a8378"; g.font = `${px * 0.38}px sans-serif`; g.fillText("1F  성수 연무장길 (예시 도면)", px * 0.6, px * 0.9);
    c.toBlob((b) => handleFile(new File([b], "예시-도면.png", { type: "image/png" })));
  }

  function parseLayoutJson(data) {
    if (Array.isArray(data.elements) && data.width && data.height) {
      return { width: +data.width, height: +data.height, elements: data.elements.map((e, i) => ({ id: e.id || `${id}-${Date.now()}-${i}`, kind: ELEMENT_KINDS[e.kind] ? e.kind : "counter", label: e.label || ELEMENT_KINDS[e.kind]?.label || "요소", x: +e.x, y: +e.y, w: +e.w || 1, h: +e.h || 1, rot: +e.rot || 0 })) };
    }
    if (data.venue && Array.isArray(data.booths)) { // 기존 백엔드 단순 스키마 (x/y = 좌상단)
      const kindOf = { 판매형: "counter", 체험형: "experience", 관람형: "counter" };
      const W = +data.venue.width, H = +data.venue.height;
      const door = (p, kind) => {
        const e = { id: `${id}-${kind}`, kind, label: ELEMENT_KINDS[kind].label, x: +p.x, y: +p.y, w: 2, h: 0.5, rot: 0 };
        const side = wallOf(e, W, H).side;
        if (side === "left" || side === "right") { e.rot = 90; e.x = side === "left" ? 0.25 : W - 0.25; } else e.y = side === "top" ? 0.25 : H - 0.25;
        return e;
      };
      const els = data.booths.map((b, i) => ({ id: `${id}-b${i}`, kind: kindOf[b.stay_type] || "counter", label: b.name || `부스 ${i + 1}`, x: +b.x + (+b.w || 2) / 2, y: +b.y + (+b.h || 2) / 2, w: +b.w || 2, h: +b.h || 2, rot: 0 }));
      if (data.entrance) els.unshift(door(data.entrance, "entrance"));
      if (data.exit) els.push(door(data.exit, "exit"));
      return { width: W, height: H, elements: els };
    }
    throw new Error("width/height/elements 또는 venue/booths 형식이 아니에요");
  }

  // ── 툴바 ──
  function renderToolbar() {
    const sel = L.elements.find((e) => e.id === selected);
    toolbar.replaceChildren(
      segmented(Object.values(S.layouts).map((x) => ({ value: x.id, label: `${x.id}안` })), id, switchLayout, { label: "편집할 배치안", size: "sm" }),
      h("span", { class: "ed-title" }, L.name.split("·")[1]?.trim() || L.name),
      h("span", { class: "sep" }),
      h("button", { class: "icon-btn", "aria-label": "실행 취소 (⌘Z)", title: "실행 취소 (⌘Z)", disabled: !history.length, onclick: undo }, icon("undo", 18)),
      h("button", { class: "icon-btn", "aria-label": "다시 실행 (⇧⌘Z)", title: "다시 실행 (⇧⌘Z)", disabled: !future.length, onclick: redo }, icon("redo", 18)),
      h("span", { class: "sep" }),
      h("button", { class: "icon-btn", "aria-label": "90도 회전 (R)", title: "90도 회전 (R)", disabled: !sel, onclick: () => rotateSel(90) }, icon("rotate", 18)),
      h("button", { class: "icon-btn", "aria-label": "복제 (⌘D)", title: "복제 (⌘D)", disabled: !sel, onclick: duplicateSel }, icon("copy", 18)),
      h("button", { class: "icon-btn", "aria-label": "삭제 (Delete)", title: "삭제 (Delete)", disabled: !sel, onclick: deleteSel }, icon("trash", 18)),
      h("span", { style: { flex: 1 } }),
      segmented([{ value: "2d", label: "2D 배치도", icon: "plan" }, { value: "3d", label: "3D 미리보기", icon: "cube" }], mode, setMode, { label: "보기", size: "sm" }),
      h("button", { class: "icon-btn", "aria-label": "JSON 내보내기", title: "백엔드 업로드용 JSON 내보내기", onclick: exportJson }, icon("download", 18)),
      h("a", { class: "btn btn-primary btn-sm", href: `#/seller?layout=${id}&run=1` }, icon("run", 15), "이 배치로 시뮬레이션"),
    );
  }

  function switchLayout(next) {
    id = next;
    L = S.layouts[id];
    S.activeLayout = id;
    selected = null;
    history = []; future = [];
    fitView();
    renderAll();
  }

  function setMode(m) {
    mode = m;
    if (m === "3d") {
      svg.style.display = "none";
      const host = h("div", { class: "stage ed-3d" });
      canvasWrap.append(host);
      const v = storeView(L.width, L.height);
      stage3d = createStage(host, { position: v.position, target: v.target, minDistance: v.distance * 0.45, maxDistance: v.distance * 1.8 });
      addStudioLights(stage3d.scene, Math.max(L.width, L.height) * 1.1);
      rebuild3d();
      stage3d.start();
    } else {
      stage3d?.dispose();
      stage3d = null; model3d = null;
      canvasWrap.querySelector(".ed-3d")?.remove();
      svg.style.display = "";
    }
    renderToolbar();
  }
  function rebuild3d() {
    if (!stage3d) return;
    if (model3d) stage3d.scene.remove(model3d.root);
    model3d = buildStore(L, { floorImage: floorImg()?.url });
    stage3d.scene.add(model3d.root);
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(toBackendLayout(L), null, 2)], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: `spacepilot-layout-${id}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("기존 /layouts/upload 형식으로 내보냈어요. 회전은 외접 사각형으로 근사돼요.");
  }

  // ── 편집 동작 ──
  function addElement(kind, at) {
    const k = ELEMENT_KINDS[kind];
    const before = snapshot();
    const [w, hh] = k.size;
    let x = at ? at[0] : L.width / 2, y = at ? at[1] : L.height / 2;
    if (!at) {
      // 가운데에서 가까운 빈자리를 바닥 전체에서 찾는다. 둘레에 통로(MIN_AISLE)가 남는 자리를 먼저,
      // 그런 자리가 없을 만큼 빽빽하면 겹치지만 않는 자리에 놓는다. 그것도 없으면 가운데(겹침 오류로 보임).
      const obstacles = L.elements.filter((e) => !DOOR_KINDS.has(e.kind));
      const spots = [];
      for (let py = hh / 2; py <= L.height - hh / 2 + 1e-6; py += SNAP * 5) {
        for (let px = w / 2; px <= L.width - w / 2 + 1e-6; px += SNAP * 5) spots.push({ x: snap(px), y: snap(py), w, h: hh, rot: 0 });
      }
      spots.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      const clearOf = (p, gap) => obstacles.every((e) => !rectsOverlap(p, e) && rectGap(p, e).dist >= gap);
      // 겹치지만 않는 자리는 통로를 막을 수 있어서, 놓아 봤을 때 막히는 길이 늘지 않는 자리를 고른다
      const blocked = () => buildNav(L).problems.length;
      const base = blocked();
      const keepsPaths = (p) => { L.elements.push({ ...p, id: "_probe", kind }); const n = blocked(); L.elements.pop(); return n <= base; };
      const spot = spots.find((p) => clearOf(p, MIN_AISLE))
        || spots.filter((p) => clearOf(p, 0.01)).slice(0, 80).find(keepsPaths);
      const fallback = spot ? null : spots.find((p) => clearOf(p, 0.01));
      const at_ = spot || fallback;
      if (at_) { x = at_.x; y = at_.y; }
      if (!spot) toast(`${k.label}을(를) 통로를 막지 않고 둘 빈자리가 없어요. 놓인 자리에서 끌어 옮기거나 다른 매대를 줄여 주세요.`, { tone: "warn" });
    }
    if (DOOR_KINDS.has(kind)) y = L.height - hh / 2; // 문은 앞벽에 붙여서 시작
    const n = L.elements.filter((e) => e.kind === kind).length + 1;
    const e = { id: `${id}-${kind}-${Date.now().toString(36)}`, kind, label: n > 1 ? `${k.label} ${n}` : k.label, x: snap(x), y: snap(y), w, h: hh, rot: 0 };
    L.elements.push(e);
    selected = e.id;
    commit(before);
    svg.focus({ preventScroll: true });
  }
  function deleteSel() {
    if (!selected) return;
    const before = snapshot();
    L.elements = L.elements.filter((e) => e.id !== selected);
    selected = null;
    commit(before);
  }
  function duplicateSel() {
    const e = L.elements.find((x) => x.id === selected);
    if (!e) return;
    const before = snapshot();
    const c = { ...e, id: `${e.id}-c${Date.now().toString(36)}`, label: `${e.label} 복사`, x: snap(e.x + 0.6), y: snap(e.y + 0.6) };
    L.elements.push(c);
    selected = c.id;
    commit(before);
  }
  function rotateSel(deg) {
    const e = L.elements.find((x) => x.id === selected);
    if (!e) return;
    const before = snapshot();
    e.rot = ((e.rot || 0) + deg + 360) % 360;
    commit(before);
  }
  function undo() { if (!history.length) return; future.push(snapshot()); restore(history.pop()); bumpLayout(id); renderAll(); }
  function redo() { if (!future.length) return; history.push(snapshot()); restore(future.pop()); bumpLayout(id); renderAll(); }

  // ── 검사: 겹침·벽·통로 폭·막힌 통로 ──
  function validate() {
    const out = [];
    const obstacles = L.elements.filter((e) => !DOOR_KINDS.has(e.kind));
    for (const e of L.elements) {
      const b = bounds(e);
      if (b.minX < -0.01 || b.minY < -0.01 || b.maxX > L.width + 0.01 || b.maxY > L.height + 0.01) out.push({ level: "error", ids: [e.id], at: [e.x, e.y], short: "공간 밖", text: `${e.label}이(가) 공간 밖으로 나갔어요.` });
      if (DOOR_KINDS.has(e.kind) && wallOf(e, L.width, L.height).dist > 0.6) out.push({ level: "warn", ids: [e.id], at: [e.x, e.y], short: "벽에서 떨어짐", text: `${e.label}은(는) 벽에 붙여 두세요.` });
    }
    for (let i = 0; i < obstacles.length; i++) {
      for (let j = i + 1; j < obstacles.length; j++) {
        const a = obstacles[i], b = obstacles[j];
        if (rectsOverlap(a, b)) {
          const g = rectGap(a, b);
          out.push({ level: "error", ids: [a.id, b.id], at: [(a.x + b.x) / 2, (a.y + b.y) / 2], short: "겹침", text: `${a.label}과(와) ${b.label}이(가) 겹쳐요.`, mid: g.mid });
          continue;
        }
        const g = rectGap(a, b);
        if (g.dist >= BODY_WIDTH && g.dist < MIN_AISLE && (ZONE_KINDS.has(a.kind) || ZONE_KINDS.has(b.kind))) {
          const w = (Math.floor(g.dist * 10) / 10).toFixed(1);   // 내림 — 0.88m를 "0.9m"라 하면 기준(0.9m)을 넘은 것처럼 읽힌다
          out.push({ level: "warn", kind: "aisle", gap: g.dist, width: w, pair: `${a.label}–${b.label}`, ids: [a.id, b.id], at: g.mid, short: `통로 ${w}m`, text: `${a.label}–${b.label} 사이 통로가 ${w}m라 한 사람만 겨우 지나가요. 0.9m 이상, 붐비면 1.2m를 권장해요.` });
        }
      }
    }
    const nav = buildNav(L);
    for (const p of nav.problems) {
      if (p.type === "missing") out.push({ level: "error", ids: [], at: null, short: "", text: p.text });
      else if (p.type === "blocked") out.push({ level: "error", ids: [p.id], at: p.at, short: "통로 막힘", text: p.text });
    }
    return out;
  }

  // ── 2D 캔버스 ──
  function fitView() {
    const m = 1.6;
    const r = canvasWrap.getBoundingClientRect();
    const aspect = r.width && r.height ? r.width / r.height : 1.6;
    let w = L.width + m * 2, hh = L.height + m * 2;
    if (w / hh < aspect) w = hh * aspect; else hh = w / aspect;
    vb = { x: L.width / 2 - w / 2, y: L.height / 2 - hh / 2, w, h: hh };
  }

  function toSvg(e) {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [p.x, p.y];
  }

  function renderSvg() {
    if (!vb) fitView();
    svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    const W = L.width, H = L.height;
    const px = vb.w / Math.max(1, canvasWrap.clientWidth); // 화면 1px의 m 크기 — 글자·선 굵기 보정용
    const defs = s("defs", {},
      s("pattern", { id: "ed-hatch", width: 0.3, height: 0.3, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
        s("rect", { width: 0.3, height: 0.3, fill: "#E3DED6" }), s("line", { x1: 0, y1: 0, x2: 0, y2: 0.3, stroke: "#B7AFA3", "stroke-width": 0.06 })),
      s("pattern", { id: "ed-out", width: 0.5, height: 0.5, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" },
        s("line", { x1: 0, y1: 0, x2: 0, y2: 0.5, stroke: drag?.type === "move" ? "#CDBFAE" : "#E2DBD0", "stroke-width": 0.05 })),
    );
    const grid = s("g", { "aria-hidden": "true" });
    for (let x = 0; x <= W + 1e-6; x += 1) grid.append(s("line", { x1: x, y1: 0, x2: x, y2: H, stroke: x % 5 === 0 ? "#D5CEC2" : "#E4DED4", "stroke-width": px }));
    for (let y = 0; y <= H + 1e-6; y += 1) grid.append(s("line", { x1: 0, y1: y, x2: W, y2: y, stroke: y % 5 === 0 ? "#D5CEC2" : "#E4DED4", "stroke-width": px }));
    const outside = s("path", { d: `M${vb.x} ${vb.y}h${vb.w}v${vb.h}h${-vb.w}z M0 0v${H}h${W}v${-H}z`, fill: "url(#ed-out)", "fill-rule": "evenodd", "aria-hidden": "true" });
    const floor = s("rect", { x: 0, y: 0, width: W, height: H, fill: "#FBFAF7", class: drag?.type === "move" ? "ed-floor is-target" : "ed-floor" });
    const image = floorImg() ? s("image", { href: floorImg().url, x: 0, y: 0, width: W, height: H, preserveAspectRatio: "none", opacity: 0.55 }) : null;
    const walls = s("rect", { x: -0.08, y: -0.08, width: W + 0.16, height: H + 0.16, fill: "none", stroke: "#3B3734", "stroke-width": 0.16 });
    const dims = s("g", { fill: "#7B7F87", "font-size": 13 * px, "font-family": "var(--font)", "aria-hidden": "true" },
      s("text", { x: W / 2, y: -0.45, "text-anchor": "middle" }, `${r1(W)}m`),
      s("text", { x: -0.45, y: H / 2, "text-anchor": "middle", transform: `rotate(-90 ${-0.45} ${H / 2})` }, `${r1(H)}m`),
    );
    const errIds = new Set(issues.filter((i) => i.level === "error").flatMap((i) => i.ids));
    const els = s("g", {});
    for (const e of L.elements) {
      const st = KIND_STYLE[e.kind];
      const isSel = e.id === selected;
      const fs = Math.min(0.34, Math.max(0.2, Math.min(e.w, e.h) * 0.3), 13 * px);
      const g = s("g", { class: `ed-el${isSel ? " is-selected" : ""}${errIds.has(e.id) ? " has-error" : ""}`, transform: `translate(${e.x} ${e.y}) rotate(${e.rot || 0})`, "data-id": e.id, role: "img", "aria-label": `${ELEMENT_KINDS[e.kind].label} ${e.label}` },
        s("rect", { class: "body", x: -e.w / 2, y: -e.h / 2, width: e.w, height: e.h, rx: 0.06, fill: st.fill, stroke: st.stroke }),
        e.kind === "photo" ? s("line", { x1: -e.w / 2 + 0.1, y1: -e.h / 2 + 0.08, x2: e.w / 2 - 0.1, y2: -e.h / 2 + 0.08, stroke: st.stroke, "stroke-width": 0.08 }) : null,
        s("text", { x: 0, y: 0, "text-anchor": "middle", "dominant-baseline": "central", "font-size": fs, fill: "#23262C", "font-weight": 600, transform: `rotate(${-(e.rot || 0) % 180 === 0 ? 0 : -(e.rot || 0)})` }, e.label),
      );
      els.append(g);
      if (isSel && !drag?.type?.startsWith("pan")) {
        const hs = 9 * px;
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          g.append(s("rect", { class: "ed-handle", x: (sx * e.w) / 2 - hs / 2, y: (sy * e.h) / 2 - hs / 2, width: hs, height: hs, rx: hs * 0.2, "data-handle": "resize", "stroke-width": 1.5 * px }));
        }
        g.append(s("line", { x1: 0, y1: -e.h / 2, x2: 0, y2: -e.h / 2 - 24 * px, stroke: "#4E5BC6", "stroke-width": 1.2 * px }));
        g.append(s("circle", { class: "ed-rot", cx: 0, cy: -e.h / 2 - 24 * px, r: 6 * px, "data-handle": "rotate", "stroke-width": 1.5 * px }));
      }
    }
    const guideG = s("g", { "aria-hidden": "true" }, guides.map((gd) => gd.axis === "x"
      ? s("line", { class: "ed-guide", x1: gd.v, y1: -0.5, x2: gd.v, y2: H + 0.5, "stroke-width": 1.2 * px, "stroke-dasharray": `${5 * px} ${4 * px}` })
      : s("line", { class: "ed-guide", x1: -0.5, y1: gd.v, x2: W + 0.5, y2: gd.v, "stroke-width": 1.2 * px, "stroke-dasharray": `${5 * px} ${4 * px}` })));
    const marks = s("g", { class: "ed-gap" });
    // 주의 표시가 많으면(실제 매장을 옮긴 도면처럼 통로가 빽빽할 때) 캔버스를 덮으니, 오류와 선택한 요소의 주의만 그린다. 전체 목록은 오른쪽에 있다.
    const manyWarns = issues.filter((i) => i.level === "warn" && i.at && i.short).length > 8;
    for (const is of issues) {
      if (!is.at || !is.short) continue;
      if (manyWarns && is.level === "warn" && !is.ids.includes(selected)) continue;
      const [x, y] = is.at;
      const color = is.level === "error" ? "#B9473F" : "#A8701C";
      const tw = (is.short.length * 11 + 26) * px, th = 20 * px;
      marks.append(s("g", { transform: `translate(${x} ${y})` },
        s("rect", { x: -tw / 2, y: -th / 2, width: tw, height: th, rx: th / 2, fill: "#fff", stroke: color, "stroke-width": 1.4 * px }),
        s("path", { d: `M${-tw / 2 + 8 * px} ${4.5 * px} l${5 * px} ${-9 * px} l${5 * px} ${9 * px}z`, fill: color }),
        s("text", { x: -tw / 2 + 21 * px, y: 0.5 * px, "dominant-baseline": "central", "font-size": 11.5 * px, fill: color, "font-weight": 700, "font-family": "var(--font)" }, is.short),
      ));
    }
    const scale = s("g", { transform: `translate(0 ${H + 0.7})`, "aria-hidden": "true" },
      s("line", { x1: 0, y1: 0, x2: 5, y2: 0, stroke: "#4A4E56", "stroke-width": 2 * px }),
      s("line", { x1: 0, y1: -0.12, x2: 0, y2: 0.12, stroke: "#4A4E56", "stroke-width": 2 * px }),
      s("line", { x1: 5, y1: -0.12, x2: 5, y2: 0.12, stroke: "#4A4E56", "stroke-width": 2 * px }),
      s("text", { x: 5.3, y: 0, "dominant-baseline": "central", "font-size": 12 * px, fill: "#4A4E56", "font-family": "var(--font)" }, "5m"),
    );
    svg.replaceChildren(...[defs, outside, floor, image, grid, walls, dims, els, guideG, marks, scale].filter(Boolean));
  }

  // 포인터: 요소 이동·크기·회전, 빈 곳 드래그는 화면 이동, 휠은 확대.
  // 요소 옮기기는 두 가지: 누른 채 끌기, 또는 선택된 요소를 한 번 더 눌러 집어 들고(커서를 따라옴) 다시 눌러 내려놓기.
  const moveTo = (el, o, start, [x, y]) => {
    el.x = snap(o.x + x - start[0]);
    el.y = snap(o.y + y - start[1]);
    guides = [];
    alignSnap(el);
  };
  function dropCarry() {
    const c = carry;
    carry = null;
    svg.classList.remove("is-carrying");
    guides = [];
    commit(c.before);
    renderAll();
  }
  function cancelCarry() {
    const el = L.elements.find((q) => q.id === carry.id);
    if (el) Object.assign(el, carry.orig);
    carry = null;
    svg.classList.remove("is-carrying");
    guides = [];
    renderAll();
  }
  svg.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    svg.focus({ preventScroll: true });
    if (carry) { e.preventDefault(); dropCarry(); return; }
    const [x, y] = toSvg(e);
    const handle = e.target.closest("[data-handle]");
    const g = e.target.closest(".ed-el");
    if (g) {
      const el = L.elements.find((q) => q.id === g.dataset.id);
      const wasSelected = selected === el.id;
      selected = el.id;
      drag = { type: handle ? handle.dataset.handle : "move", id: el.id, start: [x, y], at: [e.clientX, e.clientY], orig: { ...el }, before: snapshot(), moved: false, wasSelected };
    } else {
      selected = null;
      drag = { type: "pan", start: [e.clientX, e.clientY], vb: { ...vb } };
    }
    svg.setPointerCapture(e.pointerId);
    renderAll();
  });
  svg.addEventListener("pointermove", (e) => {
    if (carry) {
      const el = L.elements.find((q) => q.id === carry.id);
      moveTo(el, carry.orig, carry.start, toSvg(e));
      issues = validate();
      renderSvg();
      renderStatus();
      return;
    }
    if (!drag) return;
    if (drag.type === "pan") {
      const k = vb.w / canvasWrap.clientWidth;
      vb.x = drag.vb.x - (e.clientX - drag.start[0]) * k;
      vb.y = drag.vb.y - (e.clientY - drag.start[1]) * k;
      renderSvg();
      return;
    }
    if (!drag.moved && Math.hypot(e.clientX - drag.at[0], e.clientY - drag.at[1]) < DRAG_START_PX) return;
    const [x, y] = toSvg(e);
    const el = L.elements.find((q) => q.id === drag.id);
    const o = drag.orig;
    drag.moved = true;
    guides = [];
    if (drag.type === "move") {
      moveTo(el, o, drag.start, [x, y]);
    } else if (drag.type === "resize") {
      const rad = ((el.rot || 0) * Math.PI) / 180;
      const dx = x - el.x, dy = y - el.y;
      const lx = dx * Math.cos(rad) + dy * Math.sin(rad), ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
      el.w = Math.max(0.4, snap(Math.abs(lx) * 2));
      el.h = Math.max(0.4, snap(Math.abs(ly) * 2));
    } else if (drag.type === "rotate") {
      let deg = (Math.atan2(y - el.y, x - el.x) * 180) / Math.PI + 90;
      deg = e.shiftKey ? Math.round(deg) : Math.round(deg / 15) * 15;
      el.rot = (deg + 360) % 360;
    }
    issues = validate();
    renderSvg();
    renderStatus();
  });
  const endDrag = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    guides = [];
    if (d.type !== "pan" && d.moved) return commit(d.before);
    if (e?.type === "pointerup" && d.type === "move" && d.wasSelected) {
      // 이미 선택된 요소를 클릭만 했다 → 집어 든다. 이제 버튼을 떼도 커서를 따라온다.
      const el = L.elements.find((q) => q.id === d.id);
      carry = { id: d.id, orig: { ...el }, start: d.start, before: d.before };
      svg.classList.add("is-carrying");
    }
    renderAll();
  };
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);
  // 집어 든 채 캔버스 밖(속성 패널 등)을 누르면 마지막 자리에 내려놓는다
  const dropOutside = (e) => { if (carry && !svg.contains(e.target)) dropCarry(); };
  document.addEventListener("pointerdown", dropOutside, true);
  cleanups.push(() => document.removeEventListener("pointerdown", dropOutside, true));
  svg.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [x, y] = toSvg(e);
    const k = Math.exp(e.deltaY * 0.0015);
    const nw = Math.max(6, Math.min(140, vb.w * k));
    const f = nw / vb.w;
    vb = { x: x - (x - vb.x) * f, y: y - (y - vb.y) * f, w: nw, h: vb.h * f };
    renderSvg();
  }, { passive: false });
  svg.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("text/x-kind")) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  svg.addEventListener("drop", (e) => {
    const kind = e.dataTransfer.getData("text/x-kind");
    if (!kind) return;
    e.preventDefault();
    addElement(kind, toSvg(e).map((v) => snap(v)));
  });

  // 다른 요소·벽의 가장자리/중심과 15cm 안으로 가까우면 맞추고 안내선을 그린다
  function alignSnap(el) {
    const b = bounds(el);
    const mine = { x: [b.minX, (b.minX + b.maxX) / 2, b.maxX], y: [b.minY, (b.minY + b.maxY) / 2, b.maxY] };
    const targets = { x: [0, L.width / 2, L.width], y: [0, L.height / 2, L.height] };
    for (const o of L.elements) {
      if (o.id === el.id) continue;
      const ob = bounds(o);
      targets.x.push(ob.minX, (ob.minX + ob.maxX) / 2, ob.maxX);
      targets.y.push(ob.minY, (ob.minY + ob.maxY) / 2, ob.maxY);
    }
    for (const axis of ["x", "y"]) {
      let best = null;
      for (const m of mine[axis]) for (const t of targets[axis]) { const d = t - m; if (Math.abs(d) < ALIGN && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, v: t }; }
      if (best) { el[axis] = r1(el[axis] + best.d); guides.push({ axis, v: best.v }); }
    }
  }

  svg.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (carry) {
      // 집어 든 동안에는 내려놓기(Enter)와 취소(Esc)만 받는다. 삭제·되돌리기가 들고 있는 요소를 없애면
      // 커서가 사라진 요소를 끌게 된다.
      if (e.key === "Escape") cancelCarry();
      else if (e.key === "Enter") dropCarry();
      if (e.key !== "Tab") e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSel(); return; }
    if (e.key === "Escape") { selected = null; renderAll(); return; }
    if (e.key === "Tab" && !e.shiftKey && L.elements.length && selected !== L.elements.at(-1).id) {
      e.preventDefault(); // 캔버스 안에서 Tab으로 요소를 차례로 고른다
      const i = L.elements.findIndex((q) => q.id === selected);
      selected = L.elements[i + 1].id;
      renderAll();
      return;
    }
    const el = L.elements.find((q) => q.id === selected);
    if (!el) return;
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteSel(); return; }
    if (e.key.toLowerCase() === "r" && !mod) { e.preventDefault(); rotateSel(e.shiftKey ? -90 : 90); return; }
    const step = e.shiftKey ? 0.5 : 0.1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) {
      e.preventDefault();
      const before = snapshot();
      el.x = r1(el.x + d[0]); el.y = r1(el.y + d[1]);
      commit(before);
    }
  });

  // ── 오른쪽: 속성 ──
  function renderProps() {
    const el = L.elements.find((e) => e.id === selected);
    // 통로 폭 경고는 문장이 거의 같아서 한 묶음으로 — 기준은 한 번만 쓰고, 좁은 순으로 한 줄씩.
    const pick = (is) => { if (is.ids[0]) { selected = is.ids[0]; renderAll(); } };
    const aisles = issues.filter((i) => i.kind === "aisle").sort((x, y) => x.gap - y.gap);
    const others = issues.filter((i) => i.kind !== "aisle");
    const issueItem = (is) => h("li", {}, h("button", { class: `issue${is.level === "warn" ? " issue-warn" : ""}`, onclick: () => pick(is) }, icon("warning", 15), h("span", {}, h("b", {}, is.level === "error" ? "오류 · " : "주의 · "), is.text)));
    const aisleGroup = aisles.length === 1 ? h("ul", { class: "issue-list" }, issueItem(aisles[0]))
      : aisles.length ? h("div", { class: "issue-group" },
        h("div", { class: "issue-group-head" }, icon("warning", 15), h("b", {}, "통로가 좁은 곳"), h("span", { class: "num" }, `${aisles.length}`)),
        h("p", { class: "issue-group-rule" }, "한 사람만 겨우 지나가요. 0.9m 이상, 붐비면 1.2m를 권장해요."),
        h("ul", { class: "issue-rows" }, aisles.map((is) => h("li", {}, h("button", { class: `issue-row${is.ids.includes(selected) ? " is-on" : ""}`, title: "누르면 그 매대를 선택해요", onclick: () => pick(is) },
          h("span", { class: "issue-row-name" }, `${is.pair} 사이`), h("span", { class: "num issue-row-w" }, `${is.width}m`))))),
      ) : null;
    const issueSection = h("div", { class: "section" },
      h("div", { class: "section-head" }, h("h3", { class: "t-h3" }, "확인할 것"), issues.length ? h("span", { class: "badge badge-neutral num" }, `${issues.length}`) : null),
      issues.length
        ? h("div", { class: "issue-stack" }, others.length ? h("ul", { class: "issue-list" }, others.map(issueItem)) : null, aisleGroup)
        : h("p", { class: "t-small", style: { display: "flex", gap: "6px", alignItems: "center" } }, icon("check-circle", 15), "겹침·막힌 통로가 없어요."),
    );
    if (!el) {
      props.replaceChildren(
        h("div", { class: "section" },
          h("p", { class: "t-overline" }, "선택한 요소 없음"),
          h("p", { class: "t-small", style: { marginTop: "6px" } }, "캔버스에서 요소를 누르거나 아래 목록에서 고르세요. 빈 곳을 끌면 화면이 움직이고, 휠로 확대해요."),
        ),
        issueSection,
        h("div", { class: "section" },
          h("h3", { class: "t-h3", style: { marginBottom: "8px" } }, `요소 ${L.elements.length}개`),
          h("ul", { class: "recent" }, L.elements.map((e) => h("li", {}, h("button", { class: "recent-item", onclick: () => { selected = e.id; renderAll(); svg.focus({ preventScroll: true }); } },
            h("span", { class: "recent-main" }, h("span", { class: "recent-name" }, e.label), h("span", { class: "recent-meta" }, `${ELEMENT_KINDS[e.kind].label} · ${r1(e.w)}×${r1(e.h)}m`)), icon(ELEMENT_KINDS[e.kind].icon, 16))))),
        ),
        h("div", { class: "section" }, h("p", { class: "t-tiny" }, "단축키 — 방향키 0.1m 이동(Shift 0.5m) · R 회전 · ⌘D 복제 · Delete 삭제 · ⌘Z 실행 취소")),
      );
      return;
    }
    const k = ELEMENT_KINDS[el.kind];
    const num = (key, label, unit, step = 0.1) => {
      const inp = h("input", { type: "number", step, value: r1(el[key]), "aria-label": label });
      inp.addEventListener("change", () => {
        const v = +inp.value;
        if (!Number.isFinite(v)) return;
        const before = snapshot();
        el[key] = key === "rot" ? ((v % 360) + 360) % 360 : key === "w" || key === "h" ? Math.max(0.4, r1(v)) : r1(v);
        commit(before);
      });
      return h("label", { class: "field" }, h("span", { class: "field-label" }, label), h("span", { class: "input-group" }, inp, h("span", { class: "unit" }, unit)));
    };
    const name = h("input", { class: "input", value: el.label, "aria-label": "이름", maxlength: 20 });
    name.addEventListener("change", () => { const before = snapshot(); el.label = name.value.trim() || k.label; commit(before); });
    const kindSel = h("select", { class: "select", "aria-label": "종류" }, Object.entries(ELEMENT_KINDS).map(([kk, v]) => h("option", { value: kk, selected: kk === el.kind ? true : null }, v.label)));
    kindSel.addEventListener("change", () => { const before = snapshot(); el.kind = kindSel.value; commit(before); });
    props.replaceChildren(
      h("div", { class: "section" },
        h("div", { class: "prop-head" }, h("span", { class: "prop-kind" }, icon(k.icon, 19)), h("div", {}, h("p", { class: "t-overline" }, k.label), h("p", { class: "t-h3" }, el.label))),
        h("p", { class: "t-small", style: { marginTop: "10px" } }, k.hint),
      ),
      h("div", { class: "section", style: { display: "grid", gap: "12px" } },
        h("label", { class: "field" }, h("span", { class: "field-label" }, "이름"), name),
        h("label", { class: "field" }, h("span", { class: "field-label" }, "종류"), kindSel),
        h("div", { class: "prop-grid" }, num("x", "가로 위치", "m"), num("y", "세로 위치", "m"), num("w", "폭", "m"), num("h", "깊이", "m")),
        h("div", { class: "prop-grid" }, num("rot", "회전", "°", 15), h("div", { class: "field" }, h("span", { class: "field-label" }, "면적"), h("span", { class: "input-group", style: { background: "var(--bg-sunk)" } }, h("span", { style: { padding: "0 10px" }, class: "num" }, `${r1(el.w * el.h)}㎡`)))),
        h("div", { class: "row-gap" },
          h("button", { class: "btn btn-secondary btn-sm", onclick: () => rotateSel(90) }, icon("rotate", 14), "90° 회전"),
          h("button", { class: "btn btn-secondary btn-sm", onclick: duplicateSel }, icon("copy", 14), "복제"),
          h("button", { class: "btn btn-danger btn-sm", onclick: deleteSel }, icon("trash", 14), "삭제"),
        ),
      ),
      issueSection,
    );
  }

  function renderStatus() {
    const errs = issues.filter((i) => i.level === "error").length, warns = issues.length - errs;
    const st = resultStatus(id);
    status.replaceChildren(...[
      errs ? h("span", { class: "bad" }, icon("warning", 14), `오류 ${errs}`) : null,
      warns ? h("span", { class: "warn" }, icon("warning", 14), `주의 ${warns}`) : null,
      !issues.length ? h("span", { class: "ok" }, icon("check-circle", 14), "배치에 문제 없음") : null,
      h("span", {}, `${L.elements.length}개 요소 · ${r1(L.width)} × ${r1(L.height)}m`),
      carry ? h("span", { class: "carry", title: "원하는 곳을 눌러 내려놓아요 · Esc 취소" }, icon("pin", 14), "커서를 따라와요 · 눌러서 내려놓기 · Esc 취소")
        : selected ? h("span", { class: "hint", title: "누른 채 끌거나, 선택된 요소를 한 번 더 눌러 집어 들어요" }, "끌거나 한 번 더 눌러 집기") : null,
      h("span", { style: { flex: 1 } }),
      st === "stale" ? h("span", { class: "warn" }, icon("restart", 14), "시뮬레이션 결과가 오래됐어요 · 다시 실행 필요") : st === "none" ? h("span", {}, "아직 시뮬레이션 전") : h("span", { class: "ok" }, icon("check", 14), "결과가 최신이에요"),
    ].filter(Boolean));
  }

  let rebuildTimer = 0;
  function renderAll() {
    issues = validate();
    renderPalette();
    renderToolbar();
    renderSvg();
    renderProps();
    renderStatus();
    clearTimeout(rebuildTimer);
    if (mode === "3d") rebuildTimer = setTimeout(rebuild3d, 120);
  }

  // 다른 창의 저장 때문에 서버 쪽 배치안을 받아 왔다 — 들고 있던 선택·되돌리기 기록은 버린다
  cleanups.push(on((topic, slot) => {
    if (topic !== "layout-replaced" || slot !== id) return;
    selected = null; carry = null; drag = null; history = []; future = [];
    svg.classList.remove("is-carrying");
    renderAll();
  }));

  const ro = new ResizeObserver(() => { if (!drag) { fitView(); renderSvg(); } });
  ro.observe(canvasWrap);
  cleanups.push(() => ro.disconnect());

  fitView();
  renderAll();
  if (params.upload) setTimeout(() => $("#ed-upload")?.querySelector("label, button")?.focus(), 400);

  return () => {
    for (const c of cleanups) c();
    clearTimeout(rebuildTimer);
    stage3d?.dispose();
  };
}

