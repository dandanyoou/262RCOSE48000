import { GEODATA } from "./geodata.js";
// 데모 데이터. 화면에 나오는 숫자 중 실제로 수집된 값은 하나도 없다 —
// 화면에서는 항상 "데모 데이터" / "시뮬레이션 예상치"로 표시한다.
// 날짜는 페이지를 연 날 기준 상대값이라 언제 열어도 "곧 종료", "새로 오픈"이 의미가 맞다.

const DAY = 86400000;
export const TODAY = (() => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
})();
export const dayOffset = (n) => new Date(TODAY.getTime() + n * DAY);
export const daysBetween = (a, b) => Math.round((b - a) / DAY);

// ── 판매자 ────────────────────────────────────────────────────────────────

export const PROJECT = {
  name: "오브제 성수 팝업",
  brand: "OBJET",
  place: "성수동2가 연무장길 1층 (데모)",
  width: 18,
  height: 12,
  openDate: dayOffset(12),
  openHour: 11, // 시뮬레이션 시계의 0분 = 오전 11시
};

export const ELEMENT_KINDS = {
  entrance: { label: "입구", icon: "door-in", size: [2.4, 0.5], hint: "벽에 붙여 두세요. 방문자가 여기서 들어옵니다." },
  exit: { label: "출구", icon: "door-out", size: [2, 0.5], hint: "벽에 붙여 두세요. 관람을 마친 방문자가 나갑니다." },
  counter: { label: "판매대", icon: "counter", size: [3, 1], hint: "평균 체류 약 1분 30초 · 길이 1m당 1명 남짓 동시 응대" },
  experience: { label: "체험존", icon: "experience", size: [3, 2.4], hint: "평균 체류 약 4분 · 면적 1.6㎡당 1명 동시 이용" },
  photo: { label: "포토존", icon: "photo", size: [2.4, 1.4], hint: "평균 체류 약 1분 · 한 번에 1~2팀" },
  rack: { label: "행거", icon: "rack", size: [1.8, 0.6], hint: "옷을 거는 행거 · 앞뒤에서 고르니 양쪽에 통로를 두세요" },
  table: { label: "진열 테이블", icon: "table", size: [1.6, 1], hint: "상품을 펼쳐 두는 낮은 테이블 · 사방에서 둘러봐요" },
  shelf: { label: "벽 선반", icon: "shelf", size: [2.4, 0.45], hint: "벽에 붙이는 진열장 · 앞쪽 한 면에서만 봐요" },
  fixture: { label: "고정 시설물", icon: "fixture", size: [0.8, 0.8], hint: "기둥·창고처럼 방문자가 지나갈 수 없는 곳" },
};

const el = (id, kind, label, x, y, w, h, rot = 0) => ({ id, kind, label, x, y, w, h, rot });

export const LAYOUTS = {
  A: {
    id: "A",
    name: "A안 · 현재 배치",
    venueName: PROJECT.name,
    width: 18,
    height: 12,
    updatedAt: Date.now() - 2 * 3600 * 1000,
    elements: [
      el("a-ent", "entrance", "입구", 3, 11.75, 2.4, 0.5),
      el("a-exit", "exit", "출구", 15.2, 11.75, 2, 0.5),
      el("a-photo", "photo", "시그니처 포토존", 4.2, 9.2, 2.6, 1.4),
      el("a-new", "counter", "신제품 판매대", 8.6, 8.8, 3.2, 1),
      el("a-goods", "counter", "굿즈 판매대", 14, 2.6, 3.6, 1),
      el("a-scent", "experience", "향 체험 테이블", 9.6, 4.2, 3.4, 2.4),
      el("a-engrave", "experience", "커스텀 각인존", 3.4, 3.2, 3, 2.2),
      el("a-pay", "counter", "계산대", 13.2, 9.9, 2.2, 0.9),
      el("a-col", "fixture", "기둥", 12.6, 6.8, 0.6, 0.6),
      el("a-store", "fixture", "창고", 16.8, 6.6, 2.0, 2.4),
    ],
  },
  B: {
    id: "B",
    name: "B안 · 포토존 안쪽 이동",
    venueName: PROJECT.name,
    width: 18,
    height: 12,
    updatedAt: Date.now() - 26 * 3600 * 1000,
    elements: [
      el("b-ent", "entrance", "입구", 3, 11.75, 2.4, 0.5),
      el("b-exit", "exit", "출구", 15.2, 11.75, 2, 0.5),
      el("b-photo", "photo", "시그니처 포토존", 14.4, 1.4, 2.6, 1.4),
      el("b-new", "counter", "신제품 판매대", 6.4, 6.6, 3.2, 1),
      el("b-goods", "counter", "굿즈 판매대", 0.95, 6.4, 3.6, 1, 90),
      el("b-scent", "experience", "향 체험 테이블", 9.8, 4.4, 3.4, 2.4),
      el("b-engrave", "experience", "커스텀 각인존", 4.4, 2.0, 3, 2.2),
      el("b-pay", "counter", "계산대", 13.2, 9.9, 2.2, 0.9),
      el("b-col", "fixture", "기둥", 12.6, 6.8, 0.6, 0.6),
      el("b-store", "fixture", "창고", 16.8, 6.6, 2.0, 2.4),
    ],
  },
};

// 방문객 유형. 선호도는 구역 종류별 방문 가중치, patience는 대기를 견디는 시간(초).
// 근거가 없는 추정치라 personas.evidence_logs(개발 가이드 4절)가 0인 상태에 해당한다.
export const PERSONAS = {
  browse: { label: "둘러보기형", desc: "포토존과 진열 위주로 짧게 머뭅니다", color: "#8C8579", prefer: { photo: 3, counter: 1.4, experience: 0.6, rack: 1.4, table: 1.6, shelf: 1 }, stops: [2, 4], dwell: 0.75, patience: 70, speed: 1.15 },
  experience: { label: "체험형", desc: "체험존에 오래 머물고 대기도 잘 견딥니다", color: "#4E5BC6", prefer: { experience: 3, photo: 1, counter: 0.8, rack: 0.8, table: 1, shelf: 0.6 }, stops: [2, 3], dwell: 1.3, patience: 240, speed: 0.95 },
  buy: { label: "구매형", desc: "판매대와 계산대를 중심으로 움직입니다", color: "#5E8B74", prefer: { counter: 3, experience: 0.8, photo: 0.5, rack: 2.4, table: 2, shelf: 1.8 }, stops: [2, 3], dwell: 1, patience: 140, speed: 1.05 },
};

export const DEFAULT_SIM = {
  visitors: 320,
  mix: { browse: 40, experience: 35, buy: 25 },
  arrival: "rush",
  durationMin: 60,
};

export const ARRIVAL_OPTIONS = [
  { value: "steady", label: "균일", desc: "시간 내내 비슷하게 입장" },
  { value: "rush", label: "오픈 직후 집중", desc: "처음 15분에 절반 가까이 입장" },
  { value: "ramp", label: "점점 증가", desc: "후반으로 갈수록 입장 증가" },
];

// ── 구매자 ────────────────────────────────────────────────────────────────

export const CATEGORIES = ["패션", "뷰티·향", "푸드", "라이프스타일", "아트·전시", "캐릭터·굿즈"];
export const CATEGORY_COLORS = {
  패션: "#4E5BC6",
  "뷰티·향": "#B0658A",
  푸드: "#C98A3D",
  라이프스타일: "#5E8B74",
  "아트·전시": "#6D6A9C",
  "캐릭터·굿즈": "#C2614E",
};
export const REGIONS = ["성수", "한남", "홍대", "여의도"];
export const EXPERIENCE_TAGS = ["공간이 예뻐요", "체험이 좋아요", "사진 찍기 좋아요", "굿즈가 좋아요", "대기가 짧아요", "직원이 친절해요"];

const day = (v) => (typeof v === "string" ? new Date(v + "T00:00:00") : dayOffset(v));
const p = (id, name, brand, category, start, end, hours, savesWeek, reviewsWeek, saves, reviews, rating, rankPrev, desc, tags, address, sign, venue = "") => ({
  id, name, brand, category, region: "성수",
  start: day(start), end: day(end), hours,
  savesWeek, reviewsWeek, saves, reviews, rating, rankPrev, desc,
  tags: Object.fromEntries(EXPERIENCE_TAGS.map((t, i) => [t, tags[i] || 0])),
  address: `서울 성동구 ${address}${venue ? ` · ${venue}` : ""}`,
  sign,
});

// 실제 성수 팝업. 이름·기간·운영시간·주소는 공개 게시물(팝가 popga.co.kr · 위픽레터 letter.wepick.kr)에서 2026-12-16에 확인한 값이다.
// 저장·후기·평점·대기 수치와 사진·3D 공간은 데모용이고, 브랜드와 제휴한 서비스가 아니다(화면에도 그렇게 적는다). 생성 이미지에는 로고·상표를 넣지 않는다.
export const POPUP_SOURCE = "팝가 · 위픽레터 공개 게시물 (2026-12-16 확인)";
export const POPUPS = [
  p("p01", "2026 올리브영 어워즈 팝업", "올리브영", "뷰티·향", "2026-11-29", "2026-12-28", "10:00 – 22:00", 312, 41, 2140, 186, 4.6, 3, "올해의 K뷰티 수상작을 둘러보고, 스탬프를 모아 럭키드로우에 참여해요.", [88, 41, 64, 30, 12, 20], "연무장7길 13", "#E9E4DA", "올리브영N 성수"),
  p("p02", "샤넬 홀리데이 팝업", "CHANEL", "뷰티·향", "2026-11-21", "2026-12-31", "11:00 – 20:00", 268, 52, 3010, 240, 4.7, 1, "겨울 산장 콘셉트 공간에서 향수를 시향하고 스키 포토부스에서 사진을 찍어요.", [96, 70, 58, 22, 6, 31], "성수이로7가길 9", "#B0658A"),
  p("p03", "응메네코 베이커리 팝업", "응메네코", "캐릭터·굿즈", "2026-11-27", "2026-12-25", "10:00 – 20:00", 401, 18, 640, 34, 4.4, null, "소금빵 캐릭터 응메네코의 베이커리 콘셉트 공간. 굿즈를 구경할 수 있어요.", [20, 12, 15, 4, 2, 9], "연무장길 29-9", "#C98A3D"),
  p("p04", "UGG 성수 팝업", "UGG", "패션", "2026-11-05", "2026-12-30", "11:00 – 20:30", 120, 15, 1820, 210, 4.3, 4, "홀리데이 시즌 슈즈를 신어 보고, 구매 금액대별 한정 기프트를 받아요.", [40, 22, 30, 25, 18, 27], "연무장7길 16", "#4E5BC6"),
  p("p05", "2026 기억 저장소 : SEED VAULT 26", "SK텔레콤 T 팩토리", "아트·전시", "2026-11-21", "2027-01-24", "11:00 – 20:00", 233, 37, 980, 102, 4.5, 6, "질문에 답하며 한 해의 기억을 메모리 카드에 담는 전시. 마당에는 화이트 보물트리가 있어요.", [52, 33, 81, 10, 5, 14], "연무장1길 7-1", "#6D6A9C", "T 팩토리 성수"),
  p("p06", "토리든 팝업", "Torriden", "뷰티·향", "2026-11-29", "2026-12-30", "10:00 – 22:00", 64, 9, 1500, 175, 4.2, 7, "올리브영 어워즈 수상 제품을 발라 보고 포토존에서 인증샷을 남겨요.", [45, 38, 20, 12, 30, 22], "성수이로 108", "#5E8B74", "올리브영 뷰티 맨션 성수"),
  p("p07", "기묘한 이야기 팝업", "넷플릭스 기묘한 이야기", "캐릭터·굿즈", "2026-12-04", "2027-02-01", "11:00 – 21:00", 355, 12, 410, 15, 4.8, null, "작품 속 공간을 재현한 포토존에서 스탬프를 모으고 한정 굿즈를 만나요.", [12, 9, 11, 1, 0, 3], "연무장5길 9-16", "#6D6A9C", "렉트 커먼즈 성수"),
  p("p08", "디즈니 스타라이트 빌리지", "Disney", "캐릭터·굿즈", "2026-12-08", "2027-01-31", "11:00 – 19:00", 290, 60, 2600, 320, 4.1, 2, "나 홀로 집에 포토존과 마블 코너, 디즈니 굿즈를 만나는 홀리데이 빌리지.", [30, 25, 70, 90, 3, 18], "연무장15길 11", "#C2614E", "에스팩토리 D동"),
  p("p09", "쿠에른 홀리데이 팝업", "CUEREN", "패션", "2026-12-01", "2027-01-17", "10:00 – 22:00", 210, 22, 760, 64, 4.4, 9, "트리 마을에서 윈터 컬렉션을 보고 핫초콜릿 바에서 한 잔 해요.", [28, 10, 33, 26, 4, 8], "성수이로 71", "#3E4350", "태너리"),
  p("p10", "도레도레 서울모찌치즈케이크", "DORE DORE", "푸드", "2026-11-18", "2026-12-31", "10:00 – 21:00", 98, 20, 1340, 150, 4.0, 5, "카페 파벤에서 서울모찌치즈케이크와 성수 한정 신메뉴를 맛봐요.", [35, 18, 22, 3, 6, 40], "성수이로 65", "#4C6C8C", "카페 파벤"),
  p("p11", "오브제바이쿤달 Holiday Wishes", "objet by KUNDAL", "뷰티·향", "2026-12-01", "2026-12-31", "15:00 – 22:00", 176, 25, 520, 48, 4.6, 12, "홀리데이 에디션 디퓨저 향을 맡아 보고 소원 트리에 소원을 걸어요.", [25, 30, 18, 12, 4, 10], "뚝섬로13길 33", "#D4A15A", "원밀리언 댄스스튜디오 1층"),
  p("p12", "짱구는 못말려 전시 : 놀자! 시공간 대모험", "짱구는 못말려", "아트·전시", "2026-10-17", "2027-01-24", "11:00 – 20:00", 72, 8, 1900, 205, 4.3, 8, "떡잎마을 방범대와 시공간을 넘나드는 인터랙티브 체험 전시.", [50, 15, 26, 18, 25, 16], "연무장5길 9-29", "#7A6A58"),
  p("p13", "리버뉴스 팝업", "리버뉴스", "패션", "2026-12-01", "2026-12-28", "12:00 – 21:00", 140, 12, 410, 38, 4.3, 11, "26FW 컬렉션을 직접 입어 보고 구매 금액별 사은품을 받아요.", [18, 9, 14, 11, 6, 8], "연무장길 37-21", "#5C7A8A"),
  p("p14", "베리시 X 헬로키티 팝업", "VERISH X Hello Kitty", "패션", "2026-12-01", "2026-12-31", "11:00 – 22:00", 188, 33, 870, 96, 4.2, 10, "헬로키티 패턴 언더웨어·슬립웨어 컬래버 컬렉션을 만나요.", [22, 18, 40, 55, 2, 9], "연무장길 36", "#E08B9A", "베리시 성수 플래그십"),
];

// 입장 방식과 지금 대기(데모). entry: onsite 현장 대기만 · pre 사전 예약만 · both 둘 다 · free 대기 없이 입장.
// [입장 방식, 지금 대기 인원, 예상 대기(분), 오늘 남은 사전 예약 자리]
// 연결 지점: 현장 대기 등록 시스템(태블릿 대기표·대기 앱)과 예약 API — GET /popups/{id}/queue
const QUEUE = {
  p01: ["onsite", 12, 25], p02: ["both", 34, 60, 0], p03: ["free", 0, 0], p04: ["onsite", 3, 5],
  p05: ["onsite", 8, 15], p06: ["onsite", 6, 10], p07: ["both", 46, 70, 14], p08: ["pre", null, null, 2],
  p09: ["onsite", 21, 40], p10: ["onsite", 9, 15], p11: ["free", 0, 0], p12: ["onsite", 15, 20],
  p13: ["onsite", 4, 5], p14: ["onsite", 15, 20],
};
for (const p of POPUPS) {
  const [entry, waiting, waitMin, slotsLeft = null] = QUEUE[p.id];
  p.queue = { entry, waiting, waitMin, slotsLeft };
  // 상품·공간 분위기 사진 — 데모용 생성 이미지(Dreamina · GPT Image 2.5). 실제로는 판매자가 올린 사진.
  p.photos = [
    { src: `media/popups/${p.id}-1.jpg`, thumb: `media/popups/${p.id}-1-s.jpg`, caption: "대표 상품" },
    { src: `media/popups/${p.id}-2.jpg`, thumb: `media/popups/${p.id}-2-s.jpg`, caption: "공간 분위기" },
  ];
}

export const SAMPLE_REVIEWS = {}; // 실제 행사라 지어낸 후기 예시는 싣지 않는다


// 미니어처 도시(성수 데모 구역)의 길 — 지도 보기와 미니어처 보기가 같은 데이터를 쓴다.
// 단위는 미니어처 월드 좌표(1 = 약 4m). x 오른쪽, z 아래(남쪽).
export const CITY = {
  radius: 15,
  streets: GEODATA.streets,
};
