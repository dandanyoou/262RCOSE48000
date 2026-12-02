"""사람 추적(CCTV 영상 → 사람별 동선) 기술 검증용 독립 프로토타입.

person_detection_demo.py(한 장에서 사람 수 세기)의 다음 단계다. 영상의 매
프레임에서 YOLO로 사람을 찾고, ByteTrack으로 같은 사람에게 같은 ID를 유지해
발 위치를 이어 붙이면 "누가 어디서 어디로 걸었나"가 선으로 남는다 —
시뮬레이터(행동 분석의 동선 레이어)가 가상으로 그리던 것을 실제 영상에서
뽑는 셈이다.

실행:
  cd prototypes && . .venv312/bin/activate
  python3 person_tracking_demo.py <영상 경로> [--out tracking_out] [--staff-color blue]

처리 순서:
  1) 추적   프레임마다 YOLO 탐지 → ByteTrack으로 ID 부여
  2) 정리   의심스러운 연결은 끊고, 확실한 조각만 다시 잇고, 오탐을 버림
            (--staff-color를 주면 그 색 상의를 입은 사람을 직원으로 갈라냄)
  3) 그리기 박스·ID·동선을 얹은 영상과, 빈 매장 위 전체 동선 지도

산출물(--out 폴더):
  tracked.mp4     박스·ID·지나온 동선을 얹은 영상
  paths.jpg       사람을 지운 빈 매장 배경 위에 전체 동선만 그린 지도
  tracks.json     ID별 [프레임, x, y] 좌표 (이미지 픽셀, 발 위치 기준) + 직원 ID 목록
  staff.jpg       (--staff-color) 직원으로 판정된 사람들 모음 — 눈으로 검수용

주의: 좌표는 아직 이미지 픽셀이다. 매장 평면 좌표로 쓰려면 카메라별
캘리브레이션(호모그래피)이 한 번 필요하다 — person_detection_demo.py와 같다.
또 이 스크립트는 검수용으로 영상을 저장한다. NFR-20("영상 비저장")을 지키려면
현장에서는 tracks.json(좌표)만 남기고 영상 출력은 꺼야 한다.
"""

import argparse
import colorsys
import json
import subprocess
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

HERE = Path(__file__).parent
MIN_TRACK_FRAMES = 15   # 이보다 짧은 추적은 오탐·깜빡임으로 보고 버린다
SMOOTH = 9              # 발 위치 이동평균 창(프레임) — 박스 떨림을 눌러 선을 매끈하게
TRAIL = 120             # 영상 위에 남기는 최근 동선 길이(프레임)
MAX_BOX = (0.12, 0.34)  # 화면 대비 (폭, 높이) 상한 — 여러 명을 한 덩어리로 묶은 박스 제거
# 끊기: 트래커가 오래 놓쳤다가 다시 붙인 연결은 남의 동선을 이어 붙였을 위험이 크다
SPLIT_GAP = 10          # 이 프레임 수보다 길게 안 보였으면 일단 끊는다
SPLIT_JUMP = 30         # 연속 프레임에서 이만큼(px) 튀면 다른 사람으로 본다
# 잇기: 끊긴 조각을 위치·속도가 맞을 때만 같은 사람으로 다시 잇는다
STITCH_GAP = 12
STITCH_MAX_SPEED = 4.0  # 프레임당 이동 상한(px) — 속도 추정이 튀어도 이 이상은 안 믿는다
FIXTURE_DIFF = 8        # 빈 매장 배경과의 밝기 차(0~255)가 이보다 작으면 사람이 아니라 진열물
STAFF_MIN_FRACTION = 0.2  # 상의 영역에서 직원 색이 차지하는 비율이 이 이상이면 직원


def color_of(track_id):
    """ID마다 고정된, 서로 잘 구분되는 색(BGR)."""
    h = (track_id * 0.61803398875) % 1.0
    r, g, b = colorsys.hsv_to_rgb(h, 0.85, 1.0)
    return int(b * 255), int(g * 255), int(r * 255)


def foot(b):
    """발 위치 = 박스 아래 변 중앙."""
    return np.array([(b[0] + b[2]) / 2, b[3]])


def seen(b):
    """실제로 탐지된 박스인가. 잇기 단계가 못 본 구간에 채워 넣은 박스는 신뢰도 -1이다."""
    return b[4] >= 0


def smooth(points, window=SMOOTH):
    pts = np.asarray(points, dtype=np.float32)
    if len(pts) < 3:
        return pts
    k = min(window, len(pts) - (len(pts) + 1) % 2)  # 홀수 창
    pad = k // 2
    padded = np.pad(pts, ((pad, pad), (0, 0)), mode="edge")
    kernel = np.ones(k, dtype=np.float32) / k
    return np.stack([np.convolve(padded[:, i], kernel, mode="valid") for i in range(2)], axis=1)


def draw_path(img, pts, color, thickness=2, fade=False):
    pts = np.round(pts).astype(np.int32)
    n = len(pts)
    for i in range(1, n):
        c = tuple(int(v * (0.25 + 0.75 * i / n)) for v in color) if fade else color
        cv2.line(img, tuple(pts[i - 1]), tuple(pts[i]), c, thickness, cv2.LINE_AA)


def track_video(video, model_path, tracker, imgsz, conf, device):
    """1) 추적. 반환: (id -> {frame: (x1, y1, x2, y2, conf)}, 배경용 프레임 샘플, (W, H, fps, 프레임 수))"""
    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise SystemExit(f"영상을 열 수 없습니다: {video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    print(f"영상 {W}x{H} · {fps:.2f}fps · {total}프레임")
    model = YOLO(model_path)
    raw = defaultdict(dict)
    bg_samples = []
    f = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if f % 6 == 0:
            bg_samples.append(frame)
        r = model.track(frame, persist=True, classes=[0], tracker=tracker, imgsz=imgsz,
                        conf=conf, iou=0.6, device=device, verbose=False)[0]
        if r.boxes is not None and r.boxes.id is not None:
            for tid, (x1, y1, x2, y2), c in zip(r.boxes.id.int().tolist(), r.boxes.xyxy.tolist(), r.boxes.conf.tolist()):
                if (x2 - x1) > MAX_BOX[0] * W or (y2 - y1) > MAX_BOX[1] * H:
                    continue
                raw[tid][f] = (x1, y1, x2, y2, c)
        f += 1
        if f % 50 == 0:
            print(f"  추적 {f}/{total} 프레임")
    cap.release()
    return dict(raw), bg_samples, (W, H, fps, f)


def split_suspect(raw):
    """트래커 출력에서 믿기 어려운 연결을 끊어 조각으로 나눈다."""
    pieces = []
    for fr in raw.values():
        fs = sorted(fr)
        cur = {fs[0]: fr[fs[0]]}
        for a, b in zip(fs, fs[1:]):
            gap = b - a
            d = float(np.linalg.norm(foot(fr[b]) - foot(fr[a])))
            if gap > SPLIT_GAP or d > SPLIT_JUMP + STITCH_MAX_SPEED * (gap - 1):
                pieces.append(cur)
                cur = {}
            cur[b] = fr[b]
        pieces.append(cur)
    return pieces


def stitch(pieces):
    """끊긴 조각 잇기. 조각 A가 끝난 자리에서 A의 속도로 예상한 위치 가까이에
    잠시 뒤 조각 B가 시작하면 같은 사람으로 본다(가까운 쌍부터, 1:1)."""
    info = []
    for fr in pieces:
        fs = sorted(fr)
        pts = smooth([foot(fr[k]) for k in fs])
        tail = min(10, len(fs) - 1)
        v = (pts[-1] - pts[-1 - tail]) / max(1, fs[-1] - fs[-1 - tail]) if tail else np.zeros(2)
        speed = float(np.linalg.norm(v))
        if speed > STITCH_MAX_SPEED:
            v = v / speed * STITCH_MAX_SPEED
        info.append((fs[0], fs[-1], pts[0], pts[-1], v))

    cands = []
    for a, (_, ea, _, pa, va) in enumerate(info):
        for b, (sb, _, pb, _, _) in enumerate(info):
            gap = sb - ea
            if a == b or not 0 < gap <= STITCH_GAP:
                continue
            if np.linalg.norm(pb - pa) > 10 + STITCH_MAX_SPEED * gap:   # 물리적으로 못 가는 거리
                continue
            d = float(np.linalg.norm(pa + va * gap - pb))
            if d <= 8 + gap:
                cands.append((d, a, b))
    nxt, prev = {}, {}
    for _, a, b in sorted(cands):
        if a not in nxt and b not in prev:
            nxt[a], prev[b] = b, a

    merged = []
    for i, fr in enumerate(pieces):
        if i in prev:
            continue  # 다른 조각의 뒤에 붙는다
        frames, cur = dict(fr), i
        while cur in nxt:
            b = nxt[cur]
            fa, fb = max(frames), min(pieces[b])
            ba, bb = np.array(frames[fa]), np.array(pieces[b][fb])
            for f in range(fa + 1, fb):  # 못 본 구간: 선은 잇되 박스는 "본 적 없음"(-1)으로 표시
                frames[f] = (*(ba[:4] + (bb[:4] - ba[:4]) * (f - fa) / (fb - fa)), -1.0)
            frames.update(pieces[b])
            cur = b
        merged.append(frames)
    return merged, len(nxt)


def clean(raw):
    """2) 정리. 반환: (동선 목록 [{frame: box}], 통계 dict) — 진열물 제거는 look() 뒤에 한다."""
    pieces = split_suspect(raw)
    merged, links = stitch(pieces)
    tracks = sorted((fr for fr in merged if sum(seen(b) for b in fr.values()) >= MIN_TRACK_FRAMES), key=min)
    return tracks, {"raw": len(raw), "pieces": len(pieces), "links": links, "short": len(merged) - len(tracks)}


# ── 겉모습 보기: 진열물 걸러내기 + 직원 구분 ─────────────────────────────
# 진열물: 마네킹·가방 진열대도 YOLO는 사람으로 잡는다. 사람은 지나가지만 진열물은
#   늘 그 자리에 있으니, 빈 매장 배경과 똑같이 생긴 동선은 진열물이다.
#   (영상 절반 넘게 한자리에 서 있던 사람도 같이 빠진다 — 동선이 없으니 감수한다.)
# 직원: 트래커 ID는 가려질 때마다 바뀌는 임시 번호라 "직원 = 몇 번"으로 정해 둘 수
#   없다. 번호가 바뀌어도 그대로인 단서(상의 색)로 동선마다 직원 여부를 판정한다.
HUES = {"red": (170, 8), "orange": (8, 20), "yellow": (20, 33), "green": (33, 85),
        "blue": (85, 130), "purple": (130, 150), "pink": (150, 170)}   # OpenCV H(0~179) 구간
COLORS = ["black", "white", *HUES]


def color_mask(hsv, name):
    h, s, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    if name == "black":
        return v < 55
    if name == "white":
        return (s < 40) & (v > 190)
    lo, hi = HUES[name]
    in_hue = (h >= lo) & (h < hi) if lo < hi else (h >= lo) | (h < hi)
    return in_hue & (s >= 90) & (v >= 70)


def torso(frame, b):
    """박스에서 상의 부분만 — 위쪽은 머리, 아래쪽은 다리·바닥, 좌우는 배경이라 잘라낸다."""
    x1, y1, x2, y2 = b[:4]
    w, h = x2 - x1, y2 - y1
    xa, xb = int(x1 + 0.25 * w), int(x2 - 0.25 * w)
    ya, yb = int(y1 + 0.18 * h), int(y1 + 0.52 * h)
    return frame[max(0, ya):max(0, yb), max(0, xa):max(0, xb)]


def look(video, tracks, bg, frames_n):
    """동선마다 겉모습을 잰다. 반환: [{"bg_diff": 배경과의 차, "colors": {색: 상의에서 차지하는 비율}}]
    둘 다 프레임별 값의 중앙값 — 잠깐 가려지거나 남이 지나가도 흔들리지 않게."""
    by_frame = defaultdict(list)
    for i, fr in enumerate(tracks):
        for ff, b in fr.items():
            by_frame[ff].append((i, b))
    diffs, fracs = defaultdict(list), defaultdict(list)
    cap = cv2.VideoCapture(video)
    for f in range(frames_n):
        ok, frame = cap.read()
        if not ok:
            break
        for i, b in by_frame.get(f, []):
            crop = torso(frame, b) if seen(b) else np.empty(0)
            if crop.size < 3 * 12:
                continue
            diffs[i].append(float(np.abs(crop.astype(np.int16) - torso(bg, b).astype(np.int16)).mean()))
            hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
            fracs[i].append([float(color_mask(hsv, c).mean()) for c in COLORS])
    cap.release()
    out = []
    for i in range(len(tracks)):
        if not diffs[i]:
            out.append({"bg_diff": 255.0, "colors": dict.fromkeys(COLORS, 0.0)})
            continue
        out.append({"bg_diff": float(np.median(diffs[i])),
                    "colors": dict(zip(COLORS, np.median(np.array(fracs[i]), axis=0).tolist()))})
    return out


def staff_sheet(video, kept, staff, out_path):
    """직원으로 판정된 동선을 눈으로 검수하는 모음 사진 — 동선마다 앞·중간·뒤 3장."""
    want = defaultdict(list)
    for tid in staff:
        fs = sorted(f for f, b in kept[tid].items() if seen(b))
        for k in (fs[len(fs) // 5], fs[len(fs) // 2], fs[-len(fs) // 5 - 1]):
            want[k].append(tid)
    tiles = defaultdict(list)
    cap = cv2.VideoCapture(video)
    f = 0
    while want:
        ok, frame = cap.read()
        if not ok:
            break
        for tid in want.pop(f, []):
            x1, y1, x2, y2 = (int(v) for v in kept[tid][f][:4])
            crop = frame[max(0, y1 - 6):y2 + 6, max(0, x1 - 6):x2 + 6]
            crop = cv2.resize(crop, (90, 150), interpolation=cv2.INTER_LANCZOS4)
            cv2.putText(crop, f"#{tid}", (3, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(crop, f"#{tid}", (3, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
            tiles[tid].append(crop)
        f += 1
    cap.release()
    rows = [np.hstack(t) for t in tiles.values() if len(t) == 3]
    if rows:
        cv2.imwrite(str(out_path), np.hstack(rows) if len(rows) <= 4 else np.vstack(
            [np.hstack(rows[i:i + 4] + [np.zeros_like(rows[0])] * (4 - len(rows[i:i + 4]))) for i in range(0, len(rows), 4)]))


STAFF_BGR = (235, 235, 235)


def render(video, out, kept, bg, W, H, fps, frames_n, staff=frozenset(), staff_note=""):
    """3) 그리기. staff에 든 ID는 직원 — 흰 박스로만 표시하고 손님 집계·동선에서 뺀다."""
    paths = {}
    for tid, fr in kept.items():
        fs = sorted(fr)
        paths[tid] = (fs, smooth([foot(fr[k]) for k in fs]))
    by_frame = defaultdict(list)
    for tid, fr in kept.items():
        for ff, b in fr.items():
            by_frame[ff].append((tid, b))

    tmp = out / "_tracked_raw.mp4"
    writer = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"mp4v"), fps, (W, H))
    cap = cv2.VideoCapture(video)
    per_frame = []
    for f in range(frames_n):
        ok, vis = cap.read()
        if not ok:
            break
        cur = [x for x in by_frame.get(f, []) if seen(x[1])]   # 못 본 구간은 그리지도 세지도 않는다
        guests = [x for x in cur if x[0] not in staff]
        per_frame.append(len(guests))
        for tid, _ in guests:  # 동선을 먼저 깔고 그 위에 박스·ID
            fs, p = paths[tid]
            sel = [i for i, ff in enumerate(fs) if f - TRAIL < ff <= f]
            if len(sel) > 1:
                draw_path(vis, p[sel], color_of(tid), 2, fade=True)
        for tid, b in cur:
            x1, y1, x2, y2 = (int(v) for v in b[:4])
            is_staff = tid in staff
            c = STAFF_BGR if is_staff else color_of(tid)
            label = "STAFF" if is_staff else str(tid)
            cv2.rectangle(vis, (x1, y1), (x2, y2), c, 2 if is_staff else 1, cv2.LINE_AA)
            if not is_staff:
                cv2.circle(vis, ((x1 + x2) // 2, y2), 3, c, -1, cv2.LINE_AA)
            cv2.putText(vis, label, (x1, y1 - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(vis, label, (x1, y1 - 3), cv2.FONT_HERSHEY_SIMPLEX, 0.38, c, 1, cv2.LINE_AA)
        so_far = sum(1 for tid, (fs, _) in paths.items() if fs[0] <= f and tid not in staff)
        hud = f"customers {len(guests)}  |  total {so_far}  |  frame {f + 1}/{frames_n}"
        if staff:
            hud = f"customers {len(guests)}  staff {len(cur) - len(guests)}  |  total {so_far}  |  {staff_note}"
        cv2.rectangle(vis, (0, 0), (12 + int(len(hud) * 7.6), 20), (0, 0, 0), -1)
        cv2.putText(vis, hud, (6, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
        writer.write(vis)
    cap.release()
    writer.release()
    final = out / "tracked.mp4"
    try:  # 브라우저·메신저에서 바로 재생되게 H.264로
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(tmp), "-c:v", "libx264", "-pix_fmt", "yuv420p",
                        "-crf", "20", "-movflags", "+faststart", str(final)], check=True)
        tmp.unlink()
    except (OSError, subprocess.CalledProcessError):
        tmp.rename(final)

    canvas = (bg * 0.42).astype(np.uint8)
    for tid in staff:   # 직원 동선은 가는 회색으로 밑에 깔기만 한다
        draw_path(canvas, paths[tid][1], (120, 120, 120), 1)
    guest_paths = {tid: v for tid, v in paths.items() if tid not in staff}
    for tid, (fs, p) in guest_paths.items():
        draw_path(canvas, p, color_of(tid), 2)
    for tid, (fs, p) in guest_paths.items():
        cv2.circle(canvas, tuple(np.round(p[0]).astype(int)), 3, (255, 255, 255), 1, cv2.LINE_AA)   # 출발(빈 원)
        cv2.circle(canvas, tuple(np.round(p[-1]).astype(int)), 4, color_of(tid), -1, cv2.LINE_AA)   # 도착(채운 원)
    cv2.imwrite(str(out / "paths.jpg"), canvas, [cv2.IMWRITE_JPEG_QUALITY, 93])

    (out / "tracks.json").write_text(json.dumps({
        "video": Path(video).name, "width": W, "height": H, "fps": fps, "frames": frames_n,
        "staff": sorted(staff),
        "tracks": {str(tid): [[ff, round(float(x), 1), round(float(y), 1)] for ff, (x, y) in zip(fs, p)]
                   for tid, (fs, p) in paths.items()},
    }))
    return per_frame, sorted((len(fs) for fs, _ in guest_paths.values()), reverse=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--out", default="tracking_out")
    ap.add_argument("--model", default=str(HERE / "yolov8n.pt"))
    ap.add_argument("--imgsz", type=int, default=1920, help="위에서 찍은 영상은 사람이 작아서 크게 넣어야 잡힌다")
    ap.add_argument("--conf", type=float, default=0.06)
    ap.add_argument("--tracker", default=str(HERE / "bytetrack_overhead.yaml"))
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--staff-color", choices=COLORS, help="이 색 상의를 입은 사람을 직원으로 보고 손님 집계·동선에서 뺀다")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    raw, bg_samples, (W, H, fps, frames_n) = track_video(args.video, args.model, args.tracker, args.imgsz, args.conf, args.device)
    # 배경은 시간축 중앙값 — 움직이는 사람은 사라지고 매장만 남는다
    bg = np.median(np.stack(bg_samples), axis=0).astype(np.uint8)
    tracks, st = clean(raw)
    report(args.video, out, tracks, st, bg, W, H, fps, frames_n, args.staff_color)


def report(video, out, tracks, st, bg, W, H, fps, frames_n, staff_color=None):
    """겉모습으로 진열물·직원을 가른 뒤 그리고 요약을 찍는다."""
    looks = look(video, tracks, bg, frames_n)
    people = [(fr, lk) for fr, lk in zip(tracks, looks) if lk["bg_diff"] >= FIXTURE_DIFF]
    kept = {i + 1: fr for i, (fr, _) in enumerate(people)}
    staff = frozenset(i + 1 for i, (_, lk) in enumerate(people)
                      if staff_color and lk["colors"][staff_color] >= STAFF_MIN_FRACTION)
    per_frame, lens = render(video, out, kept, bg, W, H, fps, frames_n, staff,
                             f"staff = {staff_color} top (assumed)" if staff_color else "")

    print(f"\n트래커 ID {st['raw']}개 → 의심 연결을 끊어 조각 {st['pieces']}개 → {st['links']}곳 다시 이음")
    print(f"버림: {MIN_TRACK_FRAMES}프레임 미만 {st['short']}개 · 진열물 오탐 {len(tracks) - len(kept)}개 → 사람 동선 {len(kept)}개")
    if staff_color:
        print(f"직원(상의 {staff_color}, 가정): 동선 {len(staff)}개 {sorted(staff)} → 손님 동선 {len(kept) - len(staff)}개")
        staff_sheet(video, kept, staff, out / "staff.jpg")
    print(f"프레임당 손님 수: 평균 {np.mean(per_frame):.1f} · 최대 {max(per_frame)}")
    if lens:
        print(f"동선 길이(프레임): 중앙값 {int(np.median(lens))} · 최장 {lens[0]} / {frames_n}")
    print(f"저장: {out / 'tracked.mp4'}, {out / 'paths.jpg'}, {out / 'tracks.json'}" + (f", {out / 'staff.jpg'}" if staff_color else ""))


if __name__ == "__main__":
    main()
