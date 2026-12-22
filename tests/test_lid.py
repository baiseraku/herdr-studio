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
    print("Lid cycle, wake, external display, battery, thermal stop and simulated restore passed")
