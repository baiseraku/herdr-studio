import AppKit
import WebKit
import ImageIO
import UniformTypeIdentifiers
import Darwin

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
    var fileMisses = 0
    var captured: String?
    var activateToken: NSObjectProtocol?
    var pendingLoad = false
    var activeNavigation: WKNavigation?
    var navigationGeneration: UInt64 = 0
    var activeGeneration: UInt64 = 0
    var loadedGeneration: UInt64 = 0
    var terminateReloads = 0
    private struct StateStat: Equatable {
        let ino: UInt64
        let size: Int64
        let sec: Int
        let nsec: Int
    }
    private var lastStat: StateStat?
    private var lastBytes: Data?
    private var cachedSlot: Slot?
    private var locateSkip = 0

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

    private func recordMiss() {
        panel.orderOut(nil)
        misses += 1
        if misses > 3 { exit(0) }
    }

    func tick() {
        var st = stat()
        guard stat(state.path, &st) == 0 else {
            recordMiss()
            return
        }
        let modified = Double(st.st_mtimespec.tv_sec) + Double(st.st_mtimespec.tv_nsec) / 1e9
        guard Date().timeIntervalSince1970 - modified < 6 else {
            recordMiss()
            return
        }
        let curStat = StateStat(ino: st.st_ino, size: st.st_size,
                                sec: st.st_mtimespec.tv_sec, nsec: st.st_mtimespec.tv_nsec)
        var stateChanged = false
        if curStat != lastStat || cachedSlot == nil {
            guard let bytes = try? Data(contentsOf: state) else {
                recordMiss()
                return
            }
            lastStat = curStat
            if bytes != lastBytes || cachedSlot == nil {
                guard let decoded = try? JSONDecoder().decode(Slot.self, from: bytes),
                      decoded.id == token else {
                    lastStat = nil
                    cachedSlot = nil
                    lastBytes = nil
                    recordMiss()
                    return
                }
                lastBytes = bytes
                cachedSlot = decoded
                stateChanged = true
            }
        }
        guard let slot = cachedSlot else {
            recordMiss()
            return
        }
        misses = 0
        guard slot.visible else {
            if panel.isVisible { panel.orderOut(nil) }
            locateSkip = 0
            return
        }
        if stateChanged || !panel.isVisible || hostID == nil || locateSkip >= 4 {
            locateSkip = 0
            guard let (number, rect) = locate(slot) else {
                if panel.isVisible { panel.orderOut(nil) }
                return
            }
            if panel.frame != rect { panel.setFrame(rect, display: true) }
            if !panel.isVisible || hostID != number {
                panel.order(.above, relativeTo: number)
                hostID = number
            }
        } else {
            locateSkip += 1
        }
        if let id = slot.capture, id != captured, !id.isEmpty, id.allSatisfy({ $0.isASCII && $0.isNumber }),
           loadedGeneration == navigationGeneration, navigationGeneration > 0,
           !pendingLoad, !web.isLoading,
           last?.path == slot.path, last?.revision == slot.revision {
            captured = id
            let snapGen = navigationGeneration
            let snapPath = slot.path
            let snapRevision = slot.revision
            let output = state.deletingLastPathComponent().appendingPathComponent("mark-\(id).png")
            let stateURL = state
            web.takeSnapshot(with: nil) { [weak self] image, _ in
                guard let self,
                      self.navigationGeneration == snapGen,
                      self.loadedGeneration == snapGen,
                      self.last?.path == snapPath,
                      self.last?.revision == snapRevision,
                      let cgImage = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return }
                DispatchQueue.global(qos: .userInitiated).async {
                    guard let currentBytes = try? Data(contentsOf: stateURL),
                          let current = try? JSONDecoder().decode(Slot.self, from: currentBytes),
                          current.capture == id,
                          current.path == snapPath,
                          current.revision == snapRevision else { return }
                    let temp = output.deletingLastPathComponent()
                        .appendingPathComponent(".mark-\(id)-\(UUID().uuidString).png")
                    guard let dest = CGImageDestinationCreateWithURL(
                        temp as CFURL, UTType.png.identifier as CFString, 1, nil) else { return }
                    CGImageDestinationAddImage(dest, cgImage, nil)
                    guard CGImageDestinationFinalize(dest),
                          rename(temp.path, output.path) == 0 else {
                        try? FileManager.default.removeItem(at: temp)
                        return
                    }
                }
            }
        }
        if last?.path != slot.path || last?.revision != slot.revision {
            let url = URL(fileURLWithPath: slot.path).resolvingSymlinksInPath().standardizedFileURL
            guard ["html", "htm"].contains(url.pathExtension.lowercased()) else { exit(2) }
            let regular = (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
            guard regular else {
                fileMisses += 1
                if fileMisses > 5 { exit(2) }
                return
            }
            fileMisses = 0
            let same = last?.path == slot.path
            last = slot
            let dir = url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL
            allowedDir = dir
            currentURL = url
            pendingLoad = true
            activeNavigation = nil
            navigationGeneration &+= 1
            let gen = navigationGeneration
            activeGeneration = gen
            terminateReloads = 0
            let load = { [weak self] in
                guard let self, self.activeGeneration == gen,
                      self.last?.path == slot.path, self.last?.revision == slot.revision else { return }
                self.activeNavigation = self.web.loadFileURL(url, allowingReadAccessTo: dir)
            }
            scroll = .zero
            if same {
                web.evaluateJavaScript("[scrollX,scrollY]") { [weak self] result, _ in
                    guard let self, self.activeGeneration == gen,
                          self.last?.path == slot.path, self.last?.revision == slot.revision else { return }
                    if let xy = result as? [CGFloat], xy.count == 2, xy[0].isFinite, xy[1].isFinite {
                        self.scroll = NSPoint(x: xy[0], y: xy[1])
                    }
                    load()
                }
            } else { load() }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let navigation, let active = activeNavigation, navigation === active else { return }
        activeNavigation = nil
        pendingLoad = false
        terminateReloads = 0
        let gen = activeGeneration
        let target = scroll
        scroll = .zero
        if target != .zero {
            webView.evaluateJavaScript("window.scrollTo(\(target.x),\(target.y)); true") { [weak self] _, error in
                guard let self, error == nil, self.activeGeneration == gen,
                      self.navigationGeneration == gen else { return }
                self.loadedGeneration = gen
            }
        } else {
            loadedGeneration = gen
        }
        if CommandLine.arguments.contains("--verify") {
            webView.evaluateJavaScript("[document.title, getComputedStyle(document.body).backgroundColor, document.querySelector('canvas')?.width || 0].join('|')") { value, _ in
                print(value ?? "no result")
                fflush(stdout)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard let navigation, let active = activeNavigation, navigation === active else { return }
        activeNavigation = nil
        pendingLoad = false
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard let navigation, let active = activeNavigation, navigation === active else { return }
        activeNavigation = nil
        pendingLoad = false
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        activeNavigation = nil
        navigationGeneration &+= 1
        activeGeneration = navigationGeneration
        guard let url = currentURL, let dir = allowedDir, terminateReloads < 3 else {
            pendingLoad = false
            return
        }
        terminateReloads += 1
        pendingLoad = true
        activeNavigation = webView.loadFileURL(url, allowingReadAccessTo: dir)
    }

    private func isAllowedFile(_ url: URL) -> Bool {
        guard url.isFileURL, let dir = allowedDir else { return false }
        let resolved = url.resolvingSymlinksInPath().standardizedFileURL
        let prefix = dir.path.hasSuffix("/") ? dir.path : dir.path + "/"
        return resolved == currentURL || resolved.path == dir.path || resolved.path.hasPrefix(prefix)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, action.targetFrame != nil else {
            decisionHandler(.cancel)
            return
        }
        if action.targetFrame?.isMainFrame == true {
            let resolved = url.resolvingSymlinksInPath().standardizedFileURL
            let isHTML = ["html", "htm"].contains(resolved.pathExtension.lowercased())
            decisionHandler(isAllowedFile(url) && isHTML ? .allow : .cancel)
        } else {
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "file" {
                decisionHandler(isAllowedFile(url) ? .allow : .cancel)
            } else {
                decisionHandler(["about", "data", "blob"].contains(scheme) ? .allow : .cancel)
            }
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
