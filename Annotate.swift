import AppKit
import AVFoundation

// Ferret's drawing models use a small part of its application theme.
enum Theme {
    static func hex(_ rgb: Int) -> NSColor {
        NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}

func flatten(_ image: CGImage, _ marks: [PreviewAnnotation]) -> CGImage? {
    let w = image.width, h = image.height
    let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                              bytesPerRow: 0, space: space,
                              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    let rect = CGRect(x: 0, y: 0, width: w, height: h)
    ctx.draw(image, in: rect)
    ctx.translateBy(x: 0, y: CGFloat(h))
    ctx.scaleBy(x: 1, y: -1)
    for mark in marks { PreviewAnnotationDrawing.draw(mark, in: rect, to: ctx) }
    return ctx.makeImage()
}

// Publish concrete formats before the helper exits. No file promise or export shelf.
func copyImage(_ image: CGImage, to board: NSPasteboard) -> Bool {
    let rep = NSBitmapImageRep(cgImage: image)
    guard let png = rep.representation(using: .png, properties: [:]),
          let tiff = rep.tiffRepresentation else { return false }
    let item = NSPasteboardItem()
    item.setData(png, forType: .png)
    item.setData(tiff, forType: .tiff)
    board.clearContents()
    return board.writeObjects([item])
}

final class MarkWindow: NSWindow {
    let layerView = PreviewAnnotationOverlay(draft: PreviewAnnotationDraft())
    let bitmap: CGImage
    let bar = NSStackView()
    let canvas = NSImageView()
    var draft: PreviewAnnotationDraft { layerView.draft }

    init(_ image: CGImage, title caption: String) {
        bitmap = image
        let screen = NSScreen.main?.visibleFrame.size ?? CGSize(width: 960,height: 720)
        let rect = CGRect(x: 0, y: 0, width: min(960,screen.width * 0.88),
                          height: min(760,screen.height * 0.85))
        super.init(contentRect: rect, styleMask: [.titled,.closable,.resizable], backing: .buffered, defer: false)
        title = caption
        isReleasedWhenClosed = false
        contentMinSize = NSSize(width: 690, height: 280)
        bar.spacing = 10
        bar.orientation = .horizontal
        let tools = PreviewAnnotationTool.allCases
        let picker = NSSegmentedControl(images: tools.map {
            NSImage(systemSymbolName: $0.presentation.symbol, accessibilityDescription: $0.presentation.label) ?? NSImage()
        }, trackingMode: .selectOne, target: self, action: #selector(tool(_:)))
        picker.selectedSegment = 0
        for (i,item) in tools.enumerated() { picker.setToolTip(item.presentation.label, forSegment: i) }
        bar.addArrangedSubview(picker)
        let colors = PreviewAnnotationColor.allCases
        let palette = NSSegmentedControl(images: colors.map { color in
            NSImage(size: NSSize(width: 16,height: 16), flipped: false) { r in
                color.swatch.setFill()
                NSBezierPath(ovalIn: r.insetBy(dx: 1,dy: 1)).fill()
                return true
            }
        }, trackingMode: .selectOne, target: self, action: #selector(color(_:)))
        palette.selectedSegment = 0
        for (i,item) in colors.enumerated() { palette.setToolTip(item.label, forSegment: i) }
        bar.addArrangedSubview(palette)
        for (i,pair) in [("arrow.uturn.backward","撤销"),("arrow.uturn.forward","重做"),("eraser","清空")].enumerated() {
            let b = NSButton(image: NSImage(systemSymbolName: pair.0,accessibilityDescription: pair.1) ?? NSImage(),
                             target: self, action: #selector(history(_:)))
            b.tag = i
            b.toolTip = pair.1
            if i < 2 {
                b.keyEquivalent = "z"
                b.keyEquivalentModifierMask = i == 0 ? [.command] : [.command,.shift]
            }
            bar.addArrangedSubview(b)
        }
        let cancel = NSButton(title: "取消", target: self, action: #selector(close))
        cancel.keyEquivalent = "\u{1b}"
        bar.addArrangedSubview(cancel)
        let send = NSButton(title: "发送", target: self, action: #selector(commit))
        send.keyEquivalent = "\r"
        send.keyEquivalentModifierMask = [.command]
        send.toolTip = "复制标注图片并粘贴至原终端输入框（⌘↩）"
        send.bezelColor = .controlAccentColor
        send.isEnabled = false
        layerView.onChange = { [weak self, weak send] in
            guard let self else { return }
            send?.isEnabled = !self.draft.pages.isEmpty || self.layerView.hasPendingText
        }
        bar.addArrangedSubview(send)
        canvas.image = NSImage(cgImage: image,size: .zero)
        canvas.imageScaling = .scaleAxesIndependently
        let container = NSView()
        contentView = container
        for v in [bar,canvas,layerView] { container.addSubview(v) }
        layerView.contentRectForPage = { [weak self] _ in self?.layerView.bounds ?? .zero }
        layerView.pageAt = { [weak self] p in self?.layerView.bounds.contains(p) == true ? 0 : nil }
        arrange()
        NotificationCenter.default.addObserver(self, selector: #selector(arrange), name: NSWindow.didResizeNotification, object: self)
        center()
    }

    @objc func arrange() {
        guard let bounds = contentView?.bounds else { return }
        let size = bar.fittingSize
        bar.frame = CGRect(x: (bounds.width-size.width)/2, y: bounds.height-size.height-12,
                           width: size.width,height: size.height)
        let area = CGRect(x: 12, y: 12, width: bounds.width-24,height: bar.frame.minY-24)
        let frame = AVMakeRect(aspectRatio: CGSize(width: bitmap.width,height: bitmap.height), insideRect: area)
        canvas.frame = frame
        layerView.frame = frame
        layerView.geometryChanged()
    }

    @objc func tool(_ sender: NSSegmentedControl) {
        layerView.cancelGesture()
        layerView.finishText()
        draft.tool = PreviewAnnotationTool.allCases[sender.selectedSegment]
        layerView.refresh()
        makeFirstResponder(layerView)
    }
    @objc func color(_ sender: NSSegmentedControl) {
        layerView.cancelGesture()
        layerView.finishText()
        draft.color = PreviewAnnotationColor.allCases[sender.selectedSegment]
    }
    @objc func history(_ sender: NSButton) {
        layerView.cancelGesture()
        layerView.finishText()
        switch sender.tag { case 0: draft.undo(); case 1: draft.redo(); default: draft.clear() }
        layerView.refresh()
    }
    @objc func commit() {
        layerView.cancelGesture()
        layerView.finishText()
        guard let marks = draft.pages[0], !marks.isEmpty else { NSSound.beep(); return }
        guard let result = flatten(bitmap, marks) else { exit(2) }
        guard copyImage(result, to: .general) else { exit(3) }
        print("send")
        exit(0)
    }
    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if layerView.isEditingText,
           event.keyCode == 53 || event.charactersIgnoringModifiers == "\u{1b}" {
            layerView.finishText(commit: false)
            return true
        }
        if firstResponder is NSTextView,
           event.modifierFlags.intersection(.deviceIndependentFlagsMask).contains(.command),
           let key = event.charactersIgnoringModifiers?.lowercased(),
           ["z", "c", "v", "x", "a"].contains(key) {
            if NSApp.mainMenu?.performKeyEquivalent(with: event) == true { return true }
            return false
        }
        return super.performKeyEquivalent(with: event)
    }

    override func close() { exit(0) }
}

private func installEditMenu() -> NSMenu {
    let mainMenu = NSMenu()
    let editItem = NSMenuItem()
    let editMenu = NSMenu(title: "编辑")
    editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    editMenu.addItem(.separator())
    editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "复制", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editItem.submenu = editMenu
    mainMenu.addItem(editItem)
    return mainMenu
}

@main enum Annotate {
    static func main() {
        let args = CommandLine.arguments
        guard (args.count == 3 || args.count == 9),
              let data = try? Data(contentsOf: URL(fileURLWithPath: args[1])),
              var image = NSBitmapImageRep(data: data)?.cgImage else { exit(1) }
        let input = URL(fileURLWithPath: args[1])
        let appHome = URL(fileURLWithPath: args[0]).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        if input.deletingLastPathComponent().standardizedFileURL.path == appHome.appendingPathComponent("data").standardizedFileURL.path,
           input.lastPathComponent.range(of: #"^mark-[0-9]+\.png$"#, options: .regularExpression) != nil {
            try? FileManager.default.removeItem(at: input)
        }
        if args.count == 9 {
            let values = args.dropFirst(3).compactMap { Double($0).map { CGFloat($0) } }
            guard values.count == 6, values.allSatisfy(\.isFinite),
                  values[2] > 0, values[3] > 0, values[4] > 0, values[5] > 0 else { exit(1) }
            let sx = CGFloat(image.width)/values[4], sy = CGFloat(image.height)/values[5]
            let rect = CGRect(x: values[0]*sx,y: values[1]*sy,width: values[2]*sx,height: values[3]*sy)
            guard let crop = image.cropping(to: rect) else { exit(1) }
            image = crop
        }
        let app = NSApplication.shared
        app.setActivationPolicy(.accessory)
        app.mainMenu = installEditMenu()
        let watcher = Timer(timeInterval: 2.0, repeats: true) { _ in
            if getppid() == 1 || NSRunningApplication.runningApplications(withBundleIdentifier: "dev.herdr.app").isEmpty {
                exit(0)
            }
        }
        RunLoop.main.add(watcher, forMode: .common)
        let window = MarkWindow(image,title: args[2])
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(window.layerView)
        app.activate(ignoringOtherApps: true)
        app.run()
    }
}
