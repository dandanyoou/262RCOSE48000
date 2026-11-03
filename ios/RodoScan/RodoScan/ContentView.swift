import SwiftUI

struct ContentView: View {
    @AppStorage("rodoServerBaseURL") private var serverBaseURL: String = "http://192.168.0.10:5050"
    @State private var scanName: String = ""
    @State private var isScanning = false
    @State private var resultMessage: String?
    @State private var resultIsError = false

    private var canStart: Bool {
        !scanName.trimmingCharacters(in: .whitespaces).isEmpty
            && !serverBaseURL.trimmingCharacters(in: .whitespaces).isEmpty
    }

    var body: some View {
        NavigationView {
            Form {
                Section("서버") {
                    TextField("http://<맥의 LAN IP>:5050", text: $serverBaseURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .disableAutocorrection(true)
                }
                Section("이 스캔의 이름") {
                    TextField("예: 전시장 A홀", text: $scanName)
                }
                Section {
                    Button("LiDAR 스캔 시작") {
                        resultMessage = nil
                        isScanning = true
                    }
                    .disabled(!canStart)
                }
                if let resultMessage {
                    Section {
                        Text(resultMessage)
                            .foregroundColor(resultIsError ? .red : .green)
                    }
                }
                Section {
                    Text("iPhone 12 Pro 이상 / iPad Pro(2020+)처럼 LiDAR가 있는 기기에서만 동작합니다. 시뮬레이터는 지원하지 않습니다.")
                        .font(.footnote)
                        .foregroundColor(.secondary)
                }
            }
            .navigationTitle("로도 스캔")
        }
        .fullScreenCover(isPresented: $isScanning) {
            ScanCaptureScreen(
                scanName: scanName,
                serverBaseURL: serverBaseURL,
                onDone: { message, isError in
                    resultMessage = message
                    resultIsError = isError
                    isScanning = false
                }
            )
        }
    }
}
