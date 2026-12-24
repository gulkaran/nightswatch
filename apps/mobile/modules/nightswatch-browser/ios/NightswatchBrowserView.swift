import ExpoModulesCore
import UIKit
import WebKit

private let frameReadyHandlerName = "nwFrameReady"
private let frameReadyScript = """
(() => {
  try {
    if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(frameReadyHandlerName)) {
      window.webkit.messageHandlers.\(frameReadyHandlerName).postMessage({
        url: String(location.href || ""),
        isMainFrame: window.top === window
      });
    }
  } catch (_) {}
})();
"""

private final class WeakScriptMessageProxy: NSObject, WKScriptMessageHandler {
  weak var target: NightswatchBrowserView?

  init(target: NightswatchBrowserView) {
    self.target = target
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    target?.handleScriptMessage(message)
  }
}

public final class NightswatchBrowserView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  let onNavigationChange = EventDispatcher()
  let onLoadError = EventDispatcher()

  private var webView: WKWebView?
  private var messageProxy: WeakScriptMessageProxy?
  private var observations: [NSKeyValueObservation] = []
  private var trackedFrames: [String: WKFrameInfo] = [:]
  private var pendingUrl: String?
  private var driverScript: String = ""
  private var installedDriverHash: Int = 0

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  deinit {
    observations.removeAll()
    webView?.configuration.userContentController.removeScriptMessageHandler(forName: frameReadyHandlerName)
    webView?.navigationDelegate = nil
    webView?.uiDelegate = nil
  }

  func setDriverScript(_ script: String) {
    let hash = script.hashValue
    if hash == installedDriverHash && webView != nil {
      return
    }
    driverScript = script
    installedDriverHash = hash
    rebuildWebViewIfNeeded(force: true)
  }

  func setInitialUrl(_ urlString: String) {
    if pendingUrl == urlString && webView != nil {
      return
    }
    pendingUrl = urlString
    rebuildWebViewIfNeeded(force: false)
    loadUrl(urlString)
  }

  private func rebuildWebViewIfNeeded(force: Bool) {
    if webView != nil && !force {
      return
    }
    if let existing = webView {
      observations.removeAll()
      existing.configuration.userContentController.removeScriptMessageHandler(forName: frameReadyHandlerName)
      existing.navigationDelegate = nil
      existing.uiDelegate = nil
      existing.removeFromSuperview()
      webView = nil
      trackedFrames.removeAll()
    }

    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.allowsInlineMediaPlayback = true
    let controller = WKUserContentController()
    let proxy = WeakScriptMessageProxy(target: self)
    messageProxy = proxy
    controller.add(proxy, name: frameReadyHandlerName)

    if !driverScript.isEmpty {
      let driverUserScript = WKUserScript(
        source: driverScript,
        injectionTime: .atDocumentEnd,
        forMainFrameOnly: false
      )
      controller.addUserScript(driverUserScript)
    }
    let readyUserScript = WKUserScript(
      source: frameReadyScript,
      injectionTime: .atDocumentEnd,
      forMainFrameOnly: false
    )
    controller.addUserScript(readyUserScript)
    config.userContentController = controller

    let view = WKWebView(frame: bounds, configuration: config)
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.allowsBackForwardNavigationGestures = true
    view.navigationDelegate = self
    view.uiDelegate = self
    if #available(iOS 16.4, *) {
      view.isInspectable = true
    }
    addSubview(view)
    webView = view
    observations = [
      view.observe(\.url, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.emitNavState() }
      },
      view.observe(\.title, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.emitNavState() }
      },
      view.observe(\.canGoBack, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.emitNavState() }
      },
      view.observe(\.canGoForward, options: [.new]) { [weak self] _, _ in
        DispatchQueue.main.async { self?.emitNavState() }
      },
    ]

    if let target = pendingUrl, !target.isEmpty {
      loadUrl(target)
    }
  }

  func loadUrl(_ raw: String) {
    guard let url = URL(string: raw),
          let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https" else {
      return
    }
    pendingUrl = url.absoluteString
    rebuildWebViewIfNeeded(force: false)
    trackedFrames.removeAll()
    webView?.load(URLRequest(url: url))
  }

  func goBack() {
    if webView?.canGoBack == true {
      webView?.goBack()
    }
  }

  func goForward() {
    if webView?.canGoForward == true {
      webView?.goForward()
    }
  }

  func reload() {
    webView?.reload()
  }

  func handleScriptMessage(_ message: WKScriptMessage) {
    guard message.name == frameReadyHandlerName else { return }
    let frame = message.frameInfo
    let url = frame.request.url?.absoluteString ?? ""
    if !url.isEmpty {
      trackedFrames[frameKey(for: frame)] = frame
    }
  }

  private func frameKey(for frame: WKFrameInfo) -> String {
    let url = frame.request.url?.absoluteString ?? "about:blank"
    return "\(frame.isMainFrame ? "main" : "sub"):\(url)"
  }

  func runInFrames(
    functionBody: String,
    argsJson: String,
    includeCrossOrigin: Bool,
    completion: @escaping ([String]) -> Void
  ) {
    DispatchQueue.main.async { [weak self] in
      guard let self, let webView = self.webView else {
        completion([])
        return
      }
      let topOrigin = webView.url.flatMap { Self.origin(of: $0) }
      var candidateFrames: [WKFrameInfo?] = [nil]
      for frame in self.trackedFrames.values {
        if frame.isMainFrame { continue }
        guard let url = frame.request.url,
              let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else {
          continue
        }
        if includeCrossOrigin || Self.origin(of: url) == topOrigin {
          candidateFrames.append(frame)
        }
      }

      let group = DispatchGroup()
      var results = Array<String?>(repeating: nil, count: candidateFrames.count)

      for (index, frame) in candidateFrames.enumerated() {
        group.enter()
        let evalBlock: (Result<Any, Error>) -> Void = { result in
          if case .success(let value) = result, let text = value as? String {
            results[index] = text
          }
          group.leave()
        }
        if let frame {
          webView.callAsyncJavaScript(
            functionBody,
            arguments: ["payload": argsJson],
            in: frame,
            in: .page,
            completionHandler: evalBlock
          )
        } else {
          webView.callAsyncJavaScript(
            functionBody,
            arguments: ["payload": argsJson],
            in: nil,
            in: .page,
            completionHandler: evalBlock
          )
        }
      }

      group.notify(queue: .main) {
        completion(results.compactMap { $0 })
      }
    }
  }

  private static func origin(of url: URL) -> String? {
    guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else {
      return nil
    }
    if let port = url.port {
      return "\(scheme)://\(host):\(port)"
    }
    return "\(scheme)://\(host)"
  }

  private func emitNavState(loading: Bool? = nil) {
    guard let webView else { return }
    onNavigationChange([
      "url": webView.url?.absoluteString ?? pendingUrl ?? "",
      "title": webView.title ?? "",
      "loading": loading ?? webView.isLoading,
      "canGoBack": webView.canGoBack,
      "canGoForward": webView.canGoForward,
    ])
  }

  // MARK: - WKNavigationDelegate

  public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    trackedFrames.removeAll()
    emitNavState(loading: true)
  }

  public func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    emitNavState(loading: true)
  }

  public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    emitNavState(loading: false)
  }

  public func webView(
    _ webView: WKWebView,
    didFail navigation: WKNavigation!,
    withError error: Error
  ) {
    let nsError = error as NSError
    if nsError.code == NSURLErrorCancelled { return }
    emitNavState(loading: false)
    onLoadError(["message": error.localizedDescription])
  }

  public func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    let nsError = error as NSError
    if nsError.code == NSURLErrorCancelled { return }
    emitNavState(loading: false)
    onLoadError(["message": error.localizedDescription])
  }

  public func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url,
          let scheme = url.scheme?.lowercased() else {
      decisionHandler(.allow)
      return
    }
    if scheme == "http" || scheme == "https" || scheme == "about" || scheme == "blob" || scheme == "data" {
      decisionHandler(.allow)
      return
    }
    if scheme == "mailto" || scheme == "tel" {
      UIApplication.shared.open(url)
    }
    decisionHandler(.cancel)
  }

  // MARK: - WKUIDelegate

  public func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if navigationAction.targetFrame == nil, let url = navigationAction.request.url {
      webView.load(URLRequest(url: url))
    }
    return nil
  }
}
