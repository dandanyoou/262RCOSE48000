"""점군(.npy) -> Poisson 표면 재구성 메시(정점/삼각형 JSON).

메인 서비스의 Python(3.14, cv2가 numpy<2를 요구)과 open3d(numpy>=2 요구)가
같은 환경에 같이 못 들어가서, 이 스크립트를 별도 Python 3.12 venv에서
서브프로세스로 돌려 다리를 놓는다 (app.py가 subprocess로 호출).

입력: npy 파일 경로 (shape (N,3) float 배열)
출력: stdout에 JSON {"vertices": [[x,y,z],...], "faces": [[i,j,k],...]}
"""

import json
import sys

import numpy as np
import open3d as o3d


def mesh_from_cloud(cloud, density_percentile=10.0):
    pcd = o3d.geometry.PointCloud()
    pcd.points = o3d.utility.Vector3dVector(cloud)
    pcd.estimate_normals(search_param=o3d.geometry.KDTreeSearchParamHybrid(radius=5.0, max_nn=30))
    pcd.orient_normals_consistent_tangent_plane(10)

    mesh, densities = o3d.geometry.TriangleMesh.create_from_point_cloud_poisson(pcd, depth=8)

    # Poisson은 점이 희박한/신뢰도 낮은 영역도 "채워서" 메운다 — 밀도가
    # 낮은(= 실제 관측 데이터 뒷받침이 약한) 부분은 잘라낸다. 그래도 Poisson
    # 특성상 매끈하게 "부풀려진" 표면이 나오며, 벽/바닥이 뚜렷이 구분되는
    # 결과를 보장하지 않는다 — 희박하고 노이즈 있는 입력이라 생기는 한계다.
    densities = np.asarray(densities)
    thresh = np.quantile(densities, density_percentile / 100.0)
    mesh.remove_vertices_by_mask(densities < thresh)

    return np.asarray(mesh.vertices), np.asarray(mesh.triangles)


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "사용법: mesh_from_cloud.py <cloud.npy>"}))
        sys.exit(1)
    cloud = np.load(sys.argv[1])
    try:
        verts, faces = mesh_from_cloud(cloud)
    except Exception as e:  # noqa: BLE001 — 호출한 쪽(app.py)이 에러를 그대로 사용자에게 보여줌
        print(json.dumps({"error": str(e)}))
        sys.exit(1)
    print(json.dumps({"vertices": verts.tolist(), "faces": faces.tolist()}))


if __name__ == "__main__":
    main()
