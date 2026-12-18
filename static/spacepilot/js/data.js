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

const p = (id, name, brand, category, start, end, hours, savesWeek, reviewsWeek, saves, reviews, rating, rankPrev, desc, tags, street, sign) => ({
  id, name, brand, category, region: "성수",
  start: dayOffset(start), end: dayOffset(end), hours,
  savesWeek, reviewsWeek, saves, reviews, rating, rankPrev, desc,
  tags: Object.fromEntries(EXPERIENCE_TAGS.map((t, i) => [t, tags[i] || 0])),
  address: `성수동 ${street} (데모 주소)`,
  sign,
});

export const POPUPS = [
  p("p01", "오브제 하우스", "OBJET", "라이프스타일", -6, 12, "11:00 – 20:00", 312, 41, 2140, 186, 4.6, 3, "향 체험 테이블과 각인 서비스가 있는 생활용품 쇼룸.", [88, 41, 64, 30, 12, 20], "연무장길", "#E9E4DA"),
  p("p02", "향의 서재", "Maison Lune", "뷰티·향", -10, 3, "12:00 – 21:00", 268, 52, 3010, 240, 4.7, 1, "책장처럼 꾸민 시향 공간. 나만의 향 조합 키트를 만들 수 있어요.", [96, 70, 58, 22, 6, 31], "연무장5길", "#B0658A"),
  p("p03", "모노 베이커리 랩", "MONO", "푸드", -1, 20, "10:00 – 19:00", 401, 18, 640, 34, 4.4, null, "한정 메뉴를 시식하고 굽는 과정을 볼 수 있는 베이커리 팝업.", [20, 12, 15, 4, 2, 9], "성수이로", "#C98A3D"),
  p("p04", "슬로우 니트 클럽", "slow.knit", "패션", -14, 2, "11:00 – 20:00", 120, 15, 1820, 210, 4.3, 4, "가을 니트 컬렉션과 수선 워크숍.", [40, 22, 30, 25, 18, 27], "연무장길", "#4E5BC6"),
  p("p05", "필름 스튜디오 24", "Studio 24", "아트·전시", -4, 25, "12:00 – 22:00", 233, 37, 980, 102, 4.5, 6, "필름 카메라로 찍고 현장에서 인화해 주는 전시형 스튜디오.", [52, 33, 81, 10, 5, 14], "성수일로", "#6D6A9C"),
  p("p06", "그린룸 플랜트", "GREENROOM", "라이프스타일", -20, 1, "10:00 – 19:00", 64, 9, 1500, 175, 4.2, 7, "식물 분갈이 체험과 반려식물 상담.", [45, 38, 20, 12, 30, 22], "성수이로", "#5E8B74"),
  p("p07", "라이트 앤 사운드", "Lumen", "아트·전시", 0, 30, "13:00 – 21:00", 355, 12, 410, 15, 4.8, null, "빛과 소리로 채운 몰입형 전시. 20분 단위 회차 입장.", [12, 9, 11, 1, 0, 3], "연무장7길", "#6D6A9C"),
  p("p08", "곰돌이 문방구", "Bearbook", "캐릭터·굿즈", -8, 8, "11:00 – 20:00", 290, 60, 2600, 320, 4.1, 2, "캐릭터 문구 한정판과 스탬프 투어.", [30, 25, 70, 90, 3, 18], "성수일로", "#C2614E"),
  p("p09", "스니커 아카이브", "ARCHIVE", "패션", -3, 18, "11:00 – 21:00", 210, 22, 760, 64, 4.4, 9, "90년대 스니커 아카이브 전시와 한정 발매.", [28, 10, 33, 26, 4, 8], "연무장5길", "#3E4350"),
  p("p10", "블루 테이블 키친", "Blue Table", "푸드", -12, 4, "11:30 – 21:00", 98, 20, 1340, 150, 4.0, 5, "셰프 협업 코스를 소규모로 맛보는 테이블 팝업.", [35, 18, 22, 3, 6, 40], "성수이로", "#4C6C8C"),
  p("p11", "캔들 아틀리에", "Atelier Wick", "뷰티·향", -2, 15, "12:00 – 20:00", 176, 25, 520, 48, 4.6, 12, "캔들 원데이 클래스와 시즌 향 출시.", [25, 30, 18, 12, 4, 10], "연무장7길", "#D4A15A"),
  p("p12", "북앤레코드 성수", "B&R", "아트·전시", -25, 6, "12:00 – 22:00", 72, 8, 1900, 205, 4.3, 8, "독립출판물과 LP를 함께 듣는 청음 서가.", [50, 15, 26, 18, 25, 16], "성수일로", "#7A6A58"),
  p("p13", "웨더 스포츠 랩", "WEATHER", "패션", 4, 28, "11:00 – 20:00", 140, 0, 140, 0, 0, null, "기능성 아우터 테스트 룸. 비·바람 체험 부스가 있어요.", [0, 0, 0, 0, 0, 0], "연무장길", "#5C7A8A"),
  p("p14", "말랑 젤리 상점", "MALLANG", "캐릭터·굿즈", -5, 10, "11:00 – 20:00", 188, 33, 870, 96, 4.2, 10, "젤리 캐릭터 굿즈와 뽑기 존.", [22, 18, 40, 55, 2, 9], "성수이로", "#E08B9A"),
];

// 입장 방식과 지금 대기(데모). entry: onsite 현장 대기만 · pre 사전 예약만 · both 둘 다 · free 대기 없이 입장.
// [입장 방식, 지금 대기 인원, 예상 대기(분), 오늘 남은 사전 예약 자리]
// 연결 지점: 현장 대기 등록 시스템(태블릿 대기표·대기 앱)과 예약 API — GET /popups/{id}/queue
const QUEUE = {
  p01: ["both", 12, 25, 8], p02: ["both", 34, 60, 0], p03: ["onsite", 18, 30], p04: ["onsite", 3, 5],
  p05: ["pre", null, null, 6], p06: ["free", 0, 0], p07: ["pre", null, null, 14], p08: ["both", 46, 70, 2],
  p09: ["both", 21, 40, 5], p10: ["pre", null, null, 4], p11: ["both", 6, 10, 9], p12: ["free", 0, 0],
  p13: ["pre", null, null, 40], p14: ["onsite", 15, 20],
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

export const SAMPLE_REVIEWS = {
  p01: [
    { author: "민지", rating: 5, title: "각인 서비스가 생각보다 빨라요", body: "평일 오후라 대기 없이 바로 체험했어요. 향 테이블 조명이 예뻐서 사진이 잘 나와요.", tags: ["공간이 예뻐요", "체험이 좋아요"], date: -2 },
    { author: "hoon", rating: 4, title: "포토존 앞이 좀 붐볐어요", body: "입구 바로 앞 포토존에 줄이 생겨서 들어가기까지 조금 걸렸어요.", tags: ["사진 찍기 좋아요"], date: -4 },
  ],
  p02: [
    { author: "서연", rating: 5, title: "향 조합 키트 최고", body: "책장 사이를 걸으면서 시향하는 구성이 좋았어요. 주말엔 오전에 가는 걸 추천해요.", tags: ["공간이 예뻐요", "체험이 좋아요"], date: -1 },
    { author: "j.lee", rating: 4, title: "곧 끝나서 아쉬워요", body: "조용하고 차분한 분위기. 직원분 설명이 자세했어요.", tags: ["직원이 친절해요"], date: -3 },
  ],
};

// 미니어처 도시(성수 데모 구역)의 길 — 지도 보기와 미니어처 보기가 같은 데이터를 쓴다.
// 단위는 미니어처 월드 좌표(1 = 약 4m). x 오른쪽, z 아래(남쪽).
export const CITY = {
  radius: 15,
  streets: GEODATA.streets,
};
