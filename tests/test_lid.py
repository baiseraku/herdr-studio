"""Exercise the actual Swift state machine and guard with no authorization or real pmset."""
from pathlib import Path
import subprocess
import tempfile

source = Path("Lid.swift").read_text()
Path(".cache").mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=Path(".cache").resolve()) as tmp:
    root = Path(tmp)
    code = source.split("\ndo {\n    try files.createDirectory")[0]
    code += """
var cycle = LidCycle()
precondition(powerAllowed(ac: false, percent: 21, thermal: .nominal))
precondition(!powerAllowed(ac: false, percent: 20, thermal: .nominal))
precondition(!powerAllowed(ac: false, percent: nil, thermal: .nominal))
precondition(powerAllowed(ac: true, percent: 15, thermal: .nominal))
precondition(!powerAllowed(ac: true, percent: 90, thermal: .serious))
precondition(cycle.update(closed: false, external: false, woke: false) == .wait)
precondition(cycle.update(closed: true, external: false, woke: false) == .blank)
precondition(cycle.update(closed: true, external: false, woke: false) == .wait)
precondition(cycle.update(closed: false, external: false, woke: false) == .finish)
cycle = LidCycle()
precondition(cycle.update(closed: true, external: true, woke: false) == .wait)
precondition(cycle.update(closed: true, external: nil, woke: false) == .wait)
precondition(cycle.update(closed: true, external: false, woke: false) == .blank)
precondition(cycle.update(closed: true, external: false, woke: true) == .finish)
print(guardScript())
"""
    swift = root / "main.swift"
    swift.write_text(code)
    binary = root / "test"
    subprocess.run(["swiftc", "-module-cache-path", ".cache/power/swift", swift, "-o", binary], check=True)
    script = subprocess.check_output([binary], text=True)
    # Run the guard under the current user with fake power and lifetime commands.
    first = script.splitlines()[1]
    assert first.startswith("/bin/kill -0 ")
    script = script.replace("/usr/bin/pmset", "mock_power").replace(first, "alive")
    assert "pmset" not in script and "/bin/kill" not in script
    setup = """
alive() { test ! -f changes; }
mock_power() {
    if test "$1" = "-g"; then echo " SleepDisabled  $original"
    else echo "$*" >> changes; fi
}
"""
    for original in (1, 0):
        result = subprocess.run(["/bin/sh", "-c", f"original={original}\n" + setup + script], cwd=root, timeout=4)
        changes = root / "changes"
        if original:
            assert result.returncode != 0 and not changes.exists()
        else:
            assert result.returncode == 0
            assert changes.read_text().splitlines() == ["-a disablesleep 1", "-a disablesleep 0"]
    # Stop must only remove owned when SleepDisabled is explicitly false, never on unknown nil.
    assert "if fd != -2 && Machine().disabled == false {" in source
    assert "Machine().disabled != true" not in source
    # Restore must preserve owned when SleepDisabled is unknown (nil) and only clear it on explicit false.
    restore_src = source.split("func restore() throws {", 1)[1].split("\nfunc displaySleep()", 1)[0]
    assert "guard Machine().disabled == true else" not in restore_src
    assert "if disabled == false {" in restore_src
    assert "guard disabled == true else {" in restore_src
    assert "无法确认系统睡眠设置，请重试" in restore_src
    # Execute restore() in an isolated temp folder with stubbed disabled values (nil vs false).
    sandbox = root / "lid-state"
    sandbox.mkdir()
    restore_code = source.split("\ndo {\n    try files.createDirectory")[0]
    restore_code = restore_code.replace(
        'files.homeDirectoryForCurrentUser.appendingPathComponent("Library/Caches/Herdr/StudioLid")',
        f'URL(fileURLWithPath: "{sandbox.as_posix()}")',
        1,
    )
    restore_code = restore_code.replace(
        "let disabled = Machine().disabled",
        "let disabled = stubDisabled",
        1,
    )
    restore_code += """
var stubDisabled: Bool? = nil
try Data().write(to: owned, options: .atomic)
try restore()
precondition(files.fileExists(atPath: owned.path))
precondition((try? String(contentsOf: note, encoding: .utf8)) == "无法确认系统睡眠设置，请重试")
stubDisabled = false
try restore()
precondition(!files.fileExists(atPath: owned.path))
precondition((try? String(contentsOf: note, encoding: .utf8)) == "")
"""
    restore_swift = root / "restore_test.swift"
    restore_swift.write_text(restore_code)
    restore_bin = root / "restore_test"
    subprocess.run(["swiftc", "-module-cache-path", ".cache/power/swift", restore_swift, "-o", restore_bin], check=True)
    subprocess.run([restore_bin], check=True)
    print("Lid cycle, wake, external display, battery, thermal stop and simulated restore passed")
