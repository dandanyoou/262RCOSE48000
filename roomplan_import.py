"""아이폰 LiDAR(RoomPlan) 스캔 결과 -> 3D 메시 변환.

iOS 앱이 Apple RoomPlan 프레임워크로 방을 스캔하면 CapturedRoom 안에 벽/문/창/
개구부가 각각 (width, height, transform) — 실측된 크기와 3D 위치/회전 —
으로 들어있다. 이 모듈은 그 구조화된 데이터를 받아서, 기존 scan_reconstruct.py
의 (영상 -> 점군 -> open3d 메싱) 경로와 똑같은 모양(vertices/faces 리스트)의
출력으로 바꿔준다 — scan_view.html의 Three.js 뷰어가 이미 그 포맷을 그리므로
뷰어 쪽은 손댈 필요가 없다.

이 경로는 추정이 아니라 실측이다: RoomPlan은 LiDAR 깊이 센서로 벽의 실제
크기와 위치를 직접 잰다. scan_reconstruct.py의 ORB+삼각측량 점군과 달리
번들 조정이나 외삽이 필요 없다 — 디바이스가 이미 끝낸 일을 그대로 그린다.
"""

import numpy as np

# 문/창/개구부는 벽보다 얇게 그려서 구멍처럼 보이게 한다. 단위는 미터.
WALL_THICKNESS = 0.08
OPENING_THICKNESS = 0.03

# (local_x, local_y, local_z) 부호 조합 8개 — RoomPlan 표면의 로컬 좌표계는
# width가 x, height가 y, 두께가 z를 따른다(원점이 중심).
_BOX_CORNER_SIGNS = [
    (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
    (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1),
]
# 각 박스마다 동일하게 재사용하는 12개 삼각형(앞/뒤/좌/우/위/아래 6면 x 2) —
# _BOX_CORNER_SIGNS의 인덱스 순서에 맞춘 와인딩.
_BOX_TRIANGLES = [
    (0, 1, 2), (0, 2, 3),  # back  (z-)
    (5, 4, 7), (5, 7, 6),  # front (z+)
    (4, 0, 3), (4, 3, 7),  # left
    (1, 5, 6), (1, 6, 2),  # right
    (3, 2, 6), (3, 6, 7),  # top
    (4, 5, 1), (4, 1, 0),  # bottom
]


class RoomPlanImportError(ValueError):
    pass


def _apply_transform(local_point, transform_flat):
    """transform_flat: 16개 float, column-major 4x4 (iOS simd_float4x4와 동일
    메모리 레이아웃 — columns[0..3]을 이어붙인 것). p_world = M @ [p_local, 1]."""
    m = np.array(transform_flat, dtype=np.float64).reshape(4, 4, order="F")
    p = np.array([local_point[0], local_point[1], local_point[2], 1.0])
    world = m @ p
    return world[:3]


def _surface_box(surface, thickness):
    width = float(surface["width"])
    height = float(surface["height"])
    transform = surface["transform"]
    if not isinstance(transform, (list, tuple)) or len(transform) != 16:
        raise RoomPlanImportError("transform은 16개 숫자(column-major 4x4)여야 합니다.")

    half_w, half_h, half_t = width / 2, height / 2, thickness / 2
    corners = []
    for sx, sy, sz in _BOX_CORNER_SIGNS:
        local = (sx * half_w, sy * half_h, sz * half_t)
        corners.append(_apply_transform(local, transform))
    return corners


def roomplan_to_mesh(data):
    """반환: (vertices: list[[x,y,z]], faces: list[[i,j,k]], stats: dict).

    data는 iOS 앱이 보내는 JSON: {"walls": [...], "doors": [...],
    "windows": [...], "openings": [...]}, 각 원소는
    {"category","width","height","transform","confidence"}.
    """
    if not isinstance(data, dict):
        raise RoomPlanImportError("RoomPlan JSON 형식이 올바르지 않습니다.")

    vertices = []
    faces = []
    element_count = 0

    def add_surfaces(key, thickness):
        nonlocal element_count
        for surface in data.get(key, []):
            corners = _surface_box(surface, thickness)
            base = len(vertices)
            vertices.extend(c.tolist() for c in corners)
            for a, b, c in _BOX_TRIANGLES:
                faces.append([base + a, base + b, base + c])
            element_count += 1

    add_surfaces("walls", WALL_THICKNESS)
    add_surfaces("doors", OPENING_THICKNESS)
    add_surfaces("windows", OPENING_THICKNESS)
    add_surfaces("openings", OPENING_THICKNESS)

    if not vertices:
        raise RoomPlanImportError(
            "벽/문/창 데이터가 비어 있습니다 — 스캔 중 방을 충분히 돌지 못했을 수 있습니다."
        )

    stats = {
        "element_count": element_count,
        "wall_count": len(data.get("walls", [])),
        "opening_count": len(data.get("doors", [])) + len(data.get("windows", [])) + len(data.get("openings", [])),
    }
    return vertices, faces, stats
