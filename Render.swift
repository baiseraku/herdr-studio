import AppKit
import PDFKit
import QuickLookThumbnailing
import CryptoKit

let args = CommandLine.arguments
let source = URL(fileURLWithPath: args[1])
let folder = URL(fileURLWithPath: args[2], isDirectory: true)
let requested = Int(args[3]) ?? 1
let info = try source.resourceValues(forKeys: [.contentModificationDateKey,.fileSizeKey,.isRegularFileKey])
guard info.isRegularFile == true else { exit(1) }
let stamp = "\(source.path)|\(info.contentModificationDate!.timeIntervalSince1970)|\(info.fileSize ?? 0)|\(requested)"
let key = SHA256.hash(data: Data(stamp.utf8)).map { String(format: "%02x", $0) }.joined()
let fm = FileManager.default
try fm.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
let output = folder.appendingPathComponent(key + ".png")
var pages = 1
func save(_ picture: NSImage) {
    guard let data = picture.tiffRepresentation, let rep = NSBitmapImageRep(data: data),
          let png = rep.representation(using: .png, properties: [:]) else { exit(2) }
    do {
        try png.write(to: output, options: .atomic)
        print("\(key).png \(pages) \(rep.pixelsWide) \(rep.pixelsHigh)")
        let files = try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])
        for file in files where file.pathExtension == "png" && file != output {
            if let date = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
               date.timeIntervalSinceNow < -86400 { try? fm.removeItem(at: file) }
        }
        exit(0)
    } catch { exit(3) }
}
let size = NSSize(width: 1600, height: 2000)
if source.pathExtension.lowercased() == "pdf" {
    guard let doc = PDFDocument(url: source), doc.pageCount > 0 else { exit(4) }
    pages = doc.pageCount
    guard let page = doc.page(at: min(pages, max(1, requested)) - 1) else { exit(5) }
    save(page.thumbnail(of: size, for: .cropBox))
}
if let src = CGImageSourceCreateWithURL(source as CFURL, nil),
   let bitmap = CGImageSourceCreateThumbnailAtIndex(src, 0, [
    kCGImageSourceCreateThumbnailFromImageAlways: true,
    kCGImageSourceCreateThumbnailWithTransform: true,
    kCGImageSourceThumbnailMaxPixelSize: 2000] as CFDictionary) {
    save(NSImage(cgImage: bitmap, size: .zero))
}
let request = QLThumbnailGenerator.Request(fileAt: source, size: size, scale: 1, representationTypes: .thumbnail)
QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { result, _ in
    guard let result = result else { exit(6) }
    save(result.nsImage)
}
RunLoop.main.run()
