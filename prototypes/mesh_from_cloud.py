"""점군(.npy) -> 표면 메시(정점/삼각형 JSON).

메인 서비스의 Python(3.14, cv2가 numpy<2를 요구)과 open3d(numpy>=2 요구)가
같은 환경에 같이 못 들어가서, 이 스크립트를 별도 Python 3.12 venv에서
서브프로세스로 돌려 다리를 놓는다 (app.py가 subprocess로 호출).

입력: npy 파일 경로 (shape (N,3) float 배열)
출력: stdout에 JSON {"vertices": [[x,y,z],...], "faces": [[i,j,k],...], "method": "ball_pivoting"|"poisson"}

[2026-10-28] 이전 버전은 `orient_normals_consistent_tangent_plane`(그래프
기반 MST 알고리즘)을 썼는데, 이 머신(CPU가 AVX를 지원 안 해서 수치 연산이
느림)에서 점 15,320개에 4분 넘게 멈춰 응답이 없었다. SfM으로 얻은 점군은
각 점이 어느 카메라에서 보였는지 모르더라도, "촬영자가 방 안쪽을 걸어다니며
바깥쪽(벽)을 봤다"는 가정하에 점군 중심을 기준점 삼아
`orient_normals_towards_camera_location`을 쓰면 훨씬 빠르고(O(n)), 이
용도에는 더 적절하다.

Poisson은 희박한 입력에서 "닫힌 덩어리"를 억지로 만들어 방이 아니라 뭉개진
달걀 모양이 나오는 문제가 있었다 — Ball Pivoting Algorithm(BPA)을 기본으로
쓰고, 그게 면을 거의 못 만들면(점 밀도가 너무 불균일한 경우) Poisson으로
대체한다.
"""

import json
import sys

import numpy as np
import open3d as o3d


def mesh_from_cloud(cloud, density_percentile=10.0):
    pcd = o3d.geometry.PointCloud()
    pcd.points = o3d.utility.Vector3dVector(cloud)
    pcd.estimate_normals(search_param=o3d.geometry.KDTreeSearchParamHybrid(radius=5.0, max_nn=30))

    # 점군 중심을 "촬영자가 서 있던 대략의 위치"로 보고 그쪽을 향해 법선을
    # 맞춘다 — 방 안쪽을 걸으며 바깥(벽)을 찍은 경우에 맞는 가정이다.
    centroid = np.mean(cloud, axis=0)
    pcd.orient_normals_towards_camera_location(centroid)

    # 1차: Ball Pivoting — 점이 실제로 있는 곳만 면을 만들고 빈 곳은 구멍으로
    # 남긴다. Poisson처럼 모르는 부분을 지어내지 않아 더 정직한 결과다.
    distances = pcd.compute_nearest_neighbor_distance()
    avg_dist = np.mean(distances)
    radii = o3d.utility.DoubleVector([avg_dist * 2, avg_dist * 4, avg_dist * 8])
    mesh = o3d.geometry.TriangleMesh.create_from_point_cloud_ball_pivoting(pcd, radii)
    method = "ball_pivoting"

    # BPA가 면을 거의 못 만들었으면(점 밀도가 너무 불균일했던 경우) Poisson으로
    # 대체한다 — 모양은 덜 정직해도 "아예 없는 것"보다는 낫다.
    if len(mesh.triangles) < len(cloud) * 0.3:
        mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(pcd, depth=8)
        densities = np.asarray(densities)
        thresh = np.quantile(densities, density_percentile / 100.0)
        mesh.remove_vertices_by_mask(densities < thresh)
        method = "poisson"

    return np.asarray(mesh.vertices), np.asarray(mesh.triangles), method


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "사용법: mesh_from_cloud.py <cloud.npy>"}))
        sys.exit(1)
    cloud = np.load(sys.argv[1])
    try:
        verts, faces, method = mesh_from_cloud(cloud)
    except Exception as e:  # noqa: BLE001 — 호출한 쪽(app.py)이 에러를 그대로 사용자에게 보여줌
        print(json.dumps({"error": str(e)}))
        sys.exit(1)
    print(json.dumps({"vertices": verts.tolist(), "faces": faces.tolist(), "method": method}))


if __name__ == "__main__":
    main()
