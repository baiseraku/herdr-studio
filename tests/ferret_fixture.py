"""Local-only stub mirror_bridge CLI for isolated Studio tests."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import tempfile

PROTOCOL = 1

STUB_SCRIPT = r'''
import hashlib, json, os, subprocess, sys
from pathlib import Path, PurePosixPath

STATE_FILE = os.environ["STUDIO_STUB_STATE"]
PRIVATE_NAMES = {"token.json", ".netrc", "id_dsa", "credentials.json", ".env", ".npmrc", ".pypirc"}

def load_state():
    return json.loads(Path(STATE_FILE).read_text(encoding="utf-8"))

def identity(st):
    return hashlib.sha256(json.dumps([st["id"], st["probeHost"], st["remotePath"], st["sandbox"]]).encode()).hexdigest()

def fail(msg, code="error"):
    sys.stdout.buffer.write((json.dumps({"ok": False, "code": code, "error": msg}, ensure_ascii=False) + "\n").encode("utf-8"))
    return 1

def ok(data):
    sys.stdout.buffer.write((json.dumps({"ok": True, **data}, ensure_ascii=False) + "\n").encode("utf-8"))
    return 0

def check_rel(st, path):
    p = PurePosixPath(path)
    root = PurePosixPath(st["remotePath"])
    if not p.is_absolute() or ".." in p.parts or not (p == root or root in p.parents):
        return None, "超出镜像范围"
    rel = p.relative_to(root)
    if any(part.startswith(".") for part in rel.parts) or p.name in PRIVATE_NAMES:
        return None, "此路径不允许访问"
    return str(rel), None

def audit(st, action, rel):
    log = Path(st["mirrorDir"]) / ".ferret/audit.log"
    if log.parent.is_dir():
        with log.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps({"tool": action, "path": rel}) + "\n")

op = sys.argv[1]
raw = sys.stdin.buffer.read()
head, sep, body = raw.partition(b"\n")
req = json.loads(head.decode("utf-8")) if head.strip() else {}
if not sep:
    body = b""
st = load_state()
if not st.get("registered", True):
    if op == "detect":
        sys.exit(ok({"protocol": 1, "mirror": None}))
    sys.exit(fail("Ferret 镜像未登记或已解绑", "binding"))

key = identity(st)
if op == "detect":
    where = Path(req["cwd"]).resolve()
    local = Path(st["mirrorDir"]).resolve()
    if where != local and local not in where.parents:
        sys.exit(ok({"protocol": 1, "mirror": None}))
    cache = local / "cache"
    try:
        rel = str(where.relative_to(cache))
    except ValueError:
        rel = "."
    sys.exit(ok({"protocol": 1, "mirror": {
        "id": st["id"], "name": "test", "root": st["remotePath"],
        "dir": st["remotePath"] if rel == "." else str(PurePosixPath(st["remotePath"]) / rel),
        "local": st["mirrorDir"], "binding": key,
        "writable": st["sandbox"] in ("workspace-write", "full-access"),
        "sandbox": st["sandbox"], "relative": rel,
    }}))

if req.get("id") and req["id"] != st["id"]:
    sys.exit(fail("镜像已解绑，请重新打开工作区", "binding"))
if (req.get("requireBinding") or req.get("binding")) and req.get("binding") != key:
    sys.exit(fail("镜像绑定已变化，请重新打开工作区", "binding"))

if op == "list":
    rel, err = check_rel(st, req["path"])
    if err:
        sys.exit(fail(err, "sandbox"))
    folder = Path(req["path"])
    rows = []
    for child in sorted(folder.iterdir(), key=lambda p: p.name):
        if child.name.startswith(".") or child.name in PRIVATE_NAMES:
            continue
        if child.is_dir():
            rows.append("d" + child.name)
        elif child.is_file():
            rows.append("f" + child.name)
    sys.exit(ok({"entries": rows[:500], "total": len(rows)}))

if op == "fetch":
    rel, err = check_rel(st, req["path"])
    if err:
        sys.exit(fail(err, "sandbox"))
    file = Path(st["remotePath"]) / rel
    if not file.is_file() or file.is_symlink():
        sys.exit(fail("远端文件不存在或不是普通文件", "not_found"))
    data = file.read_bytes()
    info = file.stat()
    meta = {"ok": True, "version": f"{info.st_mtime_ns}-{info.st_size}",
            "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    sys.stdout.buffer.write(json.dumps(meta).encode("utf-8") + b"\n" + data)
    sys.exit(0)

if op == "upload":
    if st["sandbox"] not in ("workspace-write", "full-access"):
        sys.exit(fail("镜像不可写", "sandbox"))
    rel, err = check_rel(st, req["path"])
    if err:
        sys.exit(fail(err, "sandbox"))
    audit(st, "studio_upload", rel)
    frame = json.dumps({"action": "studio_upload", "args": req["args"]}).encode() + b"\n"
    out = subprocess.check_output([sys.executable, "-I", "-B", "-c", req["program"]], input=frame + body)
    sys.exit(ok({"output": out.decode("utf-8")}))

if op == "save":
    if st["sandbox"] == "read-only":
        sys.exit(fail("镜像不可写", "sandbox"))
    rel, err = check_rel(st, req["path"])
    if err:
        sys.exit(fail(err, "sandbox"))
    file = Path(st["remotePath"]) / rel
    if not file.is_file() or file.stat().st_size != req["originalSize"]:
        sys.exit(fail("远端文件已变化，未覆盖", "conflict"))
    cur = file.read_bytes()
    if hashlib.sha256(cur).hexdigest() != req["originalSha256"]:
        sys.exit(fail("远端文件已变化，未覆盖", "conflict"))
    if st.get("race"):
        stamp = file.stat().st_mtime_ns
        file.write_bytes(b"abc")
        os.utime(file, ns=(stamp, stamp))
    audit(st, "studio_save", rel)
    frame = json.dumps({"action": "studio_save", "args": req["args"]}).encode() + b"\n"
    out = subprocess.check_output([sys.executable, "-I", "-B", "-c", req["program"]], input=frame + body)
    sys.exit(ok({"output": out.decode("utf-8")}))

if op == "exec":
    if st["sandbox"] != "full-access":
        sys.exit(fail("此镜像没有远端命令权限，Git 需要 Ferret full-access", "sandbox"))
    if st.get("timeout"):
        sys.exit(ok({"result": {"timedOut": True, "truncated": False, "exitCode": 0, "stdout": ""}}))
    run = subprocess.run(["/bin/sh", "-c", req["command"]], cwd=st["remotePath"],
                         capture_output=True, text=True, timeout=int(req.get("timeout", 20)))
    sys.exit(ok({"result": {"timedOut": False, "truncated": False,
                            "exitCode": run.returncode, "stdout": run.stdout}}))

sys.exit(fail("未知操作", "error"))
'''


class StubBridge:
    def __init__(self, work_dir, ws_id, mirror_dir, remote_path, sandbox="workspace-write"):
        self.work_dir = Path(work_dir)
        self.script = self.work_dir / "stub_bridge.py"
        self.state_file = self.work_dir / "stub_state.json"
        self.script.write_text(STUB_SCRIPT, encoding="utf-8")
        self.state = {
            "id": ws_id,
            "probeHost": "test-only",
            "remotePath": str(remote_path),
            "mirrorDir": str(mirror_dir),
            "sandbox": sandbox,
            "registered": True,
            "race": False,
            "timeout": False,
        }
        self.save()

    @property
    def binding(self):
        st = self.state
        return hashlib.sha256(
            json.dumps([st["id"], st["probeHost"], st["remotePath"], st["sandbox"]]).encode()
        ).hexdigest()

    def save(self):
        self.state_file.write_text(json.dumps(self.state), encoding="utf-8")

    def env(self):
        return {
            "FERRET_MIRROR_BRIDGE": str(self.script),
            "STUDIO_STUB_STATE": str(self.state_file),
        }
