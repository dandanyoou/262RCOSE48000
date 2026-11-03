"""휴대폰 영상 -> 3D 점군 재구성 (COLMAP 기반).

[2026-11-02] 이전 버전은 ORB 특징점 + 프레임간 삼각측량을 직접 구현한
것이었다 — 번들 조정도 카메라 보정도 없어서 포즈가 프레임을 거치며
누적 표류하고, 결과가 "방"이 아니라 흩어진 조각들로 재구성됐다(실제 테스트
영상으로 확인). COLMAP(Structure-from-Motion, 전체 프레임을 한번에 전역
최적화하는 번들 조정 포함)으로 교체해서 이 문제를 구조적으로 없앴다.

단, 이 환경(Apple Silicon, CUDA 없음)에서는 COLMAP의 Dense(MVS, 조밀한
점군) 단계가 아예 안 돈다 — `colmap patch_match_stereo`가 실행 즉시
"Dense stereo reconstruction requires CUDA" 에러를 낸다(직접 확인함).
그래서 Sparse 재구성(특징점 기반이라 질감 있는 구석에만 점이 듬성듬성
찍힘)까지만 하고, 그 점들을 면으로 잇지 않고 점군 그대로 보여준다 —
성긴 점을 Ball Pivoting 등으로 억지로 메싱하면 다시 조각난 모양이
나오기 때문이다(이것도 실제로 테스트해서 확인함). 호출하는 쪽(app.py)은
이 함수의 결과를 메시로 바꾸려 하지 말고 점군으로 표시해야 한다.

COLMAP 바이너리는 서브프로세스로 직접 호출하고, 중간 산출물은
`model_converter --output_type TXT`로 평문 텍스트로 꺼내서 순수 파이썬으로
파싱한다 — 별도 Python 바인딩(pycolmap)이나 전용 venv가 전혀 필요 없다
(mesh_from_cloud.py/load_mesh_file.py와 달리 numpy 버전 충돌 문제 자체가
없음).
"""

import json
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

# 메싱(점 -> 면) 단계는 open3d가 필요한데, open3d(numpy>=2 요구)와
# 메인 서비스 환경의 다른 의존성이 같은 Python 환경에 못 들어갈 수 있어서
# 별도 venv의 파이썬을 서브프로세스로 불러서 다리를 놓는다. 이 venv가 없는
# 곳(예: 실제 배포 서버)에서는 load_mesh_file이 에러를 낸다.
_MESH_VENV_PYTHON = Path(__file__).parent / "prototypes" / ".venv312" / "bin" / "python3"
_LOAD_FILE_SCRIPT = Path(__file__).parent / "prototypes" / "load_mesh_file.py"

_COLMAP_BINARY = shutil.which("colmap") or "/opt/homebrew/bin/colmap"
MAX_COLMAP_FRAMES = 100
COLMAP_REPROJ_ERROR_MAX = 2.0
COLMAP_MIN_TRACK_LEN = 3


class ReconstructionError(ValueError):
    pass


def _extract_video_frames(video_path: Path, out_dir: Path, name_prefix: str, fps: float = 2.0):
    """영상 하나에서 프레임을 뽑는다 — 상한(max_frames)은 여기서 안 둔다.
    여러 소스를 합칠 때는 전체를 다 모은 "후" 합계 기준으로 한 번만 줄여야
    소스 하나가 상한을 혼자 다 써버리는 걸 막을 수 있다(_cap_pool 참고)."""
    out_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-i", str(video_path),
            "-vf", f"fps={fps},scale=960:-1",
            str(out_dir / f"{name_prefix}_%04d.png"),
            "-y",
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return sorted(out_dir.glob(f"{name_prefix}_*.png"))


def _normalize_photo(photo_path: Path, out_dir: Path, name_prefix: str):
    """사진을 영상 프레임과 같은 폭(960px)·포맷(PNG)으로 맞춘다 — 소스마다
    해상도가 다르면 단일 카메라 가정(single_camera)이 깨지고, 매칭 비용도
    쓸데없이 커진다."""
    out_dir.mkdir(parents=True, exist_ok=True)
    dest = out_dir / f"{name_prefix}.png"
    subprocess.run(
        ["ffmpeg", "-i", str(photo_path), "-vf", "scale=960:-1", str(dest), "-y"],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return dest


def _cap_pool(frames, max_frames: int = MAX_COLMAP_FRAMES):
    """exhaustive_matcher 비용은 O(프레임수^2) — 합쳐진 전체 풀이 상한을
    넘으면 균등 샘플링으로 줄인다. 특정 소스 하나가 비중을 과하게 먹지
    않도록, 상한 적용은 모든 소스를 다 모은 뒤 한 번만 한다."""
    if len(frames) <= max_frames:
        return frames
    step = len(frames) / max_frames
    keep_idx = {int(i * step) for i in range(max_frames)}
    kept = []
    for i, f in enumerate(frames):
        if i in keep_idx:
            kept.append(f)
        else:
            f.unlink()
    return kept


def _pool_sources(sources, pool_dir: Path, fps: float = 2.0, max_frames: int = MAX_COLMAP_FRAMES):
    """sources: [{"kind": "video"|"photo", "path": Path}, ...] — 관리자가
    한 공간을 여러 각도에서 찍은 영상/사진 여러 개를 한 프레임 풀로 합친다."""
    pool_dir.mkdir(parents=True, exist_ok=True)
    pooled = []
    for i, src in enumerate(sources):
        prefix = f"src{i}"
        if src["kind"] == "video":
            pooled.extend(_extract_video_frames(src["path"], pool_dir, prefix, fps=fps))
        else:
            pooled.append(_normalize_photo(src["path"], pool_dir, prefix))
    return _cap_pool(sorted(pooled), max_frames=max_frames)


def _run_colmap(args, timeout=280):
    try:
        result = subprocess.run(
            [_COLMAP_BINARY, *args], capture_output=True, text=True, timeout=timeout,
        )
    except FileNotFoundError:
        raise ReconstructionError("COLMAP이 이 서버에 설치되어 있지 않습니다.")
    except subprocess.TimeoutExpired:
        raise ReconstructionError("COLMAP 처리 시간이 너무 오래 걸려 중단했습니다 — 영상이 너무 길 수 있습니다.")
    if result.returncode != 0:
        raise ReconstructionError(f"COLMAP 실행 실패: {result.stderr[-400:] or '알 수 없는 오류'}")
    return result


def _best_reconstruction(sparse_dir: Path):
    """초기 이미지 쌍이 나쁘면 COLMAP이 작은 파편 모델을 버리고 재시도하면서
    0/, 1/, ... 여러 하위 모델이 남을 수 있다 — 정합된 이미지가 가장 많은
    걸 고른다."""
    best_dir, best_count = None, -1
    for model_dir in sorted(p for p in sparse_dir.iterdir() if p.is_dir()):
        result = _run_colmap(["model_analyzer", "--path", str(model_dir)], timeout=30)
        count = 0
        for line in result.stderr.splitlines():
            if "Registered images:" in line:
                count = int(line.strip().split(":")[-1])
        if count > best_count:
            best_dir, best_count = model_dir, count
    return best_dir, best_count


def _parse_points3d_txt(path: Path):
    points, errors, track_lens = [], [], []
    with open(path) as f:
        for line in f:
            if line.startswith("#") or not line.strip():
                continue
            parts = line.split()
            points.append([float(parts[1]), float(parts[2]), float(parts[3])])
            errors.append(float(parts[7]))
            track_lens.append((len(parts) - 8) // 2)
    return points, errors, track_lens


def reconstruct_colmap(video_path: Path, fps: float = 2.0):
    """단일 영상 버전 — reconstruct_colmap_multi의 얇은 래퍼."""
    return reconstruct_colmap_multi([{"kind": "video", "path": video_path}], fps=fps)


def reconstruct_colmap_multi(sources, fps: float = 2.0):
    """관리자가 같은 공간을 여러 각도에서 찍은 영상/사진 여러 개를 한 번에
    재구성한다. sources: [{"kind": "video"|"photo", "path": Path}, ...].
    반환: (points: list[[x,y,z]], camera_count: int). 메시는 만들지 않는다
    — 위 모듈 docstring 참고."""
    if shutil.which("colmap") is None and not Path(_COLMAP_BINARY).exists():
        raise ReconstructionError("COLMAP이 이 서버에 설치되어 있지 않습니다.")
    if not sources:
        raise ReconstructionError("업로드된 영상/사진이 없습니다.")

    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        frame_dir = tmp / "frames"
        frames = _pool_sources(sources, frame_dir, fps=fps)
        if len(frames) < 5:
            raise ReconstructionError("사진·프레임을 합쳐 5장 미만입니다 — 영상이 너무 짧거나 사진이 너무 적습니다.")

        db_path = tmp / "db.db"
        sparse_dir = tmp / "sparse"
        sparse_dir.mkdir()

        _run_colmap([
            "feature_extractor",
            "--database_path", str(db_path),
            "--image_path", str(frame_dir),
            "--ImageReader.single_camera", "1",
        ])
        _run_colmap(["exhaustive_matcher", "--database_path", str(db_path)])
        _run_colmap([
            "mapper",
            "--database_path", str(db_path),
            "--image_path", str(frame_dir),
            "--output_path", str(sparse_dir),
        ])

        if not any(sparse_dir.iterdir()):
            raise ReconstructionError(
                "어떤 프레임 조합에서도 일관된 3D 구조를 재구성하지 못했습니다 — "
                "영상이 너무 흔들리거나 겹치는 구간이 부족할 수 있습니다."
            )

        best_dir, best_count = _best_reconstruction(sparse_dir)
        if best_dir is None or best_count < 3:
            raise ReconstructionError("충분히 많은 프레임이 정합되지 않았습니다 — 겹치는 구간이 부족하거나 너무 흔들렸을 수 있습니다.")

        txt_dir = tmp / "sparse_txt"
        txt_dir.mkdir()
        _run_colmap([
            "model_converter",
            "--input_path", str(best_dir),
            "--output_path", str(txt_dir),
            "--output_type", "TXT",
        ])

        points, errors, track_lens = _parse_points3d_txt(txt_dir / "points3D.txt")
        filtered = [
            p for p, e, t in zip(points, errors, track_lens)
            if e < COLMAP_REPROJ_ERROR_MAX and t >= COLMAP_MIN_TRACK_LEN
        ]
        if not filtered:
            raise ReconstructionError("재구성은 됐지만 신뢰할 만한 점이 하나도 남지 않았습니다.")

        return filtered, best_count


def load_mesh_file(file_path: Path, texture_out_path: Path = None, timeout=150):
    """3D 스캔 앱(Scaniverse 등)이 내보낸 OBJ/PLY/GLB 파일을 읽어 정점/면(+텍스처)으로
    바꾼다. 이 경로는 open3d venv가 없으면 보여줄 점군 자체가 없으므로(파일을
    아예 못 읽음) 조용히 넘어가지 않고 에러를 낸다.

    texture_out_path를 주면(.jpg), 메시에 실제 색 텍스처가 있을 때(Scaniverse
    OBJ+MTL+사진 조합 등) 그 자리에 저장하고 반환값의 has_texture=True,
    uvs에 정점별 UV가 들어간다 — 회색 단색 대신 실제 스캔 색을 입히는 용도."""
    if not _MESH_VENV_PYTHON.exists():
        raise ReconstructionError(
            "3D 메싱용 Python 환경(open3d)이 이 서버에 없어서 파일을 처리할 수 없습니다."
        )
    args = [str(_MESH_VENV_PYTHON), str(_LOAD_FILE_SCRIPT), str(file_path)]
    if texture_out_path is not None:
        args.append(str(texture_out_path))

    def _run(skip_texture):
        env = dict(os.environ)
        if skip_texture:
            env["MESH_SKIP_TEXTURE"] = "1"
        return subprocess.run(args, capture_output=True, text=True, timeout=timeout, env=env)

    try:
        result = _run(skip_texture=False)
        # open3d can hard-crash (libc++abi terminate) while decoding a texture
        # the OBJ/MTL references — that kills the subprocess (returncode != 0,
        # uncatchable in-process). Retry once geometry-only so a textured-but-
        # unreadable scan still loads as a gray mesh instead of failing (400).
        if result.returncode != 0:
            result = _run(skip_texture=True)
    except subprocess.TimeoutExpired:
        raise ReconstructionError("파일 처리 시간이 너무 오래 걸려 중단했습니다 — 스캔 용량이 너무 클 수 있습니다.")

    if result.returncode != 0:
        raise ReconstructionError(f"파일을 처리하지 못했습니다: {result.stderr[-300:] or '알 수 없는 오류'}")
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError:
        raise ReconstructionError("파일 처리 결과를 해석할 수 없습니다.")
    if "error" in data:
        raise ReconstructionError(data["error"])
    has_texture = data.get("has_texture", False)
    return (
        np.array(data["vertices"]),
        np.array(data["faces"], dtype=int),
        data["method"],
        data["point_count"],
        has_texture,
        np.array(data["uvs"]) if has_texture else None,
    )
