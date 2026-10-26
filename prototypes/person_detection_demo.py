"""사람 탐지(CCTV 영상 → 사람 카운트) 기술 검증용 독립 프로토타입.

메인 서비스(app.py)와 완전히 분리된 실험 스크립트다. 아직 다음 결정이
안 났기 때문이다:
  - 설계 문서 NFR-20("영상 비저장·엣지 카운팅만")과 실제 영상 처리가
    충돌하는지, 엣지에서 처리하고 좌표/카운트만 남기면 원칙을 지킬 수
    있는지 (이 스크립트는 그 가능성을 보여주는 수준 — 영상을 저장하지
    않고 바로 탐지→카운트만 뽑는 흐름을 보여준다)
  - 비용/정확도가 PoC에 쓸 만한지 (YOLOv8n은 가볍지만 조명/각도/겹침에
    따라 오차가 클 수 있다 — 실제 벤치마크 전까지는 모른다)

실행:
  cd prototypes && . .venv312/bin/activate
  python3 person_detection_demo.py [이미지 경로]
  (경로 생략 시 ultralytics가 기본으로 들고 있는 샘플 이미지 사용)

이 스크립트는 이미지 파일을 디스크에 저장하지 않는다 — 입력 이미지는
읽기만 하고, 출력은 박스를 그린 미리보기 1장만 남긴다(디버그 확인용).
실제 현장에 적용한다면 이 저장조차 없애고 카운트/좌표만 메모리에서
바로 집계해야 NFR-20 원칙에 맞는다.
"""

import sys
from pathlib import Path

from ultralytics import YOLO


def main():
    image_path = sys.argv[1] if len(sys.argv) > 1 else None

    print("YOLOv8n 모델 로드 중 (최초 1회는 가중치를 다운로드합니다)...")
    model = YOLO("yolov8n.pt")

    if image_path is None:
        # ultralytics 패키지에 기본으로 들어있는 샘플 이미지 사용
        from ultralytics.utils import ASSETS

        image_path = str(ASSETS / "bus.jpg")
        print(f"샘플 이미지 사용: {image_path}")

    results = model.predict(source=image_path, classes=[0], verbose=False)  # class 0 = person (COCO)
    r = results[0]

    person_count = len(r.boxes)
    print(f"\n탐지된 사람 수: {person_count}")
    for i, box in enumerate(r.boxes):
        x1, y1, x2, y2 = box.xyxy[0].tolist()
        conf = float(box.conf[0])
        cx, cy = (x1 + x2) / 2, (y1 + y2) / 2
        print(f"  #{i+1}: 신뢰도 {conf:.2f}, 이미지 픽셀 중심 좌표 ({cx:.0f}, {cy:.0f})")

    out_path = Path(__file__).parent / "person_detection_preview.jpg"
    r.save(filename=str(out_path))
    print(f"\n박스 그려진 미리보기 저장: {out_path}")
    print(
        "\n실제 행사장에 쓰려면: 카메라 픽셀 좌표 -> 행사장(x,y) 좌표로 바꿔주는\n"
        "'캘리브레이션'이 카메라 설치 위치마다 한 번 필요합니다 (지금은 안 되어 있음).\n"
        "그게 있어야 이 좌표들이 로도의 구역별 카운트(FieldLog)에 그대로 들어갈 수 있습니다."
    )


if __name__ == "__main__":
    main()
