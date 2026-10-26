// 혼잡도 히트맵 캔버스 렌더러. 서버가 보내는 raw density를 받아서
// 0~1로 정규화하고 초록(여유) -> 노랑 -> 빨강(혼잡) 색으로 그린다.
// compare.html에서는 maxDensity를 두 배치안 공통값으로 넘겨서 같은 스케일로 비교한다.

function densityColor(t) {
  // t: 0..1
  t = Math.max(0, Math.min(1, t));
  if (t < 0.5) {
    const k = t / 0.5;
    const r = Math.round(74 + (250 - 74) * k);
    const g = Math.round(222 + (204 - 222) * k);
    const b = Math.round(128 + (21 - 128) * k);
    return `rgb(${r},${g},${b})`;
  }
  const k = (t - 0.5) / 0.5;
  const r = Math.round(250 + (220 - 250) * k);
  const g = Math.round(204 + (38 - 204) * k);
  const b = Math.round(21 + (38 - 21) * k);
  return `rgb(${r},${g},${b})`;
}

function renderHeatmap(canvas, geometry, heatmap, opts) {
  opts = opts || {};
  const pad = 16;
  const vw = geometry.venue_width, vh = geometry.venue_height;
  const scale = Math.min((canvas.width - pad * 2) / vw, (canvas.height - pad * 2) / vh);
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const toPx = (x, y) => [pad + x * scale, pad + y * scale];

  // 바닥
  ctx.fillStyle = "#fafaf9";
  ctx.fillRect(pad, pad, vw * scale, vh * scale);

  // 히트맵 셀
  const cellSize = heatmap.cell_size || 1;
  const maxDensity = opts.maxDensity || Math.max(1, ...heatmap.cells.map((c) => c.density));
  heatmap.cells.forEach((c) => {
    const [px, py] = toPx(c.x - cellSize / 2, c.y - cellSize / 2);
    ctx.fillStyle = densityColor(c.density / maxDensity);
    ctx.globalAlpha = 0.75;
    ctx.fillRect(px, py, cellSize * scale, cellSize * scale);
  });
  ctx.globalAlpha = 1;

  // 부스
  geometry.booths.forEach((b) => {
    const [px, py] = toPx(b.x, b.y);
    ctx.strokeStyle = "#1a1a1a";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px, py, b.w * scale, b.h * scale);
    ctx.fillStyle = "#1a1a1a";
    ctx.font = "11px -apple-system, sans-serif";
    ctx.fillText(b.name, px + 3, py + 13);
  });

  // 입구/출구
  const [ex, ey] = toPx(geometry.entrance.x, geometry.entrance.y);
  const [xx, xy] = toPx(geometry.exit.x, geometry.exit.y);
  ctx.fillStyle = "#2563eb";
  ctx.beginPath(); ctx.arc(ex, ey, 6, 0, Math.PI * 2); ctx.fill();
  ctx.font = "11px -apple-system, sans-serif";
  ctx.fillText("입구", ex + 8, ey + 4);
  ctx.fillStyle = "#16a34a";
  ctx.beginPath(); ctx.arc(xx, xy, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillText("출구", xx + 8, xy + 4);

  // 테두리
  ctx.strokeStyle = "#ddd";
  ctx.lineWidth = 1;
  ctx.strokeRect(pad, pad, vw * scale, vh * scale);
}
