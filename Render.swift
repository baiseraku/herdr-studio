import AppKit
import PDFKit
import QuickLookThumbnailing
import CryptoKit
import ImageIO
import UniformTypeIdentifiers
import Darwin

let args = CommandLine.arguments
guard args.count >= 4 else { exit(1) }
let source = URL(fileURLWithPath: args[1]).resolvingSymlinksInPath()
let folder = URL(fileURLWithPath: args[2], isDirectory: true)
let requested = Int(args[3]) ?? 1
var st = stat()
guard stat(source.path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG else { exit(1) }
let renderVersion = "v2"
let stamp = "\(renderVersion)|\(source.path)|\(st.st_dev)|\(st.st_ino)|\(st.st_size)|\(st.st_mtimespec.tv_sec).\(st.st_mtimespec.tv_nsec)|\(st.st_ctimespec.tv_sec).\(st.st_ctimespec.tv_nsec)|\(requested)"
let key = SHA256.hash(data: Data(stamp.utf8)).map { String(format: "%02x", $0) }.joined()
let fm = FileManager.default
try fm.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
let output = folder.appendingPathComponent(key + ".png")
let meta = folder.appendingPathComponent(key + ".meta")
let isPDF = source.pathExtension.lowercased() == "pdf"
var pages = 1

func cachedImageSize(at url: URL) -> (Int, Int)? {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
          let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.intValue,
          let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.intValue,
          w > 0, h > 0 else { return nil }
    return (w, h)
}

if fm.fileExists(atPath: output.path), let (w, h) = cachedImageSize(at: output) {
    var cachedPages = 1
    var valid = true
    if isPDF {
        if let text = try? String(contentsOf: meta, encoding: .utf8),
           let count = Int(text.trimmingCharacters(in: .whitespacesAndNewlines)), count > 0 {
            cachedPages = count
        } else if let doc = PDFDocument(url: source), doc.pageCount > 0 {
            cachedPages = doc.pageCount
            try? "\(cachedPages)".write(to: meta, atomically: true, encoding: .utf8)
        } else {
            valid = false
        }
    }
    if valid {
        utimes(output.path, nil)
        if isPDF { utimes(meta.path, nil) }
        print("\(key).png \(cachedPages) \(w) \(h)")
        fflush(stdout)
        exit(0)
    }
}

@Sendable func pruneCacheIfNeeded() {
    let marker = folder.appendingPathComponent(".cleanup")
    if let lastClean = try? marker.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
       lastClean.timeIntervalSinceNow > -3600 {
        return
    }
    try? Data().write(to: marker, options: .atomic)
    do {
        let files = try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])
        for file in files where (file.pathExtension == "png" || file.pathExtension == "meta")
                && file != output && file != meta {
            if let date = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
               date.timeIntervalSinceNow < -86400 { try? fm.removeItem(at: file) }
        }
    } catch {}
}

func saveCGImage(_ cgImage: CGImage) -> Never {
    guard cgImage.width > 0, cgImage.height > 0 else { exit(2) }
    let temp = folder.appendingPathComponent(".\(key)-\(UUID().uuidString).png")
    guard let dest = CGImageDestinationCreateWithURL(temp as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        exit(2)
    }
    CGImageDestinationAddImage(dest, cgImage, nil)
    guard CGImageDestinationFinalize(dest) else {
        try? fm.removeItem(at: temp)
        exit(2)
    }
    guard rename(temp.path, output.path) == 0 else {
        try? fm.removeItem(at: temp)
        exit(3)
    }
    if isPDF {
        try? "\(pages)".write(to: meta, atomically: true, encoding: .utf8)
    }
    print("\(key).png \(pages) \(cgImage.width) \(cgImage.height)")
    fflush(stdout)
    pruneCacheIfNeeded()
    exit(0)
}

let size = NSSize(width: 1600, height: 2000)
if isPDF {
    guard let doc = PDFDocument(url: source), doc.pageCount > 0 else { exit(4) }
    pages = doc.pageCount
    guard let page = doc.page(at: min(pages, max(1, requested)) - 1) else { exit(5) }
    let box = page.bounds(for: .cropBox)
    let rotated = (page.rotation == 90 || page.rotation == 270)
    let pageW = rotated ? box.height : box.width
    let pageH = rotated ? box.width : box.height
    if pageW > 0, pageH > 0 {
        let scale = min(size.width / pageW, size.height / pageH)
        let w = max(1, Int((pageW * scale).rounded()))
        let h = max(1, Int((pageH * scale).rounded()))
        let space = CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB()
        let bitmapInfo = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        if let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                               space: space, bitmapInfo: bitmapInfo) {
            ctx.setFillColor(CGColor(gray: 1, alpha: 1))
            ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
            ctx.scaleBy(x: CGFloat(w) / pageW, y: CGFloat(h) / pageH)
            ctx.concatenate(page.transform(for: .cropBox))
            page.draw(with: .cropBox, to: ctx)
            if let img = ctx.makeImage() { saveCGImage(img) }
        }
    }
    guard let fallback = page.thumbnail(of: size, for: .cropBox)
        .cgImage(forProposedRect: nil, context: nil, hints: nil) else { exit(2) }
    saveCGImage(fallback)
}
if let src = CGImageSourceCreateWithURL(source as CFURL, nil),
   let bitmap = CGImageSourceCreateThumbnailAtIndex(src, 0, [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: 2000] as CFDictionary) {
    saveCGImage(bitmap)
}
let request = QLThumbnailGenerator.Request(fileAt: source, size: size, scale: 1, representationTypes: .thumbnail)
QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { result, _ in
    DispatchQueue.main.async {
        guard let result = result else { exit(6) }
        saveCGImage(result.cgImage)
    }
}
DispatchQueue.main.asyncAfter(deadline: .now() + 10) { exit(6) }
RunLoop.main.run()
