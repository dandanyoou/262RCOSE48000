// 후기 작성 — 데스크톱은 오른쪽 사이드 패널, 모바일은 전체 화면(app.css의 모달 규칙).
// 프로토타입은 이 브라우저(localStorage)에만 저장한다. 연결 지점:
// POST /popups/{id}/reviews (본문·별점·태그·방문일), 사진은 별도 업로드 API 후 URL만 첨부.

import { EXPERIENCE_TAGS, TODAY } from "./data.js";
import { store, persistBuyer } from "./store.js";
import { h, $, icon, openModal, storage, toISODate, relTime, toast, fmtDate } from "./ui.js";
import { reviewItem } from "./buyer.js";

const RATING_TEXT = ["", "별로였어요", "아쉬웠어요", "괜찮았어요", "좋았어요", "최고였어요"];
const TITLE_MAX = 40;
const BODY_MIN = 20;
const PHOTO_MAX = 5;
const PHOTO_MB = 10;

export function openReviewModal(popup, { onSubmitted } = {}) {
  const key = `draft:${popup.id}`;
  const draft = storage.get(key, null);
  const prev = store.buyer.myReviews[popup.id];
  const init = draft || (prev ? { ...prev } : null);
  const f = {
    rating: init?.rating || 0,
    title: init?.title || "",
    body: init?.body || "",
    date: init?.date || toISODate(TODAY),
    tags: new Set(init?.tags || []),
  };
  const photos = []; // { file, url } — 사진은 임시 저장하지 않는다
  let submitted = false;
  let dirty = false;
  let savedAt = draft?.savedAt || null;

  // ── 별점 ──
  // 별 아이콘은 두 벌을 미리 넣고 클래스로만 바꾼다 — 호버 때 노드를 갈아 끼우면 클릭이 사라질 수 있다
  const starBtns = [1, 2, 3, 4, 5].map((n) => h("button", { type: "button", role: "radio", class: "rv-star", "aria-label": `${n}점 · ${RATING_TEXT[n]}`, "data-n": n }, icon("star", 28, "rv-star-off"), icon("star-fill", 28, "rv-star-on")));
  const ratingText = h("span", { class: "rv-rating-text", "aria-hidden": "true" });
  const ratingErr = h("p", { class: "rv-error", id: "rv-rating-err", hidden: true });
  const ratingGroup = h("div", { class: "rv-stars", role: "radiogroup", "aria-label": "별점", "aria-describedby": "rv-rating-err" }, ...starBtns);
  const paintStars = (hover) => {
    const v = hover || f.rating;
    starBtns.forEach((b, i) => {
      const n = i + 1;
      b.classList.toggle("is-on", n <= v);
      b.setAttribute("aria-checked", String(n === f.rating));
      b.tabIndex = (f.rating ? n === f.rating : n === 1) ? 0 : -1;
    });
    ratingText.textContent = v ? `${v}점 · ${RATING_TEXT[v]}` : "별을 눌러 평가해 주세요";
  };
  starBtns.forEach((b, i) => {
    b.addEventListener("click", () => { f.rating = i + 1; paintStars(); changed(); clearErr(ratingGroup, ratingErr); });
    b.addEventListener("mouseenter", () => paintStars(i + 1));
    b.addEventListener("mouseleave", () => paintStars());
    b.addEventListener("keydown", (e) => {
      const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
      if (!d) return;
      e.preventDefault();
      f.rating = Math.min(5, Math.max(1, (f.rating || 0) + d));
      paintStars(); changed(); clearErr(ratingGroup, ratingErr);
      starBtns[f.rating - 1].focus();
    });
  });
  paintStars();

  // ── 총평 / 상세 ──
  const titleIn = h("input", { class: "input", id: "rv-title", maxlength: TITLE_MAX, value: f.title, placeholder: "예) 향 체험 테이블이 정말 좋았어요", "aria-describedby": "rv-title-err rv-title-count" });
  const titleCount = h("span", { class: "field-hint num", id: "rv-title-count" });
  const titleErr = h("p", { class: "rv-error", id: "rv-title-err", hidden: true });
  const bodyIn = h("textarea", { class: "textarea", id: "rv-body", rows: 5, placeholder: "공간, 체험, 대기 시간, 다녀온 시간대 등을 자유롭게 적어 주세요.", "aria-describedby": "rv-body-hint rv-body-err" });
  bodyIn.value = f.body;
  const bodyHint = h("span", { class: "field-hint num", id: "rv-body-hint" });
  const bodyErr = h("p", { class: "rv-error", id: "rv-body-err", hidden: true });
  const paintCounts = () => {
    titleCount.textContent = `${titleIn.value.length}/${TITLE_MAX}`;
    const n = bodyIn.value.trim().length;
    bodyHint.textContent = n >= BODY_MIN ? `${n}자` : `${n}자 · ${BODY_MIN}자 이상 써 주세요`;
    bodyHint.classList.toggle("is-ok", n >= BODY_MIN);
  };
  titleIn.addEventListener("input", () => { f.title = titleIn.value; paintCounts(); changed(); clearErr(titleIn, titleErr); });
  bodyIn.addEventListener("input", () => { f.body = bodyIn.value; paintCounts(); changed(); if (bodyIn.value.trim().length >= BODY_MIN) clearErr(bodyIn, bodyErr); });
  paintCounts();

  // ── 사진 ──
  const fileIn = h("input", { type: "file", accept: "image/*", multiple: true, class: "sr-only", id: "rv-file", tabindex: "-1" });
  const addPhotoBtn = h("button", { type: "button", class: "rv-photo-add" }, icon("image", 20), h("span", {}, "사진 추가"), h("span", { class: "t-tiny num rv-photo-count" }));
  const photoGrid = h("div", { class: "rv-photos" });
  const photoErr = h("p", { class: "rv-error", id: "rv-photo-err", hidden: true });
  addPhotoBtn.addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", () => {
    const errors = [];
    for (const file of fileIn.files) {
      if (photos.length >= PHOTO_MAX) { errors.push(`사진은 최대 ${PHOTO_MAX}장까지 올릴 수 있어요.`); break; }
      if (!file.type.startsWith("image/")) { errors.push(`'${file.name}'은(는) 이미지 파일이 아니에요. JPG, PNG, HEIC 같은 사진만 올릴 수 있어요.`); continue; }
      if (file.size > PHOTO_MB * 1024 * 1024) { errors.push(`'${file.name}'이(가) ${PHOTO_MB}MB를 넘어요. 크기를 줄여 다시 올려 주세요.`); continue; }
      photos.push({ file, url: URL.createObjectURL(file) });
    }
    fileIn.value = "";
    photoErr.hidden = !errors.length;
    photoErr.replaceChildren(...errors.flatMap((t, i) => (i ? [h("br"), t] : [t])));
    paintPhotos();
    changed();
  });
  const paintPhotos = () => {
    $(".rv-photo-count", addPhotoBtn).textContent = `${photos.length}/${PHOTO_MAX}`;
    addPhotoBtn.disabled = photos.length >= PHOTO_MAX;
    photoGrid.replaceChildren(...photos.map((ph, i) => h("figure", { class: "rv-photo" },
      h("img", { src: ph.url, alt: `첨부 사진 ${i + 1}` }),
      h("button", { type: "button", class: "rv-photo-remove", "aria-label": `첨부 사진 ${i + 1} 삭제`, onclick: () => { URL.revokeObjectURL(ph.url); photos.splice(i, 1); paintPhotos(); changed(); addPhotoBtn.focus(); } }, icon("x", 14)),
    )), addPhotoBtn);
  };
  paintPhotos();

  // ── 방문 날짜 ──
  const minDate = toISODate(popup.start);
  const maxDate = toISODate(popup.end < TODAY ? popup.end : TODAY);
  const dateIn = h("input", { type: "date", class: "input rv-date", id: "rv-date", value: f.date, min: minDate, max: maxDate, "aria-describedby": "rv-date-err" });
  const dateErr = h("p", { class: "rv-error", id: "rv-date-err", hidden: true });
  dateIn.addEventListener("change", () => { f.date = dateIn.value; changed(); clearErr(dateIn, dateErr); });

  // ── 경험 태그 ──
  const tagChips = EXPERIENCE_TAGS.map((t) => {
    const c = h("button", { type: "button", class: "chip", "aria-pressed": String(f.tags.has(t)) }, icon("check", 13, "chip-check"), t);
    c.addEventListener("click", () => {
      if (f.tags.has(t)) f.tags.delete(t); else f.tags.add(t);
      c.setAttribute("aria-pressed", String(f.tags.has(t)));
      changed();
    });
    return c;
  });

  // ── 임시 저장 ──
  const saveState = h("span", { class: "rv-autosave t-tiny", role: "status", "aria-live": "polite" });
  const paintSaved = () => {
    if (savedAt === false) saveState.replaceChildren(icon("warning", 13), " 이 브라우저에서는 임시 저장을 할 수 없어요");
    else if (savedAt) saveState.replaceChildren(icon("check", 13), ` 임시 저장됨 · ${relTime(savedAt)}`);
    else saveState.replaceChildren("작성 내용은 자동으로 임시 저장돼요");
  };
  let saveTimer = 0;
  function changed() {
    dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const ok = storage.set(key, { rating: f.rating, title: f.title, body: f.body, date: f.date, tags: [...f.tags], savedAt: Date.now() });
      savedAt = ok ? Date.now() : false;
      paintSaved();
    }, 500);
  }
  paintSaved();
  const tick = setInterval(paintSaved, 30000);

  const restored = draft
    ? h("div", { class: "alert alert-info rv-restored" }, icon("info", 16),
      h("div", {}, h("b", {}, "이전에 쓰던 후기를 불러왔어요"), h("span", { class: "t-tiny" }, ` · ${relTime(draft.savedAt || Date.now())} 저장`), h("br"), h("span", {}, "사진은 임시 저장되지 않아 다시 첨부해야 해요.")),
      h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: discardDraft }, "지우고 새로 쓰기"))
    : null;

  function discardDraft() {
    storage.remove(key);
    f.rating = 0; f.title = ""; f.body = ""; f.date = toISODate(TODAY); f.tags.clear();
    titleIn.value = ""; bodyIn.value = ""; dateIn.value = f.date;
    tagChips.forEach((c) => c.setAttribute("aria-pressed", "false"));
    savedAt = null;
    paintStars(); paintCounts(); paintSaved();
    restored?.remove();
    dirty = false;
    starBtns[0].focus();
  }

  const field = (label, control, { hint, err, required, id } = {}) => h("div", { class: "field rv-field" },
    h("label", { class: "field-label", for: id }, h("span", {}, label, required ? h("span", { class: "rv-req", "aria-hidden": "true" }, " *") : null), hint || null),
    control, err || null);

  const form = h("form", { class: "rv-form", novalidate: true },
    h("div", { class: "rv-target" },
      h("p", { class: "t-overline" }, `${popup.category} · ${popup.brand}`),
      h("p", { class: "t-h2" }, popup.name),
      h("p", { class: "t-tiny num" }, `운영 ${fmtDate(popup.start)} – ${fmtDate(popup.end)}`),
    ),
    restored,
    h("fieldset", { class: "rv-fieldset" },
      h("legend", { class: "field-label" }, h("span", {}, "별점", h("span", { class: "rv-req", "aria-hidden": "true" }, " *"))),
      h("div", { class: "rv-rating" }, ratingGroup, ratingText),
      ratingErr,
    ),
    field("짧은 총평", titleIn, { hint: titleCount, err: titleErr, required: true, id: "rv-title" }),
    field("상세 후기", bodyIn, { hint: bodyHint, err: bodyErr, required: true, id: "rv-body" }),
    h("div", { class: "field rv-field" },
      h("span", { class: "field-label" }, h("span", {}, "사진"), h("span", { class: "field-hint" }, `최대 ${PHOTO_MAX}장 · 장당 ${PHOTO_MB}MB`)),
      photoGrid, fileIn, photoErr,
    ),
    field("방문 날짜", dateIn, { err: dateErr, required: true, id: "rv-date" }),
    h("fieldset", { class: "rv-fieldset" },
      h("legend", { class: "field-label" }, h("span", {}, "경험 태그"), h("span", { class: "field-hint" }, "해당하는 걸 모두 골라 주세요")),
      h("div", { class: "rv-tags" }, ...tagChips),
    ),
  );
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(); });

  const cancelBtn = h("button", { type: "button", class: "btn btn-ghost" }, "취소");
  const submitBtn = h("button", { type: "button", class: "btn btn-accent" }, icon("check", 15), "등록하기");
  const footer = h("div", { class: "rv-foot" }, saveState, h("div", { class: "rv-foot-btns" }, cancelBtn, submitBtn));

  const modal = openModal({
    title: prev ? "후기 다시 쓰기" : "후기 쓰기",
    body: form,
    footer,
    variant: "side",
    className: "rv-modal",
    onClose: () => {
      clearTimeout(saveTimer);
      clearInterval(tick);
      if (!submitted && dirty) {
        storage.set(key, { rating: f.rating, title: f.title, body: f.body, date: f.date, tags: [...f.tags], savedAt: Date.now() });
        toast("작성 중인 후기를 임시 저장해 두었어요", { duration: 2400 });
      }
      for (const ph of photos) URL.revokeObjectURL(ph.url);
    },
  });
  cancelBtn.addEventListener("click", () => modal.close("cancel"));
  submitBtn.addEventListener("click", submit);

  function setErr(el, errEl, msg) {
    el.setAttribute("aria-invalid", "true");
    errEl.replaceChildren(icon("warning", 13), " ", msg);
    errEl.hidden = false;
  }
  function clearErr(el, errEl) { el.removeAttribute("aria-invalid"); errEl.hidden = true; }

  function submit() {
    const bad = [];
    if (!f.rating) { setErr(ratingGroup, ratingErr, "별점을 골라 주세요."); bad.push(starBtns[0]); }
    if (!f.title.trim()) { setErr(titleIn, titleErr, "한 줄 총평을 적어 주세요."); bad.push(titleIn); }
    if (f.body.trim().length < BODY_MIN) { setErr(bodyIn, bodyErr, `상세 후기를 ${BODY_MIN}자 이상 써 주세요. (지금 ${f.body.trim().length}자)`); bad.push(bodyIn); }
    if (!f.date) { setErr(dateIn, dateErr, "방문한 날짜를 골라 주세요."); bad.push(dateIn); }
    else if (f.date > maxDate) { setErr(dateIn, dateErr, "아직 오지 않은 날짜예요. 실제로 방문한 날짜를 골라 주세요."); bad.push(dateIn); }
    else if (f.date < minDate) { setErr(dateIn, dateErr, `이 팝업은 ${fmtDate(popup.start)}에 시작했어요. 운영 기간 안의 날짜를 골라 주세요.`); bad.push(dateIn); }
    if (bad.length) { bad[0].focus(); return; }

    const review = { rating: f.rating, title: f.title.trim(), body: f.body.trim(), date: f.date, tags: [...f.tags], photos: photos.length, photoNames: photos.map((p) => p.file.name), createdAt: Date.now() };
    store.buyer.myReviews[popup.id] = review;
    persistBuyer();
    storage.remove(key);
    submitted = true;
    clearTimeout(saveTimer);
    onSubmitted?.(review);
    showSuccess(review);
  }

  function showSuccess(review) {
    const body = $(".modal-body", modal.dialog);
    body.replaceChildren(h("div", { class: "rv-success" },
      h("div", { class: "rv-success-icon" }, icon("check", 26)),
      h("h3", { class: "t-h2", tabindex: "-1" }, "후기가 등록됐어요"),
      h("p", { class: "t-small" }, "다른 방문자가 팝업을 고를 때 도움이 될 거예요."),
      reviewItem({ ...review, author: "나", mine: true }),
      h("p", { class: "alert alert-neutral t-tiny" }, icon("info", 14), h("span", {}, "프로토타입이라 이 브라우저에만 저장돼요. 사진은 올리지 않고 장수만 기록했어요. 연결 지점: 후기 등록 API, 사진 업로드 API.")),
    ));
    const viewBtn = h("button", { type: "button", class: "btn btn-accent" }, "내 후기 보기");
    viewBtn.addEventListener("click", () => {
      modal.close("done");
      setTimeout(() => document.querySelector(".bx-review.is-mine")?.scrollIntoView({ block: "center", behavior: "smooth" }), 400);
    });
    const closeBtn = h("button", { type: "button", class: "btn btn-ghost" }, "닫기");
    closeBtn.addEventListener("click", () => modal.close("done"));
    footer.replaceChildren(h("span"), h("div", { class: "rv-foot-btns" }, closeBtn, viewBtn));
    $(".modal-title", modal.dialog).textContent = "등록 완료";
    $(".rv-success h3", body).focus();
  }

  return modal;
}
