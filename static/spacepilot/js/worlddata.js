// 실사 스크롤월드 영상 정보 — scrollworld_preview의 조립 스크립트(assemble_world.py)가 다시 써 준다.
// segs: 상점 한 곳의 구간. t0(하늘에서 내려가기 시작) → door(입구 앞) → inside(매장 안) → leave(빠져나오기) → t1(다음 상점 하늘).
export const WORLD_CLIP = { src: "media/world/seongsu_world.mp4", poster: "media/world/seongsu_world.jpg", duration: 199.067 };
export const WORLD_INTRO = 5.042; // 맨 앞 "성수 전경" 구간 길이(초)
export const WORLD_SEGS = [
  { id: "p04", t0: 5.042, door: 8.542, inside: 12.842, leave: 16.242, t1: 20.042 },
  { id: "p14", t0: 20.042, door: 23.542, inside: 27.842, leave: 31.242, t1: 35.042 },
  { id: "p12", t0: 35.042, door: 38.542, inside: 42.842, leave: 46.242, t1: 50.042 },
  { id: "p07", t0: 50.042, door: 53.542, inside: 57.842, leave: 61.242, t1: 65.042 },
  { id: "p03", t0: 65.042, door: 68.542, inside: 72.842, leave: 76.242, t1: 80.042 },
  { id: "p09", t0: 80.042, door: 83.542, inside: 87.842, leave: 91.242, t1: 95.042 },
  { id: "p02", t0: 95.042, door: 98.542, inside: 102.842, leave: 106.242, t1: 110.042 },
  { id: "p10", t0: 110.042, door: 113.542, inside: 117.842, leave: 121.242, t1: 125.042 },
  { id: "p01", t0: 125.042, door: 128.542, inside: 132.842, leave: 136.242, t1: 140.042 },
  { id: "p06", t0: 140.042, door: 143.542, inside: 147.842, leave: 151.242, t1: 155.042 },
  { id: "p11", t0: 155.042, door: 158.542, inside: 162.842, leave: 166.242, t1: 170.042 },
  { id: "p13", t0: 170.042, door: 173.542, inside: 177.842, leave: 181.242, t1: 185.042 },
  { id: "p08", t0: 184.442, door: 188.042, inside: 191.142, leave: 194.342, t1: 199.067 },
];
