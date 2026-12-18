// 거리 걷기에 세우는 건물 — scrollworld_preview의 조립 스크립트(assemble_street.py)가 다시 써 준다.
// src: 건물 정면 사진, depth: 그 사진의 깊이(가까울수록 밝다), ratio: 가로/세로, height: 건물 높이(m), door: 문의 가로 위치(0~1)
export const STREET_FACADES = [
  { id: "p04", src: "media/street/p04.jpg", depth: "media/street/p04_d.jpg", ratio: 0.954, height: 9.3, door: 0.516 },
  { id: "p14", src: "media/street/p14.jpg", depth: "media/street/p14_d.jpg", ratio: 1.043, height: 9.94, door: 0.312 },
  { id: "p12", src: "media/street/p12.jpg", depth: "media/street/p12_d.jpg", ratio: 1.022, height: 10.58, door: 0.504 },
  { id: "p07", src: "media/street/p07.jpg", depth: "media/street/p07_d.jpg", ratio: 0.971, height: 9.62, door: 0.505 },
  { id: "p03", src: "media/street/p03.jpg", depth: "media/street/p03_d.jpg", ratio: 1.05, height: 10.26, door: 0.501 },
  { id: "p09", src: "media/street/p09.jpg", depth: "media/street/p09_d.jpg", ratio: 1.048, height: 9.3, door: 0.511 },
  { id: "p02", src: "media/street/p02.jpg", depth: "media/street/p02_d.jpg", ratio: 1.05, height: 9.94, door: 0.498 },
  { id: "p10", src: "media/street/p10.jpg", depth: "media/street/p10_d.jpg", ratio: 1.048, height: 10.58, door: 0.46 },
  { id: "p01", src: "media/street/p01.jpg", depth: "media/street/p01_d.jpg", ratio: 0.965, height: 9.62, door: 0.529 },
  { id: "p06", src: "media/street/p06.jpg", depth: "media/street/p06_d.jpg", ratio: 0.969, height: 10.26, door: 0.51 },
  { id: "p11", src: "media/street/p11.jpg", depth: "media/street/p11_d.jpg", ratio: 0.992, height: 9.3, door: 0.503 },
  { id: "p13", src: "media/street/p13.jpg", depth: "media/street/p13_d.jpg", ratio: 1.018, height: 9.94, door: 0.538 },
  { id: "p05", src: "media/street/p05.jpg", depth: "media/street/p05_d.jpg", ratio: 1.022, height: 10.58, door: 0.504 },
  { id: "p08", src: "media/street/p08.jpg", depth: "media/street/p08_d.jpg", ratio: 1.05, height: 9.62, door: 0.448 },
];
export const STREET_ENDS = ["media/street/end_a.jpg", "media/street/end_b.jpg"];
// 위에서 찍은 골목 바닥 사진 (없으면 그린 아스팔트)
export const STREET_GROUND = "media/street/ground.jpg";
