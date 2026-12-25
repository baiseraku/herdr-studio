import AppKit

final class PreviewAnnotationOverlay: NSView, NSTextFieldDelegate {
    private enum Operation {
        case draw, sizeNewNumber, moveNumber, resizeNumber
    }

    private struct Gesture {
        let page: Int
        let start: CGPoint
        let original: PreviewAnnotation
        let operation: Operation
        let initialDistance: CGFloat
        var mark: PreviewAnnotation
    }

    private struct TextInput {
        let field: NSTextField
        let page: Int
        let origin: CGPoint
        let color: PreviewAnnotationColor
    }

    let draft: PreviewAnnotationDraft
    var onChange: (() -> Void)?
    var pageAt: (CGPoint) -> Int? = { _ in 0 }
    var contentRectForPage: (Int) -> CGRect = { _ in .zero }
    var clipForPage: ((Int) -> CGRect)?
    var onScroll: ((NSEvent) -> Void)?
    var onMagnify: ((NSEvent) -> Void)?
    private var gesture: Gesture?
    private var textInput: TextInput?
    private var selectedNumber: UUID?
    private var cachedImage: CGImage?
    private var cachedBounds: CGRect = .zero
    private var cachedScale: CGFloat = 0
    private var cachedExcludedID: UUID?
    private var cachedSelectedNumber: UUID?
    private var cachedNumberTool = false
    private var cacheDirty = true

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    var isEditingText: Bool { textInput != nil }
    var hasPendingText: Bool { !inputValue.isEmpty }

    init(draft: PreviewAnnotationDraft) {
        self.draft = draft
        super.init(frame: .zero)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }

    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .crosshair) }

    func geometryChanged() {
        if let input = textInput { placeTextField(input) }
        cacheDirty = true
        needsDisplay = true
    }

    func refresh() {
        cacheDirty = true
        needsDisplay = true
        onChange?()
    }

    func cancelGesture() {
        guard gesture != nil else { return }
        gesture = nil
        needsDisplay = true
    }

    override func layout() {
        super.layout()
        geometryChanged()
    }

    private func drawCommitted(to context: CGContext, dirtyRect: CGRect, excludedID: UUID?) {
        for (page, marks) in draft.pages {
            let rect = contentRectForPage(page)
            let clip = clipForPage?(page) ?? rect
            guard !rect.isEmpty, clip.intersects(dirtyRect) else { continue }
            context.saveGState()
            context.clip(to: clip)
            for mark in marks where mark.id != excludedID {
                PreviewAnnotationDrawing.draw(mark, in: rect, to: context,
                                              selected: draft.tool == .number && selectedNumber == mark.id)
            }
            context.restoreGState()
        }
    }

    private func updateCache(scale: CGFloat, excludedID: UUID?) {
        cachedBounds = bounds
        cachedScale = scale
        cachedExcludedID = excludedID
        cachedSelectedNumber = selectedNumber
        cachedNumberTool = (draft.tool == .number)
        cacheDirty = false
        guard !draft.pages.isEmpty else {
            cachedImage = nil
            return
        }
        let w = Int(ceil(bounds.width * scale))
        let h = Int(ceil(bounds.height * scale))
        guard w > 0, h > 0, w <= 8192, h <= 8192, w * h <= 16_777_216 else {
            cachedImage = nil
            return
        }
        let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        guard let offscreen = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                        bytesPerRow: 0, space: space, bitmapInfo: bitmapInfo) else {
            cachedImage = nil
            return
        }
        offscreen.translateBy(x: 0, y: CGFloat(h))
        offscreen.scaleBy(x: scale, y: -scale)
        offscreen.translateBy(x: -bounds.minX, y: -bounds.minY)
        drawCommitted(to: offscreen, dirtyRect: bounds, excludedID: excludedID)
        cachedImage = offscreen.makeImage()
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let context = NSGraphicsContext.current?.cgContext else { return }
        let excludedID: UUID? = switch gesture?.operation {
        case .moveNumber, .resizeNumber: gesture?.mark.id
        default: nil
        }
        let scale = window?.backingScaleFactor ?? 2
        if cacheDirty || cachedBounds != bounds || cachedScale != scale ||
           cachedExcludedID != excludedID || cachedSelectedNumber != selectedNumber ||
           cachedNumberTool != (draft.tool == .number) {
            updateCache(scale: scale, excludedID: excludedID)
        }
        if let image = cachedImage {
            let dest = CGRect(x: bounds.minX, y: bounds.minY,
                              width: CGFloat(image.width) / cachedScale,
                              height: CGFloat(image.height) / cachedScale)
            context.saveGState()
            context.translateBy(x: 0, y: dest.minY + dest.maxY)
            context.scaleBy(x: 1, y: -1)
            context.draw(image, in: dest)
            context.restoreGState()
        } else if !draft.pages.isEmpty {
            drawCommitted(to: context, dirtyRect: dirtyRect, excludedID: excludedID)
        }
        if let gesture {
            let rect = contentRectForPage(gesture.page)
            let clip = clipForPage?(gesture.page) ?? rect
            if !rect.isEmpty && clip.intersects(dirtyRect) {
                context.saveGState()
                context.clip(to: clip)
                PreviewAnnotationDrawing.draw(gesture.mark, in: rect, to: context,
                                              selected: draft.tool == .number && selectedNumber == gesture.mark.id)
                context.restoreGState()
            }
        }
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        if isEditingText {
            finishText()
            return
        }
        window?.makeFirstResponder(self)
        guard let page = pageAt(point) else { selectedNumber = nil; refresh(); return }
        let rect = contentRectForPage(page)
        guard !rect.isEmpty, rect.contains(point) else { return }
        let start = PreviewAnnotationDrawing.unitPoint(point, in: rect)

        if draft.tool == .text {
            beginText(on: page, at: start)
            return
        }

        if draft.tool == .number, let hit = numberHit(at: point, page: page, rect: rect) {
            selectedNumber = hit.mark.id
            startGesture(hit.mark, page: page, start: start,
                         operation: hit.resize ? .resizeNumber : .moveNumber, distance: hit.distance)
        } else {
            let mark = PreviewAnnotation(color: draft.color, shape: shape(from: start, to: start))
            selectedNumber = draft.tool == .number ? mark.id : nil
            startGesture(mark, page: page, start: start, operation: draft.tool == .number ? .sizeNewNumber : .draw)
        }
        refresh()
    }

    private func startGesture(_ mark: PreviewAnnotation, page: Int, start: CGPoint,
                              operation: Operation, distance: CGFloat = 0) {
        gesture = Gesture(page: page, start: start, original: mark, operation: operation,
                          initialDistance: distance, mark: mark)
    }

    override func mouseDragged(with event: NSEvent) {
        updateGesture(at: convert(event.locationInWindow, from: nil), final: false)
    }

    override func mouseUp(with event: NSEvent) {
        updateGesture(at: convert(event.locationInWindow, from: nil), final: true)
        guard let current = gesture else { return }
        gesture = nil
        let shouldSave: Bool
        switch current.mark.shape {
        case let .oval(start, end), let .rectangle(start, end), let .arrow(start, end):
            shouldSave = start != end
        default: shouldSave = true
        }
        if shouldSave { draft.put(current.mark, on: current.page) }
        refresh()
    }

    private func updateGesture(at point: CGPoint, final: Bool = false) {
        guard var current = gesture else { return }
        let rect = contentRectForPage(current.page)
        guard !rect.isEmpty else { return }
        let unit = PreviewAnnotationDrawing.unitPoint(point, in: rect)
        let shortSide = min(rect.width, rect.height)
        let start = PreviewAnnotationDrawing.point(current.start, in: rect)
        let distance = hypot(point.x - start.x, point.y - start.y)
        switch current.operation {
        case .draw:
            if case .pen(var points) = current.mark.shape {
                if let last = points.last {
                    let prev = PreviewAnnotationDrawing.point(last, in: rect)
                    let next = PreviewAnnotationDrawing.point(unit, in: rect)
                    if final ? (last != unit) : (hypot(next.x - prev.x, next.y - prev.y) >= 1.5) {
                        points.append(unit)
                    }
                } else {
                    points.append(unit)
                }
                current.mark.shape = .pen(points)
            } else {
                current.mark.shape = shape(from: current.start, to: unit)
            }
        case .sizeNewNumber:
            current.mark.resizeNumber(to: distance < 3 ? PreviewAnnotation.defaultRadius : distance / shortSide)
        case .moveNumber:
            if case let .number(_, center, _) = current.original.shape {
                current.mark.moveNumber(to: CGPoint(x: center.x + (point.x - start.x) / rect.width,
                                                    y: center.y + (point.y - start.y) / rect.height))
            }
        case .resizeNumber:
            if case let .number(_, center, radius) = current.original.shape {
                let origin = PreviewAnnotationDrawing.point(center, in: rect)
                let next = hypot(point.x - origin.x, point.y - origin.y)
                current.mark.resizeNumber(to: radius + (next - current.initialDistance) / shortSide)
            }
        }
        gesture = current
        needsDisplay = true
    }

    private func shape(from start: CGPoint, to end: CGPoint) -> PreviewAnnotation.Shape {
        switch draft.tool {
        case .oval: .oval(start, end)
        case .rectangle: .rectangle(start, end)
        case .arrow: .arrow(start, end)
        case .pen: .pen([start])
        case .number: .number(draft.nextNumber, center: start, radius: PreviewAnnotation.defaultRadius)
        case .text: .text("", origin: start)
        }
    }

    private func numberHit(at point: CGPoint, page: Int, rect: CGRect)
    -> (mark: PreviewAnnotation, resize: Bool, distance: CGFloat)? {
        let numbers = (draft.pages[page] ?? []).reversed()
        for mark in numbers {
            guard mark.id == selectedNumber, case let .number(_, center, radius) = mark.shape else { continue }
            let origin = PreviewAnnotationDrawing.point(center, in: rect)
            let size = radius * min(rect.width, rect.height)
            let grip = PreviewAnnotationDrawing.handle(center: origin, radius: size)
            if hypot(point.x - grip.x, point.y - grip.y) <= 6 {
                return (mark, true, hypot(point.x - origin.x, point.y - origin.y))
            }
        }
        for mark in numbers {
            guard case let .number(_, center, radius) = mark.shape else { continue }
            let origin = PreviewAnnotationDrawing.point(center, in: rect)
            let size = radius * min(rect.width, rect.height)
            let distance = hypot(point.x - origin.x, point.y - origin.y)
            let nearEdge = abs(distance - size) <= min(5, size * 0.23)
            if distance <= size || (mark.id == selectedNumber && nearEdge) {
                return (mark, nearEdge, distance)
            }
        }
        return nil
    }

    override func scrollWheel(with event: NSEvent) { onScroll?(event); geometryChanged() }
    override func magnify(with event: NSEvent) { onMagnify?(event); geometryChanged() }

    private func beginText(on page: Int, at origin: CGPoint) {
        let field = NSTextField(string: "")
        field.font = .systemFont(ofSize: 13, weight: .semibold)
        field.isBezeled = true
        field.bezelStyle = .roundedBezel
        field.placeholderString = "输入标注"
        field.setAccessibilityLabel("输入标注")
        field.delegate = self
        field.cell?.usesSingleLineMode = true
        let input = TextInput(field: field, page: page, origin: origin, color: draft.color)
        textInput = input
        addSubview(field)
        placeTextField(input)
        if textInput != nil { window?.makeFirstResponder(field) }
    }

    private func placeTextField(_ input: TextInput) {
        let rect = contentRectForPage(input.page)
        let visible = (clipForPage?(input.page) ?? rect).intersection(bounds)
        guard visible.width >= 30, visible.height >= 24 else {
            finishText()
            return
        }
        let point = PreviewAnnotationDrawing.point(input.origin, in: rect)
        let width = min(180, visible.width - 4)
        input.field.frame = CGRect(x: max(visible.minX + 2, min(point.x, visible.maxX - width - 2)),
                                   y: max(visible.minY, min(point.y, visible.maxY - 24)),
                                   width: width, height: 24)
    }

    private var inputValue: String {
        guard let input = textInput else { return "" }
        let text = input.field.currentEditor()?.string ?? input.field.stringValue
        return String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(72))
    }

    func finishText(commit: Bool = true) {
        cancelGesture()
        guard let input = textInput else { return }
        let value = inputValue
        textInput = nil
        if input.field.currentEditor() != nil { window?.makeFirstResponder(self) }
        input.field.removeFromSuperview()
        if commit && !value.isEmpty {
            draft.put(.init(color: input.color, shape: .text(value, origin: input.origin)), on: input.page)
        }
        refresh()
    }

    func controlTextDidChange(_ notification: Notification) { onChange?() }
    func controlTextDidEndEditing(_ notification: Notification) { finishText() }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        if selector == #selector(NSResponder.insertNewline(_:)) { finishText(); return true }
        if selector == #selector(NSResponder.cancelOperation(_:)) { finishText(commit: false); return true }
        return false
    }
}
