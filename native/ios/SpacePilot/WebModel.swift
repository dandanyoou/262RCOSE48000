import SwiftUI
import WebKit
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

enum WebPhase: Equatable {
    case loading
    case ready
    case failed(String)
}

/// 웹 앱을 담는 WKWebView와 그 상태.
final class WebModel: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    @Published var phase: WebPhase = .loading
    let webView: WKWebView
    let home: URL

    override init() {
        // 주소는 Info.plist의 SPServerURL에서 읽는다. 실행 인자 `-SPServerURL <주소>`로 바꿔 볼 수 있다.
        let text = UserDefaults.standard.string(forKey: "SPServerURL")
            ?? (Bundle.main.object(forInfoDictionaryKey: "SPServerURL") as? String)
            ?? "http://localhost:5080/static/spacepilot/index.html?app=1#/buyer"
        home = URL(string: text) ?? URL(string: "http://localhost:5080/")!

        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "SpacePilotApp/1.0" // 웹 앱이 이 이름을 보고 앱 화면(설치 버튼 숨김, 노치 여백)으로 바꾼다
        #if os(iOS)
        config.allowsInlineMediaPlayback = true              // 투어·회전 영상을 전체 화면으로 띄우지 않고 그 자리에서 넘긴다
        config.mediaTypesRequiringUserActionForPlayback = []
        #endif
        webView = WKWebView(frame: .zero, configuration: config)
        super.init()

        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false   // 지도를 옆으로 끄는 동작과 겹치지 않게
        #if os(iOS)
        webView.isOpaque = false
        webView.backgroundColor = .clear
        webView.scrollView.contentInsetAdjustmentBehavior = .never // 노치·홈 막대 여백은 웹 쪽 CSS가 맡는다
        webView.scrollView.bounces = false
        #endif
        load()
    }

    func load() {
        phase = .loading
        webView.load(URLRequest(url: home, cachePolicy: .useProtocolCachePolicy, timeoutInterval: 20))
    }

    private func openOutside(_ url: URL) {
        #if canImport(UIKit)
        UIApplication.shared.open(url)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    private func fail(_ error: Error) {
        let e = error as NSError
        if e.domain == NSURLErrorDomain && e.code == NSURLErrorCancelled { return } // 화면을 넘기다 취소된 요청
        phase = .failed(e.code == NSURLErrorNotConnectedToInternet ? "인터넷 연결을 확인해 주세요." : e.localizedDescription)
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { phase = .ready }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { fail(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { load() } // 메모리 부족으로 화면이 내려가면 다시 연다

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme?.lowercased() else { decisionHandler(.allow); return }
        // 전화·메일·지도 앱 같은 링크와, 사용자가 누른 다른 사이트 링크는 앱 밖에서 연다
        let web = scheme == "http" || scheme == "https"
        let outside = web && action.navigationType == .linkActivated && url.host != home.host
        if (!web && scheme != "about" && scheme != "blob" && scheme != "data") || outside {
            openOutside(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    // MARK: WKUIDelegate

    // target="_blank" 링크: 새 창을 만들지 않고 같은 사이트면 이 화면에서, 아니면 앱 밖에서 연다
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if url.host == home.host { webView.load(action.request) } else { openOutside(url) }
        }
        return nil
    }

    #if canImport(UIKit)
    private var presenter: UIViewController? {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
        var top = scene?.windows.first(where: \.isKeyWindow)?.rootViewController
        while let next = top?.presentedViewController { top = next }
        return top
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard let presenter else { completionHandler(); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler() })
        presenter.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard let presenter else { completionHandler(false); return }
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) })
        presenter.present(alert, animated: true)
    }
    #endif
}

#if canImport(UIKit)
struct WebScreen: UIViewRepresentable {
    let model: WebModel
    func makeUIView(context: Context) -> WKWebView { model.webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#else
// macOS에서 코드 검사를 할 때 쓰는 같은 화면
struct WebScreen: NSViewRepresentable {
    let model: WebModel
    func makeNSView(context: Context) -> WKWebView { model.webView }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#endif
