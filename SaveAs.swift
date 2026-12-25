import AppKit
import Darwin

// Return only the user's destination. The transfer helper publishes without replacing.
guard CommandLine.arguments.count >= 2 else { exit(2) }

final class Guard: NSObject, NSOpenSavePanelDelegate {
    static func exists(_ path: String) -> Bool {
        var info = stat()
        return lstat(path, &info) == 0
    }

    func panel(_ sender: Any, validate url: URL) throws {
        if Self.exists(url.path) {
            if let save = sender as? NSSavePanel {
                save.message = "文件已存在，未覆盖。请换一个名称或位置。"
            }
            throw NSError(domain: "StudioSaveAs", code: 1,
                          userInfo: [NSLocalizedDescriptionKey: "文件已存在，未覆盖。请换一个名称或位置。"])
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let watcher = Timer(timeInterval: 2.0, repeats: true) { _ in
    if getppid() == 1 { exit(0) }
}
RunLoop.main.add(watcher, forMode: .common)
let delegate = Guard()
let dialog = NSSavePanel()
dialog.delegate = delegate
dialog.title = "另存到本地"
dialog.message = "保存远端原文件。已有同名文件时请换一个名称。"
dialog.prompt = "保存"
dialog.nameFieldStringValue = CommandLine.arguments[1]
dialog.isExtensionHidden = false
dialog.canCreateDirectories = true
dialog.level = .floating
app.activate(ignoringOtherApps: true)
while dialog.runModal() == .OK, let url = dialog.url {
    if !Guard.exists(url.path) {
        let data = try JSONEncoder().encode(url.path)
        try FileHandle.standardOutput.write(contentsOf: data)
        break
    }
    dialog.message = "文件已存在，未覆盖。请换一个名称或位置。"
}
