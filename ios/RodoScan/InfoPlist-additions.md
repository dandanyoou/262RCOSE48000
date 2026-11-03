# Info.plist에 추가할 키

Xcode에서 새 프로젝트를 만들면 Info.plist가 자동 생성된다(또는 최신
템플릿은 Info.plist 없이 Target > Info 탭에서 직접 키를 추가한다). 아래
두 가지를 반드시 추가해야 한다.

## 1. 카메라 권한 (필수 — 없으면 ARKit/RoomPlan이 즉시 크래시)

| Key | Type | Value |
|---|---|---|
| `NSCameraUsageDescription` | String | `공간을 스캔하려면 카메라와 LiDAR 센서 접근이 필요합니다.` |

## 2. 로컬 네트워크(개발 서버) 접근 허용

맥에서 돌아가는 Flask 개발 서버는 HTTPS가 아니라 평범한 HTTP다. iOS 기본
App Transport Security는 평문 HTTP 요청을 막으므로, 로컬 테스트 중에만
아래 예외를 추가한다 — **앱스토어에 낼 때는 반드시 제거하거나 특정
도메인으로 좁혀야 한다.**

Info.plist(XML) 직접 편집 시:

```xml
<key>NSAppTransportSecurity</key>
<dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
</dict>
```

`NSAllowsLocalNetworking`은 192.168.x.x / 10.x.x.x 같은 사설 LAN 주소로
가는 HTTP 요청만 허용하고 공인 인터넷으로는 여전히 HTTPS를 요구한다 —
`NSAllowsArbitraryLoads`보다 안전한 선택.

같은 이유로 iOS 14+는 로컬 네트워크 스캔 시 권한 팝업을 띄울 수 있다 —
"로컬 네트워크" 권한 요청이 뜨면 허용해야 업로드가 된다. 원한다면
`NSLocalNetworkUsageDescription`도 추가:

| Key | Type | Value |
|---|---|---|
| `NSLocalNetworkUsageDescription` | String | `같은 Wi-Fi의 로도 서버로 스캔 결과를 업로드합니다.` |

## 3. 배포 타깃 / 기기 요구사항

- iOS Deployment Target: **16.0 이상** (RoomPlan 최소 버전)
- Xcode 프로젝트 생성 시 "iOS" 플랫폼의 **App** 템플릿, 인터페이스는
  **SwiftUI**, 언어는 **Swift** 선택
- 시뮬레이터에서는 RoomCaptureView가 아예 동작하지 않는다 — 실기기 전용
