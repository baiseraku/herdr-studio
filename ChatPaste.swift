// Keep local clipboard images private. Never read the clipboard before a paste.
import AppKit
import ImageIO

func savePaste(_ pasteboard: NSPasteboard, root: URL) throws -> URL? {
    guard let data = pasteboard.data(forType: .png) ?? pasteboard.data(forType: .tiff) else { return nil }
    let limit = 20 * 1024 * 1024
    guard data.count <= 128 * 1024 * 1024,
          let source = CGImageSourceCreateWithData(data as CFData, nil),
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let width = info[kCGImagePropertyPixelWidth] as? Int,
          let height = info[kCGImagePropertyPixelHeight] as? Int,
          width > 0, height > 0, width <= 40_000_000 / height else { exit(4) }
    guard let cg = CGImageSourceCreateImageAtIndex(source, 0, nil),
          let png = NSBitmapImageRep(cgImage: cg).representation(using: .png, properties: [:]),
          png.count <= limit else { exit(4) }
    let fm = FileManager.default
    let dir = root.appendingPathComponent("herdr-studio-paste", isDirectory: true)
    try fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let attrs = try fm.attributesOfItem(atPath: dir.path)
    guard attrs[.type] as? FileAttributeType == .typeDirectory,
          attrs[.ownerAccountID] as? UInt32 == getuid(),
          attrs[.posixPermissions] as? Int == 0o700 else { exit(1) }
    for url in try fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: [.creationDateKey])
        where url.pathExtension == "png" && UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil {
        if let date = try? url.resourceValues(forKeys: [.creationDateKey]).creationDate,
           date.timeIntervalSinceNow < -86400 { try? fm.removeItem(at: url) }
    }
    let url = dir.appendingPathComponent(UUID().uuidString + ".png")
    try png.write(to: url, options: .withoutOverwriting)
    return url
}

umask(0o077)
do {
    guard let url = try savePaste(.general, root: FileManager.default.temporaryDirectory) else { exit(2) }
    print(url.path)
} catch { exit(1) }
