import AppKit
import WebKit

// A borderless companion, positioned relative to Herdr's visible content.
struct Slot: Decodable {
    let capture: String?
    let id: String
    let path: String
    let revision: Int
    // All positions and dimensions are already in macOS window points.
    let x, y, width, height, viewportWidth, viewportHeight: CGFloat
    let hostX, hostY: CGFloat
    let visible: Bool
}

final class Panel: NSWindow {
    override var canBecomeKey: Bool { true }
}

final class Preview: NSObject, WKNavigationDelegate {
    let state: URL
    let token: String
    let panel = Panel(contentRect: NSRect(x: 0, y: 0, width: 480, height: 480),
                      styleMask: [.borderless], backing: .buffered, defer: false)
    let web: WKWebView
    var last: Slot?
    var hostID: Int?
    var allowedDir: URL?
    var currentURL: URL?
    var scroll = NSPoint.zero
    var misses = 0
    var captured: String?
    var activateToken: NSObjectProtocol?

    init(state: URL, token: String) {
        self.state = state
        self.token = token
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        super.init()
        panel.contentView = web
        panel.isReleasedWhenClosed = false
        panel.hasShadow = false
        panel.collectionBehavior = [.fullScreenAuxiliary, .transient, .ignoresCycle]
        web.navigationDelegate = self
        activateToken = NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            guard let self,
                  let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                  app.bundleIdentifier == "dev.herdr.app",
                  self.panel.isVisible, let number = self.hostID else { return }
            self.panel.order(.above, relativeTo: number)
        }
    }

    deinit {
        if let token = activateToken {
            NSWorkspace.shared.notificationCenter.removeObserver(token)
        }
    }

    func locate(_ slot: Slot) -> (Int, NSRect)? {
        let hosts = NSRunningApplication.runningApplications(withBundleIdentifier: "dev.herdr.app")
            .filter { !$0.isHidden }
        let pids = Set(hosts.map(\.processIdentifier))
        guard !pids.isEmpty, let screen = NSScreen.screens.first,
              let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], 0)
                as? [[String: Any]] else { return nil }
        var matches: [(Int,NSRect)] = []
        for w in windows {
            guard let pid = w["kCGWindowOwnerPID"] as? Int32, pids.contains(pid),
                  w["kCGWindowLayer"] as? Int == 0 else { continue }
            guard let b = w["kCGWindowBounds"] as? [String: CGFloat],
                  let x = b["X"], let y = b["Y"], let width = b["Width"], let height = b["Height"],
                  let number = w["kCGWindowNumber"] as? Int,
                  abs(width-slot.viewportWidth) < 6, abs(height-slot.viewportHeight) < 6 else { continue }
            guard abs(x-slot.hostX)<6, abs(y-slot.hostY)<6 else { continue }
            matches.append((number, NSRect(x: x+slot.x, y: screen.frame.maxY-y-slot.y-slot.height,
                                   width: slot.width, height: slot.height)))
        }
        if let pinned=hostID { return matches.first { $0.0 == pinned } }
        return matches.count == 1 ? matches.first : nil
    }

    func tick() {
        guard let bytes = try? Data(contentsOf: state),
              let slot = try? JSONDecoder().decode(Slot.self, from: bytes), slot.id == token,
              let modified = try? state.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
              modified.timeIntervalSinceNow > -6 else {
            panel.orderOut(nil)
            misses += 1
            if misses > 3 { exit(0) }
            return
        }
        misses = 0
        guard slot.visible, let (number, rect) = locate(slot) else {
            if panel.isVisible { panel.orderOut(nil) }
            return
        }
        if panel.frame != rect { panel.setFrame(rect, display: true) }
        if !panel.isVisible || hostID != number {
            panel.order(.above, relativeTo: number)
            hostID = number
        }
        if let id = slot.capture, id != captured, !id.isEmpty, id.allSatisfy({ $0.isASCII && $0.isNumber }),
           last?.path == slot.path, last?.revision == slot.revision, !web.isLoading {
            captured = id
            let output = state.deletingLastPathComponent().appendingPathComponent("mark-\(id).png")
            let stateURL = state
            web.takeSnapshot(with: nil) { image, _ in
                guard let currentBytes = try? Data(contentsOf: stateURL),
                      let current = try? JSONDecoder().decode(Slot.self, from: currentBytes),
                      current.capture == id,
                      let data = image?.tiffRepresentation,
                      let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
                else { return }
                try? png.write(to: output, options: .atomic)
            }
        }
        if last?.path != slot.path || last?.revision != slot.revision {
            let same = last?.path == slot.path
            last = slot
            let url = URL(fileURLWithPath: slot.path).resolvingSymlinksInPath().standardizedFileURL
            let regular = (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
            guard regular, ["html","htm"].contains(url.pathExtension.lowercased()) else { exit(2) }
            let dir = url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
            allowedDir = dir
            currentURL = url
            let load = { [weak self] in
                guard let self, self.last?.path == slot.path, self.last?.revision == slot.revision else { return }
                self.web.loadFileURL(url, allowingReadAccessTo: dir)
            }
            scroll = .zero
            if same {
                web.evaluateJavaScript("[scrollX,scrollY]") { [weak self] result, _ in
                    if let xy = result as? [CGFloat], xy.count == 2 {
                        self?.scroll = NSPoint(x: xy[0], y: xy[1])
                    }
                    load()
                }
            } else { load() }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let target = scroll
        scroll = .zero
        if target != .zero {
            webView.evaluateJavaScript("window.scrollTo(\(target.x),\(target.y))")
        }
        if CommandLine.arguments.contains("--verify") {
            webView.evaluateJavaScript("[document.title, getComputedStyle(document.body).backgroundColor, document.querySelector('canvas')?.width || 0].join('|')") { value, _ in
                print(value ?? "no result")
                fflush(stdout)
            }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame != nil else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == true {
            guard url.isFileURL, let dir = allowedDir else {
                decisionHandler(.cancel)
                return
            }
            let resolved = url.resolvingSymlinksInPath().standardizedFileURL
            let prefix = dir.path.hasSuffix("/") ? dir.path : dir.path + "/"
            let inside = resolved == currentURL || resolved.path == dir.path || resolved.path.hasPrefix(prefix)
            let isHTML = ["html", "htm"].contains(resolved.pathExtension.lowercased())
            decisionHandler(inside && isHTML ? .allow : .cancel)
        } else {
            decisionHandler(["file","about","data","blob"].contains(url.scheme?.lowercased() ?? "") ? .allow : .cancel)
        }
    }
}

guard CommandLine.arguments.count >= 3 else { exit(2) }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let preview = Preview(state: URL(fileURLWithPath: CommandLine.arguments[1]), token: CommandLine.arguments[2])
let timer = Timer(timeInterval: 0.10, repeats: true) { _ in preview.tick() }
RunLoop.main.add(timer, forMode: .common)
app.run()
