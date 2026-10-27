"""휴대폰 영상 -> 희소 3D 점군 재구성.

prototypes/scan_reconstruct.py에서 검증한 뒤 서비스로 옮긴 버전. 알고리즘은
동일하다 — 자세한 원리와 한계(번들 조정 없음, 표류 가능, 상대 스케일만 정확)
설명은 prototypes/scan_reconstruct.py의 docstring과 prototypes/README.md를
참고할 것.
"""

import subprocess
import tempfile
from pathlib import Path

import cv2
import numpy as np

MAX_POINTS_PER_PAIR = 2000
REPROJ_ERROR_THRESHOLD = 4.0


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
        if m.distance < 0.75 * n.distance:
            good.append(m)
    if len(good) < 30:
        return None
    pts1 = np.float32([kp1[m.queryIdx].pt for m in good])
    pts2 = np.float32([kp2[m.trainIdx].pt for m in good])
    return pts1, pts2


class ReconstructionError(ValueError):
    pass


def reconstruct(video_path: Path, fps: float = 2.0):
    """반환: (point_cloud: (N,3) ndarray, camera_count: int)"""
    with tempfile.TemporaryDirectory() as tmp:
        frames = extract_frames(video_path, Path(tmp), fps=fps)
        if len(frames) < 5:
            raise ReconstructionError("프레임이 너무 적습니다(5장 미만) — 영상이 너무 짧습니다.")

        first = cv2.imread(str(frames[0]), cv2.IMREAD_GRAYSCALE)
        h, w = first.shape
        K = approx_intrinsics(w, h)

        orb = cv2.ORB_create(nfeatures=3000)
        matcher = cv2.BFMatcher(cv2.NORM_HAMMING)

        global_R, global_t = np.eye(3), np.zeros((3, 1))
        all_points = []
        camera_count = 1

        prev_img = first
        for i in range(1, len(frames)):
            curr_img = cv2.imread(str(frames[i]), cv2.IMREAD_GRAYSCALE)
            matched = match_features(orb, matcher, prev_img, curr_img)
            if matched is None:
                prev_img = curr_img
                continue
            pts1, pts2 = matched

            E, mask = cv2.findEssentialMat(pts1, pts2, K, method=cv2.RANSAC, prob=0.999, threshold=1.0)
            if E is None:
                prev_img = curr_img
                continue
            _, R, t, mask_pose = cv2.recoverPose(E, pts1, pts2, K)

            new_R = global_R @ R
            new_t = global_t + global_R @ t

            P1 = K @ np.hstack([global_R, global_t])
            P2 = K @ np.hstack([new_R, new_t])

            inlier_mask = mask_pose.ravel().astype(bool)
            pts1_in, pts2_in = pts1[inlier_mask], pts2[inlier_mask]
            if len(pts1_in) >= 8:
                points_4d = cv2.triangulatePoints(P1, P2, pts1_in.T, pts2_in.T)
                points_3d = (points_4d[:3] / points_4d[3]).T

                proj1, _ = cv2.projectPoints(points_3d, cv2.Rodrigues(global_R)[0], global_t, K, None)
                reproj_err = np.linalg.norm(proj1.reshape(-1, 2) - pts1_in, axis=1)
                depth_ok = points_3d[:, 2] > 0
                good = depth_ok & (reproj_err < REPROJ_ERROR_THRESHOLD)
                kept = points_3d[good][:MAX_POINTS_PER_PAIR]
                all_points.append(kept)

            global_R, global_t = new_R, new_t
            camera_count += 1
            prev_img = curr_img

        if not all_points:
            raise ReconstructionError(
                "어떤 프레임 쌍에서도 쓸 만한 3D 점을 못 얻었습니다 — 영상이 너무 흔들리거나 겹치는 구간이 부족할 수 있습니다."
            )

        cloud = np.vstack(all_points)
        return cloud, camera_count
