"""휴대폰 영상 -> 희소 3D 점군 재구성 (Polycam/COLMAP이 하는 것의 핵심 원리를
직접 구현한 버전).

COLMAP은 이 머신(arm64 + 깨진 x86_64 Homebrew 컴파일 도구)에서 설치가 막혀서
(video_to_3d_scan.py 참고), pip로 바로 설치되는(컴파일 불필요) OpenCV의 기본
함수만으로 같은 원리의 파이프라인을 직접 짰다:

  연속된 두 프레임 사이에서
  1) ORB 특징점 검출 + 매칭
  2) Essential Matrix 추정 (두 카메라 시점 사이의 기하학적 관계)
  3) 카메라 자세(R, t) 복원
  4) 매칭된 점들을 3D로 삼각측량

을 프레임을 따라가며 반복하고, 각 단계의 카메라 자세를 이어붙여 전체를
하나의 좌표계로 합친다.

**정직한 한계 (COLMAP/Polycam과 다른 점):**
- 번들 조정(bundle adjustment)이 없다 — 전체를 동시에 최적화하지 않고
  인접 프레임끼리만 보기 때문에, 영상이 길어질수록 오차가 누적되어
  "표류"한다 (방을 한 바퀴 돌면 시작점과 끝점이 안 맞을 수 있음).
- 루프 클로저(같은 곳을 다시 봤을 때 보정하는 것)가 없다.
- 카메라 보정값(초점거리 등)을 실측하지 않고 이미지 크기에서 대략
  추정한다 — 실제 스케일(미터 단위)이 아니라 상대적인 스케일만 맞다.
- 결과는 점군(point cloud)까지다. 메시(벽/바닥 면)로 만드는 건 또 다른
  단계라 여기 없다.

이 정도가 "직접 구현해서 검증"의 현실적인 선이라고 판단했다. 더 정확한
결과가 필요하면 제대로 된 arm64 환경에서 COLMAP을 쓰는 게 맞다.

실행:
  cd prototypes && python3 scan_reconstruct.py <영상 경로> [출력 JSON 경로]
"""

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import cv2
import numpy as np

MAX_POINTS_PER_PAIR = 2000  # 프레임 쌍마다 너무 많은 점을 쌓지 않도록 제한
REPROJ_ERROR_THRESHOLD = 4.0  # 삼각측량 결과 중 이 픽셀 오차를 넘으면 버림


def extract_frames(video_path: Path, out_dir: Path, fps: float = 2.0):
    out_dir.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-i", str(video_path),
            "-vf", f"fps={fps},scale=960:-1",
            "-q:v", "3",
            str(out_dir / "frame_%04d.jpg"),
            "-y",
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    return sorted(out_dir.glob("frame_*.jpg"))


def approx_intrinsics(width, height):
    """카메라 보정 없이 쓰는 근사치 — 휴대폰 카메라는 보통 초점거리가
    이미지 가로/세로 중 큰 쪽과 비슷한 픽셀 단위 값을 갖는다는 경험칙."""
    f = max(width, height)
    cx, cy = width / 2, height / 2
    return np.array([[f, 0, cx], [0, f, cy], [0, 0, 1]], dtype=np.float64)


def match_features(orb, matcher, img1, img2):
    kp1, des1 = orb.detectAndCompute(img1, None)
    kp2, des2 = orb.detectAndCompute(img2, None)
    if des1 is None or des2 is None or len(kp1) < 20 or len(kp2) < 20:
        return None
    raw_matches = matcher.knnMatch(des1, des2, k=2)
    good = []
    for pair in raw_matches:
        if len(pair) != 2:
            continue
        m, n = pair
        if m.distance < 0.75 * n.distance:  # Lowe's ratio test
            good.append(m)
    if len(good) < 30:
        return None
    pts1 = np.float32([kp1[m.queryIdx].pt for m in good])
    pts2 = np.float32([kp2[m.trainIdx].pt for m in good])
    return pts1, pts2


def reconstruct(video_path: Path):
    with tempfile.TemporaryDirectory() as tmp:
        frames = extract_frames(video_path, Path(tmp))
        print(f"프레임 {len(frames)}장 추출")
        if len(frames) < 5:
            raise RuntimeError("프레임이 너무 적습니다(5장 미만) — 영상이 너무 짧습니다.")

        first = cv2.imread(str(frames[0]), cv2.IMREAD_GRAYSCALE)
        h, w = first.shape
        K = approx_intrinsics(w, h)
        K_inv = np.linalg.inv(K)

        orb = cv2.ORB_create(nfeatures=3000)
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING)

        global_R, global_t = np.eye(3), np.zeros((3, 1))
        all_points = []
        pose_chain = [(global_R.copy(), global_t.copy())]

        prev_img = first
        pairs_used = 0
        for i in range(1, len(frames)):
            curr_img = cv2.imread(str(frames[i]), cv2.IMREAD_GRAYSCALE)
            matched = match_features(orb, matcher, prev_img, curr_img)
            if matched is None:
                print(f"  프레임 {i}: 매칭 부족, 건너뜀")
                prev_img = curr_img
                continue
            pts1, pts2 = matched

            E, mask = cv2.findEssentialMat(pts1, pts2, K, method=cv2.RANSAC, prob=0.999, threshold=1.0)
            if E is None:
                prev_img = curr_img
                continue
            _, R, t, mask_pose = cv2.recoverPose(E, pts1, pts2, K)

            # 이전까지 누적된 전역 자세에 이번 상대 자세를 이어붙인다 (번들
            # 조정 없는 단순 체이닝 — 위 docstring의 "표류" 한계가 여기서 온다)
            new_R = global_R @ R
            new_t = global_t + global_R @ t

            P1 = K @ np.hstack([global_R, global_t])
            P2 = K @ np.hstack([new_R, new_t])

            inlier_mask = mask_pose.ravel().astype(bool)
            pts1_in, pts2_in = pts1[inlier_mask], pts2[inlier_mask]
            if len(pts1_in) >= 8:
                points_4d = cv2.triangulatePoints(P1, P2, pts1_in.T, pts2_in.T)
                points_3d = (points_4d[:3] / points_4d[3]).T

                # 카메라 앞쪽(양의 깊이)에 있는 점만, 그리고 재투영 오차로
                # 거른다 — 삼각측량은 노이즈에 약해서 엉뚱한 점이 잘 나온다.
                proj1, _ = cv2.projectPoints(points_3d, cv2.Rodrigues(global_R)[0], global_t, K, None)
                reproj_err = np.linalg.norm(proj1.reshape(-1, 2) - pts1_in, axis=1)
                depth_ok = points_3d[:, 2] > 0
                good = depth_ok & (reproj_err < REPROJ_ERROR_THRESHOLD)
                kept = points_3d[good][:MAX_POINTS_PER_PAIR]
                all_points.append(kept)
                pairs_used += 1

            global_R, global_t = new_R, new_t
            pose_chain.append((global_R.copy(), global_t.copy()))
            prev_img = curr_img

        if not all_points:
            raise RuntimeError("어떤 프레임 쌍에서도 쓸 만한 3D 점을 못 얻었습니다 — 영상이 너무 흔들리거나 겹치는 구간이 부족할 수 있습니다.")

        cloud = np.vstack(all_points)
        print(f"프레임 쌍 {pairs_used}개 사용, 점 {len(cloud)}개 재구성")
        return cloud, pose_chain


def main():
    if len(sys.argv) < 2:
        print("사용법: python3 scan_reconstruct.py <영상 경로> [출력 JSON 경로]")
        sys.exit(1)
    video_path = Path(sys.argv[1]).expanduser()
    if not video_path.exists():
        print(f"영상을 찾을 수 없습니다: {video_path}")
        sys.exit(1)
    out_path = Path(sys.argv[2]).expanduser() if len(sys.argv) > 2 else Path(__file__).parent / "scan_pointcloud.json"

    cloud, pose_chain = reconstruct(video_path)

    with open(out_path, "w") as f:
        json.dump(
            {
                "point_count": len(cloud),
                "points": cloud.tolist(),
                "camera_count": len(pose_chain),
            },
            f,
        )
    print(f"저장됨: {out_path}")


if __name__ == "__main__":
    main()
