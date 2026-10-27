"""휴대폰 영상 -> 3D 공간 재구성 기술 검증 (Polycam 벤치마킹).

[2026-10-27 보류] 이 머신에서 COLMAP 설치가 막혔다 — arm64(Apple Silicon)
머신인데 x86_64용 Homebrew가 깔려 있고, 거기 딸린 컴파일 도구(xcrun)가
깨져 있어서 cmake 소스 빌드 단계에서 실패한다(`brew install colmap` 재현
가능). 고치려면 arm64 네이티브 Homebrew를 새로 깔아야 하는데, 이건 로도
프로젝트 범위를 넘어서는 시스템 전체 개발환경 변경이라 보류하기로 했다
(팀 결정: Polycam 앱으로 직접 스캔 → 평면도 이미지 내보내기 →
`/layouts/upload`의 "실제 평면도 이미지" 필드로 바로 업로드하는 경로로
간다 — 그 기능은 이미 동작한다). 다른 머신(arm64 Homebrew가 제대로 깔린
환경)에서 COLMAP을 다시 시도해볼 사람을 위해 이 스크립트는 남겨둔다.

Polycam/Matterport가 내부적으로 쓰는 것과 같은 계열의 기법 — Structure-from-
Motion(SfM)으로 카메라가 움직이며 찍은 여러 프레임에서 3D 점군을 복원한다.
여기서는 그 표준 오픈소스 구현체인 COLMAP을 쓴다 (처음부터 만들지 않는다 —
이건 몇 년치 연구가 들어간 영역이라 검증된 도구를 가져다 쓰는 게 맞다).

메인 서비스(app.py)와 완전히 분리된 프로토타입이다. 아직 결정 안 된 것:
  - 이 결과(점군/메시)를 로도의 Layout/Booth 스키마로 어떻게 변환할지
    (사람이 보고 부스 위치를 찍어줘야 하는지, 자동 인식할지)
  - 처리 시간이 PoC에 쓸 만한지 (이 스크립트로 직접 재야 안다)
  - 휴대폰에서 찍은 영상 품질(흔들림, 조명)에서 실제로 쓸 만한 결과가
    나오는지 — 데모 영상 하나로는 모른다

실행:
  cd prototypes
  python3 video_to_3d_scan.py <영상_경로> [출력_디렉토리]
"""

import shutil
import subprocess
import sys
import time
from pathlib import Path


def run(cmd, **kwargs):
    print(f"$ {' '.join(cmd)}")
    return subprocess.run(cmd, check=True, **kwargs)


def main():
    if len(sys.argv) < 2:
        print("사용법: python3 video_to_3d_scan.py <영상 경로> [출력 디렉토리]")
        sys.exit(1)

    video_path = Path(sys.argv[1]).expanduser()
    if not video_path.exists():
        print(f"영상을 찾을 수 없습니다: {video_path}")
        sys.exit(1)

    out_dir = Path(sys.argv[2]).expanduser() if len(sys.argv) > 2 else Path(__file__).parent / "scan_output"
    if out_dir.exists():
        shutil.rmtree(out_dir)
    images_dir = out_dir / "images"
    images_dir.mkdir(parents=True)

    colmap = shutil.which("colmap")
    if not colmap:
        print("colmap 명령을 찾을 수 없습니다. `brew install colmap` 먼저 실행하세요.")
        sys.exit(1)

    t0 = time.time()

    # 1. 영상 -> 프레임 추출 (초당 2프레임 — 너무 촘촘하면 COLMAP이 느려지고,
    #    너무 듬성하면 연속된 시점 간 매칭이 깨진다. 공간 스캔 영상은 보통
    #    천천히 훑으므로 2fps면 충분히 겹친다.)
    print("\n[1/4] 영상에서 프레임 추출 중...")
    run(
        [
            "ffmpeg", "-i", str(video_path),
            "-vf", "fps=2,scale=1280:-1",
            "-q:v", "2",
            str(images_dir / "frame_%04d.jpg"),
            "-y",
        ],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    frame_count = len(list(images_dir.glob("*.jpg")))
    print(f"  -> 프레임 {frame_count}장 추출됨")
    if frame_count < 10:
        print("  경고: 프레임이 너무 적습니다(10장 미만). 영상이 너무 짧거나 fps 설정 문제일 수 있습니다.")

    db_path = out_dir / "database.db"
    sparse_dir = out_dir / "sparse"
    sparse_dir.mkdir()

    # 2. 특징점 추출
    print("\n[2/4] 특징점 추출 중 (COLMAP feature_extractor)...")
    run([colmap, "feature_extractor", "--database_path", str(db_path), "--image_path", str(images_dir)])

    # 3. 프레임 간 매칭 (연속 촬영이므로 순차 매칭이 전수 매칭보다 훨씬 빠르다)
    print("\n[3/4] 프레임 간 매칭 중 (COLMAP sequential_matcher)...")
    run([colmap, "sequential_matcher", "--database_path", str(db_path)])

    # 4. Sparse 3D 재구성 (카메라 포즈 + 점군)
    print("\n[4/4] 3D 재구성 중 (COLMAP mapper) — 영상 길이에 따라 수 분 걸릴 수 있습니다...")
    run(
        [
            colmap, "mapper",
            "--database_path", str(db_path),
            "--image_path", str(images_dir),
            "--output_path", str(sparse_dir),
        ]
    )

    elapsed = time.time() - t0
    models = list(sparse_dir.glob("*/cameras.bin"))
    print(f"\n총 소요 시간: {elapsed:.1f}초")
    if models:
        print(f"재구성 성공 — 모델 {len(models)}개 생성됨: {sparse_dir}")
        print("점군을 직접 보려면: colmap gui 로 열어서 File > Import Model")
    else:
        print("재구성 실패 — 프레임 간 겹치는 영역이 부족하거나 영상이 너무 빨리 움직였을 수 있습니다.")

    print(
        "\n다음 단계(아직 안 함): 이 점군/카메라 포즈를 로도의 Venue 치수와 "
        "Booth 좌표로 바꾸는 작업 — 지금은 사람이 점군을 보고 직접 측정해야 "
        "한다. 자동화하려면 별도 작업이 필요하다."
    )


if __name__ == "__main__":
    main()
