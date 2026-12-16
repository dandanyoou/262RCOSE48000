import SwiftUI

// SpacePilot iOS 앱. 화면은 서버에 올린 웹 앱을 그대로 쓰고,
// 앱은 그 위에 시작 화면·연결 실패 화면·바깥 링크 처리 같은 기기 쪽 일을 맡는다.
@main
struct SpacePilotApp: App {
    var body: some Scene {
        WindowGroup { RootView() }
    }
}

struct RootView: View {
    @StateObject private var model = WebModel()
    private let paper = Color(red: 0.961, green: 0.953, blue: 0.937) // 웹 앱 바탕색 #f5f3ef

    var body: some View {
        ZStack {
            paper.ignoresSafeArea()
            WebScreen(model: model)
                .ignoresSafeArea()
                .opacity(model.phase == .ready ? 1 : 0)
            switch model.phase {
            case .loading: LoadingView()
            case .failed(let reason): ErrorView(reason: reason, address: model.home.host ?? "", retry: model.load)
            case .ready: EmptyView()
            }
        }
        .animation(.easeOut(duration: 0.25), value: model.phase)
    }
}

struct LoadingView: View {
    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "cube")
                .font(.system(size: 40, weight: .regular))
                .foregroundStyle(Color(red: 0.306, green: 0.357, blue: 0.776))
            Text("SpacePilot").font(.headline)
            ProgressView()
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("SpacePilot을 여는 중")
    }
}

struct ErrorView: View {
    let reason: String
    let address: String
    let retry: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "wifi.slash").font(.system(size: 34)).foregroundStyle(.secondary)
            Text("서버에 연결하지 못했어요").font(.headline)
            Text(reason).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            if !address.isEmpty {
                Text(address).font(.footnote.monospaced()).foregroundStyle(.secondary)
            }
            Button("다시 시도", action: retry).buttonStyle(.borderedProminent).padding(.top, 6)
        }
        .padding(32)
    }
}
