import AppKit

// Return only the user's destination. The transfer helper publishes without replacing.
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let dialog = NSSavePanel()
dialog.title = "另存到本地"
dialog.message = "保存远端原文件。已有同名文件时请换一个名称。"
dialog.prompt = "保存"
dialog.nameFieldStringValue = CommandLine.arguments[1]
dialog.isExtensionHidden = false
dialog.canCreateDirectories = true
dialog.level = .floating
app.activate(ignoringOtherApps: true)
while dialog.runModal() == .OK, let url = dialog.url {
    if !FileManager.default.fileExists(atPath: url.path) {
        let data = try JSONEncoder().encode(url.path)
        FileHandle.standardOutput.write(data)
        break
    }
    dialog.message = "文件已存在，未覆盖。请换一个名称或位置。"
}
