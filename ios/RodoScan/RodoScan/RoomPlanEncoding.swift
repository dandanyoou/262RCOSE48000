import Foundation
import RoomPlan
import simd

/// 서버(roomplan_import.py)가 기대하는 JSON 스키마. 우리가 양쪽을 다 쓰므로
/// Apple의 CapturedRoom 기본 Codable 인코딩(비공개 스키마)에 기대지 않고
/// 직접 공개 문서화된 프로퍼티(dimensions, transform, category)만 뽑아서
/// 우리 스키마로 내보낸다 — 서버 파서와 계약이 어긋날 위험이 없다.
struct ExportedSurface: Codable {
    let category: String
    let width: Float
    let height: Float
    /// simd_float4x4의 columns.0...3을 이어붙인 16개 float(column-major).
    /// 서버 roomplan_import.py의 _apply_transform이 같은 순서로 reshape한다.
    let transform: [Float]
    let confidence: String
}

struct ExportedRoom: Codable {
    let walls: [ExportedSurface]
    let doors: [ExportedSurface]
    let windows: [ExportedSurface]
    let openings: [ExportedSurface]
}

enum RoomPlanEncoding {
    static func flatten(_ m: simd_float4x4) -> [Float] {
        let c = m.columns
        return [
            c.0.x, c.0.y, c.0.z, c.0.w,
            c.1.x, c.1.y, c.1.z, c.1.w,
            c.2.x, c.2.y, c.2.z, c.2.w,
            c.3.x, c.3.y, c.3.z, c.3.w,
        ]
    }

    static func categoryLabel(_ category: CapturedRoom.Surface.Category) -> String {
        switch category {
        case .wall: return "wall"
        case .opening: return "opening"
        case .door: return "door"
        case .window: return "window"
        @unknown default: return "unknown"
        }
    }

    static func confidenceLabel(_ confidence: CapturedRoom.Confidence) -> String {
        switch confidence {
        case .high: return "high"
        case .medium: return "medium"
        case .low: return "low"
        @unknown default: return "unknown"
        }
    }

    private static func exportSurfaces(_ surfaces: [CapturedRoom.Surface]) -> [ExportedSurface] {
        surfaces.map { surface in
            ExportedSurface(
                category: categoryLabel(surface.category),
                width: surface.dimensions.x,
                height: surface.dimensions.y,
                transform: flatten(surface.transform),
                confidence: confidenceLabel(surface.confidence)
            )
        }
    }

    static func export(_ room: CapturedRoom) -> Data {
        let exported = ExportedRoom(
            walls: exportSurfaces(room.walls),
            doors: exportSurfaces(room.doors),
            windows: exportSurfaces(room.windows),
            openings: exportSurfaces(room.openings)
        )
        return (try? JSONEncoder().encode(exported)) ?? Data()
    }
}
