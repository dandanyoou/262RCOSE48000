"""매장 영상 -> 사람 추적·동선.

추적 자체는 prototypes/person_tracking_demo.py가 한다(YOLO + ByteTrack). 여기서는
그 스크립트를 서브프로세스로 돌리고 진행률과 결과 요약을 받아 온다.

서브프로세스인 이유: torch/ultralytics가 메인 앱의 파이썬 환경에 못 들어간다
(prototypes/README.md). scan_reconstruct.py의 메싱과 같은 방식으로, 별도
venv(prototypes/.venv312)의 파이썬을 불러 다리를 놓는다. 그 venv가 없는
곳에서는 available()이 False고, 업로드는 "추적 환경 없음"으로 실패 처리된다.
"""

import json
import os
import re
import subprocess
from collections import deque
from pathlib import Path

HERE = Path(__file__).parent
SCRIPT = HERE / "prototypes" / "person_tracking_demo.py"
# person_tracking_demo.py의 COLORS와 같아야 한다 (--staff-color의 choices)
STAFF_COLORS = ("black", "white", "red", "orange", "yellow", "green", "blue", "purple", "pink")
# 결과 폴더에서 밖으로 내줄 수 있는 파일
FILES = ("tracked.mp4", "paths.jpg", "staff.jpg", "tracks.json", "bg.jpg")
TARGET_FPS = 10      # 초당 10장이면 걷는 사람을 따라가기에 충분하고, 30장 다 볼 때보다 3배 빠르다
MAX_SECONDS = 120    # CPU로 돌리므로 앞 2분만 본다 (2분에 몇 분씩 걸린다)


def python_path():
    """추적용 파이썬. 다른 곳에 만든 venv를 쓰려면 RODO_TRACK_PYTHON으로 지정한다."""
    return Path(os.environ.get("RODO_TRACK_PYTHON") or HERE / "prototypes" / ".venv312" / "bin" / "python3")


def available():
    return python_path().exists() and SCRIPT.exists()


_ABS_PATH = re.compile(r"(?<![\w.])(?:[A-Za-z]:)?(?:[/\\][^\s/\\:'\"]+){2,}")


def _public(line, video_path):
    """실패 메시지는 사용자 화면에 그대로 나간다 — 서버 폴더 경로는 지우고 파일 이름만 남긴다."""
    line = line.replace(str(video_path), "").rstrip(": ").strip()
    line = _ABS_PATH.sub(lambda m: Path(m.group()).name, line)
    if "영상을 열 수 없" in line:
        line += " — 파일이 손상됐거나 지원하지 않는 형식(코덱)으로 저장된 영상일 수 있어요."
    return line


def run_tracking(video_path, out_dir, staff_color=None, on_progress=None):
    """영상 하나를 추적해 out_dir에 결과를 쓰고 요약(dict)을 돌려준다. 실패하면 RuntimeError.
    on_progress(stage, fraction)는 스크립트가 "##progress" 줄을 찍을 때마다 불린다."""
    if not available():
        raise RuntimeError("추적 환경이 설치되어 있지 않습니다. prototypes/README.md의 실행 방법대로 "
                           "prototypes/.venv312를 만들거나 RODO_TRACK_PYTHON을 지정해 주세요.")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    cmd = [str(python_path()), str(SCRIPT), str(video_path), "--out", str(out_dir),
           "--fps", str(TARGET_FPS), "--max-seconds", str(MAX_SECONDS), "--progress"]
    if os.environ.get("RODO_YOLO_MODEL"):
        cmd += ["--model", os.environ["RODO_YOLO_MODEL"]]
    if staff_color in STAFF_COLORS:
        cmd += ["--staff-color", staff_color]

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    tail = deque(maxlen=12)   # 실패했을 때 보여줄 마지막 출력
    for line in proc.stdout:
        line = line.strip()
        if line.startswith("##progress"):
            _, stage, frac = line.split()
            if on_progress:
                on_progress(stage, float(frac))
        elif line:
            tail.append(line)
    if proc.wait() != 0:
        raise RuntimeError("추적 실패: " + (_public(tail[-1], video_path) if tail else f"종료 코드 {proc.returncode}"))
    return json.loads((out_dir / "summary.json").read_text())
