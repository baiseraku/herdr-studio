import AppKit
import IOKit.ps

// The interactive helper and all lid / display monitoring run as the current user.
let files = FileManager.default
let folder = files.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches/Herdr/StudioLid")
let note = folder.appendingPathComponent("state")
let stop = folder.appendingPathComponent("stop")
let lock = folder.appendingPathComponent("session.lock")
let owned = folder.appendingPathComponent("owned")

func powerAllowed(ac: Bool?, percent: Int?, thermal: ProcessInfo.ThermalState) -> Bool {
    (ac == true || (percent ?? 0) > 20) && thermal.rawValue < ProcessInfo.ThermalState.serious.rawValue
}

private final class RootDomain {
    static let shared = RootDomain()
    let service: io_service_t = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOPMrootDomain"))

    deinit {
        if service != 0 { IOObjectRelease(service) }
    }

    func flag(_ name: String) -> Bool? {
        guard service != 0 else { return nil }
        return IORegistryEntryCreateCFProperty(service, name as CFString, nil, 0)?.takeRetainedValue() as? Bool
    }
}

struct Machine: Encodable {
    let closed: Bool?
    let nativeAwake: Bool?
    let external: Bool?
    let disabled: Bool?
    let ac: Bool?
    let percent: Int?

    init() {
        let root = RootDomain.shared
        closed = root.flag("AppleClamshellState")
        nativeAwake = root.flag("AppleClamshellCausesSleep").map { !$0 }
        disabled = root.flag("SleepDisabled")
        var screens = [CGDirectDisplayID](repeating: 0, count: 32)
        var count: UInt32 = 0
        let ok = CGGetActiveDisplayList(32, &screens, &count) == .success
        external = ok ? screens.prefix(Int(count)).contains { CGDisplayIsBuiltin($0) == 0 } : nil
        guard let info = IOPSCopyPowerSourcesInfo()?.takeRetainedValue() else {
            ac = nil
            percent = nil
            return
        }
        ac = (IOPSGetProvidingPowerSourceType(info)?.takeUnretainedValue() as String?).map { $0 == "AC Power" }
        let list = IOPSCopyPowerSourcesList(info)?.takeRetainedValue() as? [CFTypeRef] ?? []
        var level: Int?
        for source in list {
            if let item = IOPSGetPowerSourceDescription(info, source)?.takeUnretainedValue() as? [String: Any],
               item["Type"] as? String == "InternalBattery",
               let now = item["Current Capacity"] as? Int, let max = item["Max Capacity"] as? Int, max > 0 {
                level = now * 100 / max
            }
        }
        percent = level
    }

    var safe: Bool {
        closed != nil && powerAllowed(ac: ac, percent: percent, thermal: ProcessInfo.processInfo.thermalState)
    }
}

func publish(_ message: String) throws {
    try message.write(to: note, atomically: true, encoding: .utf8)
}

func sessionLock() -> Int32 {
    let fd = open(lock.path, O_CREAT | O_RDWR | O_NOFOLLOW | O_CLOEXEC, 0o600)
    if fd == -1 { return -1 }
    if flock(fd, LOCK_EX | LOCK_NB) == 0 { return fd }
    let busy = errno == EWOULDBLOCK
    close(fd)
    return busy ? -2 : -1
}

func report() throws {
    let machine = Machine()
    let fd = sessionLock()
    if fd >= 0 { close(fd) }
    let running = fd == -2
    if !running && machine.disabled == false {
        try? files.removeItem(at: owned)
    }
    struct State: Encodable {
        let machine: Machine
        let running: Bool
        let owned: Bool
        let message: String
    }
    var message = (try? String(contentsOf: note, encoding: .utf8)) ?? ""
    if !running && (message == "active" || message == "pending") {
        message = ""
        try? publish("")
    }
    let hasOwned = !running && machine.disabled == true && files.fileExists(atPath: owned.path)
    let state = State(machine: machine, running: running, owned: hasOwned,
                      message: fd == -1 ? "无法读取合盖状态" : message)
    print(String(decoding: try JSONEncoder().encode(state), as: UTF8.self))
}

// A single administrator approval grants only this fixed, temporary pmset
// operation. No writable helper is executed as root. The guard outlives a
// crashed monitor, and restores the setting when its numeric PID disappears.
func guardScript() -> String {
    """
    set -eu
    /bin/kill -0 \(getpid())
    /usr/bin/pmset -g | /usr/bin/grep -Eq '^[[:space:]]*SleepDisabled[[:space:]]+0$' || exit 2
    trap '/usr/bin/pmset -a disablesleep 0 || /usr/bin/pmset -a disablesleep 0' EXIT
    trap 'exit 0' HUP INT TERM
    /usr/bin/pmset -a disablesleep 1
    while /bin/kill -0 \(getpid()) 2>/dev/null; do /bin/sleep 0.5; done
    """
}

func authorizationScript() -> String {
    let script = guardScript()
    let command = "/usr/bin/env -i PATH=/usr/bin:/bin /bin/sh -c " +
        "'" + script.replacingOccurrences(of: "'", with: "'\\''") + "' </dev/null >/dev/null 2>&1 &"
    let escaped = command.replacingOccurrences(of: "\\", with: "\\\\")
        .replacingOccurrences(of: "\"", with: "\\\"")
    let code = "do shell script \"\(escaped)\" with administrator privileges with prompt \"允许 Herdr 在合盖时保持 Mac 运行？结束后将恢复系统睡眠。\""
    return code
}

func restoreAuthorizationScript() -> String {
    let command = "/usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/pmset -a disablesleep 0"
    let escaped = command.replacingOccurrences(of: "\\", with: "\\\\")
        .replacingOccurrences(of: "\"", with: "\\\"")
    return "do shell script \"\(escaped)\" with administrator privileges with prompt \"恢复 macOS 系统睡眠设置？\""
}

func restore() throws {
    let fd = sessionLock()
    if fd == -2 { return }
    if fd >= 0 { close(fd) }
    let disabled = Machine().disabled
    if disabled == false {
        try? files.removeItem(at: owned)
        try? publish("")
        return
    }
    guard disabled == true else {
        return try publish("无法确认系统睡眠设置，请重试")
    }
    var error: NSDictionary?
    guard NSAppleScript(source: restoreAuthorizationScript())?.executeAndReturnError(&error) != nil,
          error == nil else {
        return try publish("未获得授权，系统睡眠仍被禁用")
    }
    for _ in 0..<30 {
        if Machine().disabled == false { break }
        Thread.sleep(forTimeInterval: 0.05)
    }
    if Machine().disabled == false {
        try? files.removeItem(at: owned)
        try? publish("")
    } else {
        try publish("系统未确认恢复睡眠，请重试")
    }
}

func displaySleep() -> Bool {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
    process.arguments = ["displaysleepnow"]
    do { try process.run() } catch { return false }
    let deadline = Date(timeIntervalSinceNow: 5)
    while process.isRunning && Date() < deadline {
        Thread.sleep(forTimeInterval: 0.05)
    }
    if process.isRunning {
        process.terminate()
        process.waitUntilExit()
        return false
    }
    return process.terminationStatus == 0
}

// A lid cycle belongs to one explicit activation. Never infer consent from a
// task, a resumed terminal, a restored layout or a previously written state.
struct LidCycle {
    var wasClosed = false
    var ticks = 0
    enum Action { case finish, wait, blank }

    mutating func update(closed: Bool, external: Bool?, woke: Bool) -> Action {
        if woke || (wasClosed && !closed) { return .finish }
        wasClosed = closed
        guard closed, external == false else {
            ticks = 0
            return .wait
        }
        // Repeat once after the display configuration settles.
        ticks += 1
        return ticks == 1 || ticks == 9 ? .blank : .wait
    }
}

final class Wake: @unchecked Sendable {
    var received = false
    var stopped = false
}

func monitor() throws {
    let fd = sessionLock()
    guard fd >= 0 else { return }
    defer { close(fd) }
    try? files.removeItem(at: stop)
    try publish("pending")
    let before = Machine()
    guard before.safe, before.disabled == false else { return try publish("请检查电量、温度和系统睡眠设置") }
    guard let host = NSRunningApplication.runningApplications(withBundleIdentifier: "dev.herdr.app").first else {
        return try publish("未找到正在运行的 Herdr")
    }
    let wake = Wake()
    signal(SIGTERM, SIG_IGN)
    signal(SIGINT, SIG_IGN)
    let termSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    termSource.setEventHandler { wake.stopped = true }
    termSource.resume()
    defer { termSource.cancel() }
    let intSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
    intSource.setEventHandler { wake.stopped = true }
    intSource.resume()
    defer { intSource.cancel() }
    let center = NSWorkspace.shared.notificationCenter
    let token = center.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) {
        _ in wake.received = true
    }
    defer { center.removeObserver(token) }
    let screen = center.addObserver(forName: NSWorkspace.screensDidWakeNotification, object: nil, queue: .main) {
        _ in if Machine().closed == false { wake.received = true }
    }
    defer { center.removeObserver(screen) }
    var cycle = LidCycle(wasClosed: before.closed == true)
    var error: NSDictionary?
    guard NSAppleScript(source: authorizationScript())?.executeAndReturnError(&error) != nil, error == nil else {
        return try publish("未获得授权，合盖模式未开启")
    }
    for _ in 0..<40 {
        if Machine().disabled == true { break }
        Thread.sleep(forTimeInterval: 0.1)
    }
    guard Machine().disabled == true else { return try publish("系统未确认开启，请重试") }
    try? Data().write(to: owned, options: .atomic)
    chmod(owned.path, 0o600)
    try publish("active")
    while !host.isTerminated && !wake.stopped && !files.fileExists(atPath: stop.path) {
        let state = Machine()
        guard state.disabled == true else { return try publish("系统睡眠设置已改变") }
        guard state.safe else { return try publish("电量偏低、过热或传感器异常，已停止") }
        let action = cycle.update(closed: state.closed == true, external: state.external, woke: wake.received)
        if action == .finish { break }
        if action == .blank && !displaySleep() {
            return try publish("未能让屏幕休眠，已停止")
        }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.25))
    }
    try publish("")
}

func launch() throws {
    let process = Process()
    process.executableURL = Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0])
    process.arguments = ["monitor"]
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = FileHandle.nullDevice
    process.standardError = FileHandle.nullDevice
    try process.run()
    for _ in 0..<30 {
        Thread.sleep(forTimeInterval: 0.05)
        let fd = sessionLock()
        if fd >= 0 { close(fd) }
        if fd == -2 || !process.isRunning { break }
    }
}

do {
    try files.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    switch CommandLine.arguments.dropFirst().first {
    case "monitor": try monitor()
    case "start": try launch(); try report()
    case "stop":
        try Data().write(to: stop, options: .atomic)
        for _ in 0..<60 {
            let fd = sessionLock()
            if fd >= 0 { close(fd) }
            if fd != -2 && Machine().disabled == false {
                try? files.removeItem(at: owned)
                break
            }
            Thread.sleep(forTimeInterval: 0.05)
        }
        try report()
    case "restore": try restore(); try report()
    case "status": try report()
    default: exit(2)
    }
} catch {
    try? FileHandle.standardError.write(contentsOf: Data("\(error)\n".utf8))
    exit(1)
}
