"""사람 추적(CCTV 영상 → 사람별 동선) 기술 검증용 독립 프로토타입.

person_detection_demo.py(한 장에서 사람 수 세기)의 다음 단계다. 영상의 매
프레임에서 YOLO로 사람을 찾고, ByteTrack으로 같은 사람에게 같은 ID를 유지해
발 위치를 이어 붙이면 "누가 어디서 어디로 걸었나"가 선으로 남는다 —
시뮬레이터(행동 분석의 동선 레이어)가 가상으로 그리던 것을 실제 영상에서
뽑는 셈이다.

실행:
  cd prototypes && . .venv312/bin/activate
  python3 person_tracking_demo.py <영상 경로> [--out tracking_out] [--staff-color blue]
  (서버는 --fps 10 --max-seconds 120 --progress 를 붙여 부른다 — app.py의 _execute_track)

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
  summary.json    인원·동선 수, 카메라 고정 여부 등 화면에 보여줄 요약
  bg.jpg          사람을 지운 빈 매장 배경 — 도면과 맞출 지점을 찍는 데 쓴다

전제: 카메라가 고정돼 있어야 한다. 들고 걸으며 찍은 영상은 화면 좌표가 곧 바닥
위치가 아니어서 동선이 의미가 없다 — summary.json의 camera_moved로 알린다.

주의: 좌표는 아직 이미지 픽셀이다. 매장 평면 좌표로 쓰려면 카메라별
캘리브레이션(호모그래피)이 한 번 필요하다 — person_detection_demo.py와 같다.
또 이 스크립트는 검수용으로 영상을 저장한다. NFR-20("영상 비저장")을 지키려면
현장에서는 tracks.json(좌표)만 남기고 영상 출력은 꺼야 한다.
"""

import argparse
import colorsys
import json
import math
import subprocess
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).parent
MAX_SIDE = 1280         # 긴 변이 이보다 크면 줄여서 처리한다 (4K 폰 영상 대비)
# 프레임 수 기준 — 처리 프레임(초당 --fps장) 단위
MIN_TRACK_FRAMES = 15   # 이보다 짧은 추적은 오탐·깜빡임으로 보고 버린다
SMOOTH = 9              # 발 위치 이동평균 창 — 박스 떨림을 눌러 선을 매끈하게
TRAIL = 120             # 영상 위에 남기는 최근 동선 길이
SPLIT_GAP = 10          # 끊기: 이보다 길게 안 보였다가 트래커가 다시 붙인 연결은 남의 동선일 위험이 크다
STITCH_GAP = 12         # 잇기: 이 안에 다시 나타난 조각만 같은 사람 후보
# 거리 기준 — 영상마다 해상도·거리가 달라서 픽셀이 아니라 "사람 키(U)"의 배수로 둔다.
# U = 그 영상에서 탐지된 사람 박스 높이의 중앙값. (쇼핑몰 타임랩스에서 U=52.5px로 맞춘 값)
MAX_BOX_U = (4.0, 3.0)  # (폭 중앙값, U) 대비 상한 — 여러 명을 한 덩어리로 묶은 박스 제거
SPLIT_JUMP_U = 0.6      # 연속 프레임에서 이만큼 튀면 다른 사람으로 본다
MAX_SPEED_U = 0.08      # 프레임당 이동 상한 — 속도 추정이 튀어도 이 이상은 안 믿는다
STITCH_REACH_U = 0.2    # 잇기: 물리적으로 갈 수 있는 거리의 여유분
STITCH_NEAR_U = (0.15, 0.02)  # 잇기: 예상 위치와의 허용 오차 = 0.15U + 0.02U × 끊긴 프레임 수
STATIC_MIN = 0.6        # 프레임의 이 비율 이상이 빈 배경과 같아야 "카메라 고정"으로 본다
FIXTURE_DIFF = 8        # 빈 매장 배경과의 밝기 차(0~255)가 이보다 작으면 사람이 아니라 진열물
STAFF_MIN_FRACTION = 0.2  # 상의 영역에서 직원 색이 차지하는 비율이 이 이상이면 직원
STAFF_GAP = 3            # 직원 색 구간 안에서 이만큼(처리 프레임)까지는 색이 안 잡혀도 이어진 것으로 본다 (잠깐 가려짐)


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


class Clip:
    """영상을 "처리할 프레임"의 나열로 본다 — 초당 target_fps장만 골라, 긴 변 MAX_SIDE 이하로 줄여서.
    추적·겉모습·그리기 단계가 모두 이걸 돌아서 프레임 번호가 서로 어긋나지 않는다."""

    def __init__(self, path, target_fps=None, max_seconds=None):
        self.path = str(path)
        cap = cv2.VideoCapture(self.path)
        ok, first = cap.read() if cap.isOpened() else (False, None)
        if not ok:
            raise SystemExit(f"영상을 열 수 없습니다: {path}")
        src_fps = cap.get(cv2.CAP_PROP_FPS)
        src_fps = src_fps if 1 <= src_fps <= 240 else 30.0
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        cap.release()
        h, w = first.shape[:2]   # 회전 정보가 반영된 실제 프레임 크기
        scale = min(1.0, MAX_SIDE / max(w, h))
        self.W, self.H = int(w * scale) // 2 * 2, int(h * scale) // 2 * 2   # 짝수 — H.264 인코더 요구
        self.stride = max(1, round(src_fps / target_fps)) if target_fps else 1
        self.fps = src_fps / self.stride
        self.src_limit = int(max_seconds * src_fps) if max_seconds else None
        self.truncated = bool(self.src_limit and total > self.src_limit)
        src_n = min(total, self.src_limit) if self.src_limit else total
        self.n = max(1, math.ceil(src_n / self.stride))   # 어림값(진행률용) — 한 번 끝까지 돌면 실제 값으로 바뀐다

    def __iter__(self):
        cap = cv2.VideoCapture(self.path)
        i = src = 0
        while not (self.src_limit and src >= self.src_limit):
            if src % self.stride:
                if not cap.grab():
                    break
            else:
                ok, frame = cap.read()
                if not ok:
                    break
                if frame.shape[1] != self.W or frame.shape[0] != self.H:
                    frame = cv2.resize(frame, (self.W, self.H), interpolation=cv2.INTER_AREA)
                yield i, frame
                i += 1
            src += 1
        cap.release()
        self.n = i


def say(progress, stage, frac):
    """서버가 읽는 진행률 줄. 사람이 직접 돌릴 때는 꺼 둔다."""
    if progress:
        print(f"##progress {stage} {frac:.3f}", flush=True)


def pick_imgsz(clip, model, conf, device):
    """탐지 입력 크기 고르기. 사람이 작게 찍힌 영상(천장 카메라)은 크게 넣어야 잡히고,
    크게 찍힌 영상(눈높이 폰)은 1280이면 충분하다 — 몇 장 찍어 보고 정한다."""
    want = set(np.linspace(0, clip.n - 1, 8).astype(int).tolist())
    heights = []
    for i, frame in clip:
        if i in want:
            r = model.predict(frame, classes=[0], imgsz=1280, conf=max(conf, 0.25), device=device, verbose=False)[0]
            heights += (r.boxes.xyxy[:, 3] - r.boxes.xyxy[:, 1]).tolist()
        if i >= max(want):
            break
    if not heights:
        return 1920
    in_net = float(np.median(heights)) * 1280 / max(clip.W, clip.H)   # 1280 입력에서 사람 키(px)
    return 1920 if in_net < 140 else 1280


def track_video(clip, model, tracker, imgsz, conf, device, progress=False):
    """1) 추적. 반환: (id -> {frame: (x1, y1, x2, y2, conf)}, 배경용 프레임 샘플)"""
    raw = defaultdict(dict)
    bg_samples = []
    bg_step = max(6, math.ceil(clip.n / 40))   # 배경 중앙값용 — 길어도 40장 안팎만 들고 있는다
    tick = max(1, clip.n // 100)
    for f, frame in clip:
        if f % bg_step == 0:
            bg_samples.append(frame)
        r = model.track(frame, persist=True, classes=[0], tracker=tracker, imgsz=imgsz,
                        conf=conf, iou=0.6, device=device, verbose=False)[0]
        if r.boxes is not None and r.boxes.id is not None:
            for tid, box, c in zip(r.boxes.id.int().tolist(), r.boxes.xyxy.tolist(), r.boxes.conf.tolist()):
                raw[tid][f] = (*box, c)
        if f % tick == 0:
            say(progress, "detect", f / clip.n)
        if not progress and (f + 1) % 50 == 0:
            print(f"  추적 {f + 1}/{clip.n} 프레임")
    return dict(raw), bg_samples


def person_size(raw):
    """U(사람 키)와 폭의 중앙값(px). 거리 기준값들의 단위."""
    boxes = np.array([b[:4] for fr in raw.values() for b in fr.values()])
    if not len(boxes):
        return 1.0, 1.0
    return float(np.median(boxes[:, 3] - boxes[:, 1])), float(np.median(boxes[:, 2] - boxes[:, 0]))


def split_suspect(raw, U):
    """트래커 출력에서 믿기 어려운 연결을 끊어 조각으로 나눈다."""
    pieces = []
    for fr in raw.values():
        fs = sorted(fr)
        cur = {fs[0]: fr[fs[0]]}
        for a, b in zip(fs, fs[1:]):
            gap = b - a
            d = float(np.linalg.norm(foot(fr[b]) - foot(fr[a])))
            if gap > SPLIT_GAP or d > (SPLIT_JUMP_U + MAX_SPEED_U * (gap - 1)) * U:
                pieces.append(cur)
                cur = {}
            cur[b] = fr[b]
        pieces.append(cur)
    return pieces


def stitch(pieces, U):
    """끊긴 조각 잇기. 조각 A가 끝난 자리에서 A의 속도로 예상한 위치 가까이에
    잠시 뒤 조각 B가 시작하면 같은 사람으로 본다(가까운 쌍부터, 1:1)."""
    info = []
    for fr in pieces:
        fs = sorted(fr)
        pts = smooth([foot(fr[k]) for k in fs])
        tail = min(10, len(fs) - 1)
        v = (pts[-1] - pts[-1 - tail]) / max(1, fs[-1] - fs[-1 - tail]) if tail else np.zeros(2)
        speed = float(np.linalg.norm(v))
        if speed > MAX_SPEED_U * U:
            v = v / speed * MAX_SPEED_U * U
        info.append((fs[0], fs[-1], pts[0], pts[-1], v))

    cands = []
    for a, (_, ea, _, pa, va) in enumerate(info):
        for b, (sb, _, pb, _, _) in enumerate(info):
            gap = sb - ea
            if a == b or not 0 < gap <= STITCH_GAP:
                continue
            if np.linalg.norm(pb - pa) > (STITCH_REACH_U + MAX_SPEED_U * gap) * U:   # 물리적으로 못 가는 거리
                continue
            d = float(np.linalg.norm(pa + va * gap - pb))
            if d <= (STITCH_NEAR_U[0] + STITCH_NEAR_U[1] * gap) * U:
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
    U, wmed = person_size(raw)
    sized = {}
    for tid, fr in raw.items():   # 여러 명을 한 덩어리로 묶은 큰 박스는 버린다
        ok = {f: b for f, b in fr.items() if (b[2] - b[0]) <= MAX_BOX_U[0] * wmed and (b[3] - b[1]) <= MAX_BOX_U[1] * U}
        if ok:
            sized[tid] = ok
    pieces = split_suspect(sized, U)
    merged, links = stitch(pieces, U)
    tracks = sorted((fr for fr in merged if sum(seen(b) for b in fr.values()) >= MIN_TRACK_FRAMES), key=min)
    return tracks, {"raw": len(raw), "pieces": len(pieces), "links": links, "short": len(merged) - len(tracks), "person_px": round(U, 1)}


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


def look(clip, tracks, bg):
    """동선마다 겉모습을 잰다. 반환: [{"bg_diff": 배경과의 차, "colors": {색: 상의에서 차지하는 비율},
    "by_frame": {프레임: {색: 비율}}}] — 앞의 둘은 프레임별 값의 중앙값(잠깐 가려지거나 남이 지나가도
    흔들리지 않게), by_frame은 동선 안에서 사람이 바뀐 곳을 찾는 데 쓴다."""
    by_frame = defaultdict(list)
    for i, fr in enumerate(tracks):
        for ff, b in fr.items():
            by_frame[ff].append((i, b))
    diffs, fracs, frames = defaultdict(list), defaultdict(list), defaultdict(list)
    for f, frame in clip:
        for i, b in by_frame.get(f, []):
            crop = torso(frame, b) if seen(b) else np.empty(0)
            if crop.size < 3 * 12:
                continue
            diffs[i].append(float(np.abs(crop.astype(np.int16) - torso(bg, b).astype(np.int16)).mean()))
            hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
            fracs[i].append([float(color_mask(hsv, c).mean()) for c in COLORS])
            frames[i].append(f)
    out = []
    for i in range(len(tracks)):
        if not diffs[i]:
            out.append({"bg_diff": 255.0, "colors": dict.fromkeys(COLORS, 0.0), "by_frame": {}})
            continue
        out.append({"bg_diff": float(np.median(diffs[i])),
                    "colors": dict(zip(COLORS, np.median(np.array(fracs[i]), axis=0).tolist())),
                    "by_frame": {f: dict(zip(COLORS, v)) for f, v in zip(frames[i], fracs[i])}})
    return out


def staff_sheet(clip, kept, staff, out_path):
    """직원으로 판정된 동선을 눈으로 검수하는 모음 사진 — 동선마다 앞·중간·뒤 3장."""
    want = defaultdict(list)
    for tid in staff:
        fs = sorted(f for f, b in kept[tid].items() if seen(b))
        for k in (fs[len(fs) // 5], fs[len(fs) // 2], fs[-len(fs) // 5 - 1]):
            want[k].append(tid)
    tiles = defaultdict(list)
    for f, frame in clip:
        if not want:
            break
        for tid in want.pop(f, []):
            x1, y1, x2, y2 = (int(v) for v in kept[tid][f][:4])
            crop = frame[max(0, y1 - 6):y2 + 6, max(0, x1 - 6):x2 + 6]
            crop = cv2.resize(crop, (90, 150), interpolation=cv2.INTER_LANCZOS4)
            cv2.putText(crop, f"#{tid}", (3, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(crop, f"#{tid}", (3, 13), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
            tiles[tid].append(crop)
    rows = [np.hstack(t) for t in tiles.values() if len(t) == 3]
    if rows:
        cv2.imwrite(str(out_path), np.hstack(rows) if len(rows) <= 4 else np.vstack(
            [np.hstack(rows[i:i + 4] + [np.zeros_like(rows[0])] * (4 - len(rows[i:i + 4]))) for i in range(0, len(rows), 4)]))


STAFF_BGR = (235, 235, 235)


def render(clip, out, kept, bg, staff=frozenset(), staff_note="", progress=False):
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
    writer = cv2.VideoWriter(str(tmp), cv2.VideoWriter_fourcc(*"mp4v"), clip.fps, (clip.W, clip.H))
    per_frame = []
    tick = max(1, clip.n // 50)
    for f, vis in clip:
        if f % tick == 0:
            say(progress, "render", f / clip.n)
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
        hud = f"customers {len(guests)}  |  total {so_far}  |  frame {f + 1}/{clip.n}"
        if staff:
            hud = f"customers {len(guests)}  staff {len(cur) - len(guests)}  |  total {so_far}  |  {staff_note}"
        cv2.rectangle(vis, (0, 0), (12 + int(len(hud) * 7.6), 20), (0, 0, 0), -1)
        cv2.putText(vis, hud, (6, 14), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)
        writer.write(vis)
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
        "video": Path(clip.path).name, "width": clip.W, "height": clip.H, "fps": clip.fps, "frames": clip.n,
        "staff": sorted(staff),
        "tracks": {str(tid): [[ff, round(float(x), 1), round(float(y), 1)] for ff, (x, y) in zip(fs, p)]
                   for tid, (fs, p) in paths.items()},
    }))
    return per_frame, sorted((len(fs) for fs, _ in guest_paths.values()), reverse=True)


def static_ratio(bg, samples):
    """카메라가 고정이었나. 고정이면 사람이 지나가는 곳만 빼고 프레임 대부분이 빈 배경과 같다.
    들고 걸으며 찍었으면 배경 자체가 뭉개져서 어느 프레임과도 안 맞는다."""
    g = cv2.cvtColor(bg, cv2.COLOR_BGR2GRAY).astype(np.int16)
    same = [float((np.abs(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.int16) - g) < 25).mean()) for f in samples]
    return float(np.median(same))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("video")
    ap.add_argument("--out", default="tracking_out")
    ap.add_argument("--model", default=str(HERE / "yolov8n.pt"))
    ap.add_argument("--imgsz", default="auto", help="탐지 입력 크기. auto면 사람이 찍힌 크기를 보고 1280/1920 중 고른다")
    ap.add_argument("--conf", type=float, default=0.06)
    ap.add_argument("--tracker", default=str(HERE / "bytetrack_overhead.yaml"))
    ap.add_argument("--device", default="cpu")
    ap.add_argument("--staff-color", choices=COLORS, help="이 색 상의를 입은 사람을 직원으로 보고 손님 집계·동선에서 뺀다")
    ap.add_argument("--fps", type=float, help="초당 이만큼만 처리 (생략하면 모든 프레임)")
    ap.add_argument("--max-seconds", type=float, help="앞에서부터 이 길이까지만 처리")
    ap.add_argument("--progress", action="store_true", help="서버용 진행률 줄(##progress)을 찍는다")
    args = ap.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    clip = Clip(args.video, args.fps, args.max_seconds)
    print(f"영상 {clip.W}x{clip.H} · 초당 {clip.fps:.1f}장 처리 · 약 {clip.n}프레임" + (" (앞부분만)" if clip.truncated else ""))
    from ultralytics import YOLO   # 무거워서 실제로 돌릴 때만 — 판정 함수만 쓰는 테스트는 없어도 된다
    model = YOLO(args.model)
    imgsz = pick_imgsz(clip, model, args.conf, args.device) if args.imgsz == "auto" else int(args.imgsz)
    raw, bg_samples = track_video(clip, model, args.tracker, imgsz, args.conf, args.device, args.progress)
    # 배경은 시간축 중앙값 — 움직이는 사람은 사라지고 매장만 남는다
    bg = np.median(np.stack(bg_samples), axis=0).astype(np.uint8)
    say(args.progress, "clean", 0)
    tracks, st = clean(raw)
    st.update(imgsz=imgsz, static=static_ratio(bg, bg_samples))
    report(clip, out, tracks, st, bg, args.staff_color, args.progress)


def split_by_color(track, color, min_len, threshold=STAFF_MIN_FRACTION, gap=STAFF_GAP):
    """한 동선에서 직원 색 상의가 이어서 보인 구간을 떼어 낸다. 반환: (직원 조각들, 나머지 조각들)

    붐비는 매장에서는 트래커가 옆 사람에게 같은 ID를 넘겨, 동선 하나에 여러 사람이 이어
    붙는다(처리 프레임이 성길수록 잦다). 동선 전체의 중앙값으로만 보면 그 안에 또렷이 보인
    직원이 묻힌다. 그래서 직원 색이 min_len장 넘게(중간에 gap장까지 빠져도) 이어진 구간은
    직원 조각으로, 그 앞뒤는 다른 사람의 조각으로 본다. 나머지 조각도 min_len장 미만이면 버린다.
    color: {프레임: 그 프레임 상의에서 직원 색 비율} — 실제로 잰 프레임만 들어 있다."""
    runs, start, last, hits, miss = [], None, None, 0, 0
    for f in sorted(color):
        if color[f] >= threshold:
            if start is None:
                start, hits = f, 0
            last, hits, miss = f, hits + 1, 0
        elif start is not None:
            miss += 1
            if miss > gap:
                if hits >= min_len:
                    runs.append((start, last))
                start, miss = None, 0
    if start is not None and hits >= min_len:
        runs.append((start, last))

    staff = [{f: b for f, b in track.items() if s <= f <= e} for s, e in runs]
    rest, cur = [], {}
    for f in sorted(track):
        if any(s <= f <= e for s, e in runs):
            if cur:
                rest.append(cur)
            cur = {}
        else:
            cur[f] = track[f]
    if cur:
        rest.append(cur)
    rest = [p for p in rest if sum(seen(b) for b in p.values()) >= min_len]
    return staff, rest


def report(clip, out, tracks, st, bg, staff_color=None, progress=False):
    """겉모습으로 진열물·직원을 가른 뒤 그리고 요약을 남긴다."""
    say(progress, "look", 0)
    cv2.imwrite(str(out / "bg.jpg"), bg, [cv2.IMWRITE_JPEG_QUALITY, 90])
    looks = look(clip, tracks, bg)
    people = [(fr, lk) for fr, lk in zip(tracks, looks) if lk["bg_diff"] >= FIXTURE_DIFF]
    paths = []   # (동선, 직원인가)
    for fr, lk in people:
        if not staff_color:
            paths.append((fr, False))
        elif lk["colors"][staff_color] >= STAFF_MIN_FRACTION:   # 동선 내내 직원 색 — 통째로 직원
            paths.append((fr, True))
        else:   # 다른 사람과 이어 붙은 동선 안에 직원이 섞였으면 그 구간만 떼어 낸다
            pieces, rest = split_by_color(fr, {f: c[staff_color] for f, c in lk["by_frame"].items()}, MIN_TRACK_FRAMES)
            paths += [(p, True) for p in pieces] + ([(p, False) for p in rest] if pieces else [(fr, False)])
    paths.sort(key=lambda x: min(x[0]))
    kept = {i + 1: fr for i, (fr, _) in enumerate(paths)}
    staff = frozenset(i + 1 for i, (_, is_staff) in enumerate(paths) if is_staff)
    per_frame, lens = render(clip, out, kept, bg, staff,
                             f"staff = {staff_color} top (assumed)" if staff_color else "", progress)
    if staff:
        staff_sheet(clip, kept, staff, out / "staff.jpg")

    summary = {
        "width": clip.W, "height": clip.H, "fps": round(clip.fps, 2), "frames": clip.n,
        "seconds": round(clip.n / clip.fps, 1), "truncated": clip.truncated, "imgsz": st["imgsz"],
        "person_px": st["person_px"],
        "paths": len(kept) - len(staff), "staff_paths": len(staff), "staff_color": staff_color,
        "fixtures_dropped": len(tracks) - len(people),
        "avg_people": round(float(np.mean(per_frame)), 1) if per_frame else 0.0,
        "peak_people": int(max(per_frame, default=0)),
        "median_path_seconds": round(float(np.median(lens)) / clip.fps, 1) if lens else 0.0,
        "longest_path_seconds": round(lens[0] / clip.fps, 1) if lens else 0.0,
        "static_ratio": round(st["static"], 2), "camera_moved": st["static"] < STATIC_MIN,
        "has_staff_sheet": (out / "staff.jpg").exists(),
    }
    (out / "summary.json").write_text(json.dumps(summary, ensure_ascii=False))
    say(progress, "done", 1)

    print(f"\n트래커 ID {st['raw']}개 → 의심 연결을 끊어 조각 {st['pieces']}개 → {st['links']}곳 다시 이음")
    print(f"버림: {MIN_TRACK_FRAMES}프레임 미만 {st['short']}개 · 진열물 오탐 {summary['fixtures_dropped']}개 → 사람 동선 {len(kept)}개")
    if staff_color:
        print(f"직원(상의 {staff_color}, 가정): 동선 {len(staff)}개 {sorted(staff)} → 손님 동선 {summary['paths']}개")
    print(f"프레임당 손님 수: 평균 {summary['avg_people']} · 최대 {summary['peak_people']}")
    print(f"동선 길이: 중앙값 {summary['median_path_seconds']}초 · 최장 {summary['longest_path_seconds']}초 / {summary['seconds']}초")
    print(f"사람 키 {st['person_px']}px · 탐지 입력 {st['imgsz']} · 배경 일치율 {summary['static_ratio']}" + (" — 카메라가 움직인 것으로 보임, 동선을 믿기 어렵다" if summary["camera_moved"] else ""))
    print(f"저장: {out}/ (tracked.mp4, paths.jpg, tracks.json, summary.json" + (", staff.jpg)" if staff else ")"))


if __name__ == "__main__":
    main()
