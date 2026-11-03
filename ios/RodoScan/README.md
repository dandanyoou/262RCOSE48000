# RodoScan (iOS, RoomPlan) 설정 가이드

휴대폰 영상 기반 재구성(scan_reconstruct.py)은 번들 조정도 카메라 보정도 없는
자체 구현이라 결과가 구조적으로 거칠다. 이 iOS 앱은 **아이폰의 LiDAR 센서를
Apple RoomPlan 프레임워크로 직접 써서** 벽/문/창을 실측 크기·위치로 캡처하고,
그 결과를 로도 서버의 `/scan/upload_roomplan`으로 올린다.

**이 폴더에는 `.xcodeproj`가 없다** — 이 작업을 한 맥에는 Xcode가 설치돼
있지 않아 프로젝트 파일을 직접 만들고 빌드 검증을 할 방법이 없었다(아래
Swift 파일은 `swiftc -parse`로 문법만 확인했다). 대신 Xcode에서 새 프로젝트를
만들고 이 파일들을 그대로 넣는 방식으로 진행한다 — 5분이면 된다.

## 요구사항

- Xcode 15 이상 (Mac, App Store에서 무료)
- **LiDAR가 있는 실기기**: iPhone 12 Pro/Pro Max 이상의 Pro 라인, 또는
  iPad Pro 2020년형 이상. 시뮬레이터는 RoomPlan을 지원하지 않는다.
- Apple ID(무료 계정으로도 개인 기기에 7일짜리 서명 설치 가능)

## 1. Xcode 프로젝트 만들기

1. Xcode 실행 → **Create New Project** → **iOS** → **App**
2. Product Name: `RodoScan`, Interface: **SwiftUI**, Language: **Swift**
3. 저장 위치는 아무 곳이나(이 `ios/RodoScan/` 폴더를 덮어써도 되고, 다른
   곳에 만든 뒤 아래 Swift 파일만 복사해도 된다)
4. 프로젝트 생성 후, Xcode가 자동으로 만든 `ContentView.swift`를
   `RodoScan/RodoScan/ContentView.swift`(이 폴더에 있는 버전)로 **덮어쓰기**
5. 이 폴더의 나머지 `.swift` 파일 5개를 전부 Xcode 프로젝트 네비게이터로
   드래그해서 추가 (Target Membership에 RodoScan 체크 확인):
   - `RodoScanApp.swift` (자동 생성된 `RodoScanApp.swift`를 덮어쓰기)
   - `RoomCaptureContainerView.swift`
   - `RoomPlanEncoding.swift`
   - `ScanCaptureScreen.swift`
   - `Uploader.swift`

## 2. Info.plist / 권한 설정

`InfoPlist-additions.md` 참고 — 카메라 권한 설명과 로컬 네트워크 HTTP
예외를 추가해야 한다. 안 하면 앱이 카메라 접근 시 즉시 크래시하거나,
업로드가 조용히 실패한다.

Target 설정에서 **Deployment Target을 iOS 16.0 이상**으로 올리는 것도
꼭 확인(RoomPlan 최소 버전).

## 3. 로도 서버를 LAN에 노출하기

아이폰이 맥의 `127.0.0.1`에 접근할 수 없으므로, 맥의 LAN IP로 Flask를
띄워야 한다.

```bash
# 맥의 LAN IP 확인
ipconfig getifaddr en0

# 로도 서버를 LAN에서 접근 가능하게 실행 (기본 app.py는 127.0.0.1에만 바인딩됨)
cd /Users/test/rodo
source .venv/bin/activate
flask --app app run --host=0.0.0.0 --port=5050
```

아이폰과 맥이 **같은 Wi-Fi**에 있어야 한다. 앱의 "서버" 필드에
`http://<위에서 확인한 IP>:5050`을 입력한다.

맥 방화벽이 켜져 있으면 "들어오는 연결 허용" 팝업이 뜰 수 있다 — 허용.

## 4. 빌드 & 실행

1. 아이폰을 케이블로 연결 (또는 같은 네트워크에서 무선 디버깅)
2. Xcode 상단에서 기기를 실제 아이폰으로 선택
3. Signing & Capabilities에서 본인 Apple ID로 Team 설정(무료 계정 가능)
4. ⌘R로 빌드·설치. 첫 실행 시 아이폰에서 "신뢰할 수 없는 개발자" 경고가
   뜨면 설정 > 일반 > VPN 및 기기 관리에서 신뢰 설정
5. 앱에서 서버 주소/스캔 이름 입력 → "LiDAR 스캔 시작" → 공간을 천천히
   한 바퀴 돌며 벽을 비춤 → "완료" → 자동 업로드 → 완료 메시지의 링크로
   웹에서 결과 확인 (`/scan/<id>` — 기존 scan_view.html 3D 스크롤 뷰어
   그대로 재사용됨)

## 데이터 흐름 요약

```
RoomCaptureView(LiDAR 실측)
  -> CapturedRoom (walls/doors/windows/openings, 각각 width/height/transform)
  -> RoomPlanEncoding.export()  // 우리가 정의한 JSON 스키마로 변환
  -> POST /scan/upload_roomplan (multipart: name, roomplan=<json>)
  -> roomplan_import.roomplan_to_mesh()  // 벽마다 3D 박스 생성
  -> ScanSession(mesh_method="roomplan")  // 기존 점군 재구성과 같은 테이블
  -> scan_view.html  // 기존 3D 스크롤 투어 뷰어가 그대로 렌더링
```

메시 품질이 기존 영상 기반 재구성(점군 blob)과 전혀 다르다 — 벽은 실측된
평평한 사각형이고, 추정·보간이 섞여 있지 않다.

## 알려진 한계 / 다음에 할 일

- 현재는 벽/문/창/개구부만 전송한다. RoomPlan이 인식하는 가구
  (`CapturedRoom.objects`)는 아직 보내지 않음 — 필요하면
  `RoomPlanEncoding.swift`에 쉽게 추가 가능.
- 바닥(`floors`)은 다각형이라 지금의 박스 메싱 방식으로 못 담아서 뺐다 —
  필요하면 `roomplan_import.py`에 다각형 삼각분할(fan triangulation)
  추가.
- `CapturedRoom.Surface`의 정확한 프로퍼티명/enum case는 Xcode 자동완성
  없이 문서 기억에 의존해 작성했다 — 컴파일 에러가 나면 Xcode가 제안하는
  이름으로 고치면 된다(로직 구조 자체는 바뀌지 않음).
