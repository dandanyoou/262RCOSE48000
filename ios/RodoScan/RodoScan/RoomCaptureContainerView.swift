import RoomPlan
import SwiftUI

/// SwiftUI와 UIKit 기반 RoomCaptureView 사이를 잇는 다리. "완료" 버튼은 SwiftUI
/// 쪽에 있고 세션은 UIKit 컨트롤러가 들고 있어서, stop() 호출을 전달할 통로가
/// 필요하다.
final class RoomCaptureBridge: ObservableObject {
    fileprivate var stopHandler: (() -> Void)?

    func stop() {
        stopHandler?()
    }
}

struct RoomCaptureRepresentable: UIViewControllerRepresentable {
    let bridge: RoomCaptureBridge
    let onFinished: (Result<CapturedRoom, Error>) -> Void

    func makeUIViewController(context: Context) -> RoomCaptureHostingController {
        let controller = RoomCaptureHostingController(onFinished: onFinished)
        bridge.stopHandler = { [weak controller] in controller?.stopSession() }
        return controller
    }

    func updateUIViewController(_ uiViewController: RoomCaptureHostingController, context: Context) {}
}

/// RoomPlan의 표준 사용 패턴: RoomCaptureView가 라이브 AR 프리뷰 + 코칭 UI를
/// 자체적으로 그려준다 — 우리는 세션 시작/종료와 결과 콜백만 관리하면 된다.
///
/// 주의: RoomCaptureView/RoomCaptureSession은 LiDAR가 있는 실기기에서만
/// 동작한다(시뮬레이터 불가). 이 파일은 Xcode 없이 작성해서 컴파일 확인을
/// 못 했다 — CapturedRoom.Surface의 정확한 프로퍼티명이 설치된 SDK 버전과
/// 다르면 Xcode 자동완성으로 맞춰 고쳐야 한다.
final class RoomCaptureHostingController: UIViewController, RoomCaptureViewDelegate {
    private var roomCaptureView: RoomCaptureView!
    private let onFinished: (Result<CapturedRoom, Error>) -> Void

    init(onFinished: @escaping (Result<CapturedRoom, Error>) -> Void) {
        self.onFinished = onFinished
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) not supported")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        roomCaptureView = RoomCaptureView(frame: view.bounds)
        roomCaptureView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        roomCaptureView.delegate = self
        view.addSubview(roomCaptureView)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        let config = RoomCaptureSession.Configuration()
        roomCaptureView.captureSession.run(configuration: config)
    }

    func stopSession() {
        roomCaptureView.captureSession.stop()
    }

    // RoomPlan이 세션 종료 직후 결과를 다듬어도 되는지 묻는다 — true로 두면
    // Apple 기본 "처리 중..." 화면을 보여주고 다듬어진 CapturedRoom으로 콜백한다.
    func captureView(shouldPresent roomDataForProcessing: CapturedRoomData, error: Error?) -> Bool {
        true
    }

    func captureView(didPresent processedResult: CapturedRoom, error: Error?) {
        if let error {
            onFinished(.failure(error))
        } else {
            onFinished(.success(processedResult))
        }
    }
}
