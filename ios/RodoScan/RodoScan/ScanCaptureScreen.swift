import RoomPlan
import SwiftUI

struct ScanCaptureScreen: View {
    let scanName: String
    let serverBaseURL: String
    let onDone: (String, Bool) -> Void

    @StateObject private var bridge = RoomCaptureBridge()
    @State private var isUploading = false

    var body: some View {
        ZStack {
            RoomCaptureRepresentable(bridge: bridge) { result in
                switch result {
                case .success(let room):
                    upload(room: room)
                case .failure(let error):
                    onDone("스캔 처리 실패: \(error.localizedDescription)", true)
                }
            }
            .ignoresSafeArea()

            VStack {
                Spacer()
                if isUploading {
                    ProgressView("서버로 전송 중...")
                        .padding()
                        .background(.ultraThinMaterial)
                        .cornerRadius(12)
                        .padding(.bottom, 40)
                } else {
                    Button("완료") {
                        bridge.stop()
                    }
                    .buttonStyle(.borderedProminent)
                    .padding(.bottom, 40)
                }
            }
        }
    }

    private func upload(room: CapturedRoom) {
        isUploading = true
        let jsonData = RoomPlanEncoding.export(room)
        RoomPlanUploader.upload(serverBaseURL: serverBaseURL, name: scanName, roomJSON: jsonData) { result in
            switch result {
            case .success(let success):
                onDone(
                    "업로드 완료(scan #\(success.scanId)) — 웹에서 확인하세요: \(serverBaseURL)\(success.redirectPath)",
                    false
                )
            case .failure(let error):
                onDone("업로드 실패: \(error.localizedDescription)", true)
            }
        }
    }
}
