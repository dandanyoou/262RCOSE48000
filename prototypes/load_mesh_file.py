"""3D 스캔 앱(Scaniverse 등)이 내보낸 OBJ/PLY/GLB 파일 -> 정점/삼각형(+텍스처) JSON.

mesh_from_cloud.py와 같은 이유로 별도 Python 3.12 venv에서 서브프로세스로
돌린다(open3d는 numpy>=2, 메인 서비스의 cv2는 numpy<2 요구 — 같은 환경에
못 들어감).

RoomPlan(roomplan_import.py)과 달리 이 경로는 "벽 크기/위치"가 아니라 이미
완성된 메시나 점군 파일을 받는다 — 아이폰 LiDAR로 스캔하되, 우리 iOS 앱
대신 Scaniverse 같은 기존 앱으로 떠서 내보낸 결과물을 그대로 쓰는 경로다.
Xcode 설치/빌드 없이 "지금 당장" 진짜 LiDAR 데이터를 테스트하려는 용도.

[2026-11-02] enable_post_processing=True로 읽어서 UV를 정점 하나당 하나로
"unweld"한다(공유 정점이 삼각형마다 다른 UV를 가질 수 있어서, 텍스처를
제대로 입히려면 이렇게 풀어줘야 한다 — 직접 검증: 풀어낸 뒤 정점당 UV
충돌 0건). 텍스처가 있으면 웹에서 쓰기엔 원본(최대 8192px)이 너무 커서
2048px로 줄여 별도 파일로 저장하고, 결과 JSON에는 그 상대 경로만 담는다
— 정점/삼각형 JSON 안에 이미지 바이트를 섞지 않는다.

입력: argv[1]=파일 경로, argv[2]=텍스처 저장 경로(선택, .jpg)
출력: stdout에 JSON
  메시가 있으면 {"vertices":[[x,y,z],...], "faces":[[i,j,k],...],
    "method":"imported_mesh", "point_count":N, "has_texture":bool,
    "uvs":[[u,v],...] (has_texture일 때만)}
  점군만 있으면(면 정보 없는 PLY 등) mesh_from_cloud()로 면을 만들어서
  {"vertices":..., "faces":..., "method":"ball_pivoting"|"poisson",
   "point_count":N, "has_texture":false}
"""

import json
import os
import sys

import numpy as np
import open3d as o3d
from PIL import Image

from mesh_from_cloud import mesh_from_cloud

# open3d는 "면 없는 PLY를 메시로 읽으려 했다" 같은 경고를 stdout에 바로 찍는다
# (stderr가 아니라!) — 우리는 stdout을 JSON 전용 통신 채널로 쓰고 있어서
# (app.py가 subprocess 출력을 그대로 json.loads한다) 이 경고 한 줄만 섞여도
# 파싱이 깨진다. Error 레벨 밑은 전부 조용히 시킨다.
o3d.utility.set_verbosity_level(o3d.utility.VerbosityLevel.Error)

MAX_TEXTURE_SIZE = 2048


def _vertex_uvs(mesh):
    """삼각형 모서리별 UV(triangle_uvs)를 정점별 UV로 펼친다.
    enable_post_processing=True로 읽으면 공유 정점이 UV 충돌 없이 하나로
    맞춰져 있어서(직접 검증함) 단순 scatter로 충분하다."""
    triangles = np.asarray(mesh.triangles)
    triangle_uvs = np.asarray(mesh.triangle_uvs)
    vertex_uvs = np.zeros((len(mesh.vertices), 2))
    corner_idx = triangles.reshape(-1)
    vertex_uvs[corner_idx] = triangle_uvs
    return vertex_uvs


def _save_texture(mesh, out_path):
    tex = np.asarray(mesh.textures[0])
    img = Image.fromarray(tex)
    if img.width > MAX_TEXTURE_SIZE or img.height > MAX_TEXTURE_SIZE:
        img.thumbnail((MAX_TEXTURE_SIZE, MAX_TEXTURE_SIZE), Image.LANCZOS)
    img.convert("RGB").save(out_path, "JPEG", quality=85)


def load_mesh_file(path, texture_out_path=None):
    # open3d can hard-crash (C++ terminate: "Image has unrecognized
    # bytes_per_channel") while decoding a texture the OBJ/MTL references.
    # scan_reconstruct retries this script with MESH_SKIP_TEXTURE=1 so geometry
    # still loads as a gray mesh instead of failing the whole upload.
    skip_texture = os.environ.get("MESH_SKIP_TEXTURE") == "1"
    mesh = o3d.io.read_triangle_mesh(path, enable_post_processing=not skip_texture)
    if len(mesh.triangles) > 0:
        has_texture = (not skip_texture) and len(mesh.textures) > 0 and mesh.has_triangle_uvs() and texture_out_path is not None
        uvs = None
        if has_texture:
            try:
                _save_texture(mesh, texture_out_path)
                uvs = _vertex_uvs(mesh)
            except Exception:  # noqa: BLE001 — 텍스처 저장 실패해도 메시 자체는 보여준다
                has_texture = False
        return np.asarray(mesh.vertices), np.asarray(mesh.triangles), "imported_mesh", len(mesh.vertices), has_texture, uvs

    # 면이 없는 파일(순수 점군 PLY 등) — 기존 Ball Pivoting/Poisson 경로 재사용.
    pcd = o3d.io.read_point_cloud(path)
    cloud = np.asarray(pcd.points)
    if len(cloud) == 0:
        raise ValueError("파일에서 메시도 점군도 읽어내지 못했습니다 — 지원하지 않는 포맷이거나 빈 파일입니다.")
    verts, faces, method = mesh_from_cloud(cloud)
    return verts, faces, method, len(cloud), False, None


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "사용법: load_mesh_file.py <scan.obj|scan.ply|scan.glb> [texture_out.jpg]"}))
        sys.exit(1)
    texture_out_path = sys.argv[2] if len(sys.argv) > 2 else None
    try:
        verts, faces, method, point_count, has_texture, uvs = load_mesh_file(sys.argv[1], texture_out_path)
    except Exception as e:  # noqa: BLE001 — 호출한 쪽(app.py)이 에러를 그대로 사용자에게 보여줌
        print(json.dumps({"error": str(e)}))
        sys.exit(1)
    payload = {
        "vertices": verts.tolist(),
        "faces": faces.tolist(),
        "method": method,
        "point_count": point_count,
        "has_texture": has_texture,
    }
    if has_texture:
        payload["uvs"] = uvs.tolist()
    print(json.dumps(payload))


if __name__ == "__main__":
    main()
