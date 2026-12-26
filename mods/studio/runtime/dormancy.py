"""Studio sleep/wake controller for managed local Codex, agy and mcode sessions."""
import json
import os
from pathlib import Path
import re
import shlex
import sqlite3
import subprocess
import sys
import time

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import history, store

_TOOL_BIN_RE = re.compile(r"/(?:node_repl|SkyComputerUseClient|codex-code-mode-host)\Z")
_TOOL_SCRIPT_RE = re.compile(
    r"/(?:Chumi/server/mcp/main\.ts|obsidian-cli-mcp/dist/index\.js|"
    r"mcp/zotero-server\.mjs|typesafe-mcp/launch\.py|"
    r"(?:manage|remote|preview)_mcp/server\.py)\Z"
)
_PYTHON_BIN_RE = re.compile(r"^(?:python|python3(?:\.\d+)?)\Z")
_PYTHON_SAFE_FLAGS = frozenset({"-I", "-B", "-u", "-S", "-E", "-s"})
_NODE_SAFE_FLAGS = frozenset({
    "--no-warnings", "--experimental-strip-types", "--no-deprecation", "--enable-source-maps",
})
_INTERPRETER_SAFE_FLAGS = {
    "node": _NODE_SAFE_FLAGS,
    "bun": frozenset(),
    "tsx": frozenset(),
    "ts-node": frozenset(),
    "deno": frozenset(),
}


class Refused(Exception):
    pass


def require(condition, message="对话状态已改变，请重试"):
    if not condition:
        raise Refused(message)


def listing():
    return store.hc_list(timeout=2)


def records():
    return [row for row in store.load_instances().values() if row.get("controllable")]


def match(term, rows, codex_home=None):
    if term.get("parent"):
        return None  # Only top-level terminals can sleep.
    return match_instance(term, rows, codex_home)


def match_instance(term, rows, codex_home=None):
    """Identify a managed terminal independently of sleep eligibility."""
    address = term["address"]
    if (not re.fullmatch(r"t[0-9a-z]+", address)
            or term.get("state") != "live" or not term.get("created_ms")):
        return None
    pid = (term.get("foreground") or {}).get("pid")
    if codex_home is None:
        codex_home = str(store.codex_home_path().resolve())
    matches = [
        r for r in rows
        if r.get("herdrAddress") == address
        and (r.get("agent") in ("agy", "mcode") or r.get("sessionId"))
        and pid and pid in (r.get("launcherPid"), r.get("childPid"))
        and (r.get("agent") != "codex" or r.get("codexHome") == codex_home)
    ]
    if len(matches) != 1:
        return None
    row = matches[0]
    if store.sleeping(row):
        if row["studioSleep"]["created"] == term["created_ms"]:
            return row
    elif row.get("state") == "running" and row.get("childPid"):
        return row
    return None


def scan():
    rows = records()
    codex_home = str(store.codex_home_path().resolve())
    result = {}
    for term in listing():
        row = match(term, rows, codex_home)
        if row:
            result[term["address"]] = dict(created=term["created_ms"], sleeping=store.sleeping(row))
    return result


def verify_foreground(address, created, row, auto, terms=None):
    if terms is None:
        terms = listing()
    require(not any(t.get("parent") == address and t["state"] == "live" for t in terms),
            "有在线子对话，暂不休眠")
    term = next((t for t in terms if t["address"] == address), None)
    require(term and term.get("created_ms") == created and match(term, [row]))
    status = term.get("status") or {}
    apps = {"agy": ("agy", "antigravity"), "mcode": ("mcode",), "codex": ("codex",)}
    agent = row.get("agent", "codex")
    require(term.get("reported") and status.get("app") in apps[agent]
            and status.get("state") in ("idle", "done"), "请等助手空闲后再休眠")
    labels = term.get("labels") or {}
    require(not (isinstance(labels, dict) and any(k.startswith("herdr.pin") for k in labels)), "对话已固定")
    if auto:
        since = term.get("status_ms")
        require(since and time.time() * 1000 - since >= 900000, "空闲未满 15 分钟")
    return term


def background(address):
    app = Path.home() / ".local/bin/herdr-app"
    output = subprocess.check_output([str(app), "ls"], timeout=3, stderr=subprocess.DEVNULL)
    spaces = json.loads(output)["spaces"]
    targets = [(s, t, p) for s in spaces for t in s["tabs"] for p in t["terminals"]
               if p.get("terminal") == address]
    require(len(targets) == 1)
    space, tab, pane = targets[0]
    require(not space.get("machine") and not (space["active"] and tab["active"]),
            "请先切换到其他对话")
    require(not pane.get("sub_agents") and pane.get("status") in ("idle", "done"),
            "仍有子任务或正在等待确认")


def empty_prompt(address, row, title=None):
    screen = store.rpc("terminal.read", dict(terminal=address, lines=0, caller=f"ppid:{os.getppid()}"), timeout=2)
    require(screen.get("how") == "screen" and screen.get("complete"), "无法确认输入栏")
    text = screen["text"]
    agent = row.get("agent", "codex")
    blank = agent == "mcode" and row.get("sessionId") is None
    if agent == "mcode" and not blank and title is None:
        title = history.mcode_title(row)
    require(history.empty_prompt(agent, text, title, row=row, blank=blank),
            "未确认空白欢迎页或输入栏有草稿" if blank else "未确认原会话或输入栏有草稿")


def connected(address, created):
    # Absent database means Ferret peer links are not installed/enabled.
    # Errors reading an existing database propagate so dormancy fails closed.
    path = Path.home() / "Library/Application Support/Ferret/peer-links.sqlite3"
    if not path.exists() and not path.is_symlink():
        return False
    key = f"{address}@{created}"
    db = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.3)
    try:
        return bool(db.execute("SELECT 1 FROM links WHERE a=? OR b=?", (key, key)).fetchone())
    finally:
        db.close()


def _abs_clean(path):
    return isinstance(path, str) and path.startswith("/") and ".." not in Path(path).parts


def _interpreter_flags(exe):
    if "/" in exe and not _abs_clean(exe):
        return None
    name = Path(exe).name
    if _PYTHON_BIN_RE.match(name):
        return _PYTHON_SAFE_FLAGS
    return _INTERPRETER_SAFE_FLAGS.get(name)


def _mcode_tool(argv, runtime):
    if len(argv) == 2 and Path(argv[0]).name == "node" and _interpreter_flags(argv[0]) is not None:
        if argv[1] == str(Path.home() / ".local/share/herdr-mcp-lite/server.js"):
            return True
        official = Path(runtime) / "v2/plugin-cache/official"
        return bool(re.fullmatch(re.escape(str(official)) +
                                 r"/sha256-tree-v1-[0-9a-f]{64}/server/mcode-browser\.mjs", argv[1]))
    # macOS ps reports the framework executable, not the python3 symlink.
    return (len(argv) == 3 and argv[1] == "-u" and bool(re.fullmatch(
        r"/Library/Developer/CommandLineTools/Library/Frameworks/Python3\.framework/Versions/"
        r"\d+\.\d+/Resources/Python\.app/Contents/MacOS/Python", argv[0]))
        and bool(re.fullmatch(r"/Applications/Ferret\.app/Contents/Resources/"
                              r"(?:manage|remote|preview)_mcp/server\.py", argv[2])))


def _allowed_tool_command(command, mcode_runtime=None):
    try:
        argv = shlex.split(command)
    except ValueError:
        return False
    if not argv:
        return False
    if mcode_runtime and _mcode_tool(argv, mcode_runtime):
        return True
    if _abs_clean(argv[0]) and _TOOL_BIN_RE.search(argv[0]):
        return True
    idx = 0
    if Path(argv[0]).name == "env":
        if "/" in argv[0] and not _abs_clean(argv[0]):
            return False
        idx = 1
        if idx < len(argv) and argv[idx] == "--":
            idx += 1
        if idx >= len(argv):
            return False
        if _abs_clean(argv[idx]) and _TOOL_BIN_RE.search(argv[idx]):
            return True
    safe_flags = _interpreter_flags(argv[idx])
    if safe_flags is None:
        return False
    pos = idx + 1
    while pos < len(argv):
        tok = argv[pos]
        if tok == "--":
            pos += 1
            break
        if tok.startswith("-"):
            if tok not in safe_flags:
                return False
            pos += 1
            continue
        break
    if pos >= len(argv):
        return False
    script = argv[pos]
    return _abs_clean(script) and bool(_TOOL_SCRIPT_RE.search(script))


def tools_only(child, mcode_runtime=None):
    data = subprocess.check_output(["/bin/ps", "-axww", "-o", "pid=,ppid=,command="],
                                   timeout=2, text=True, errors="replace")
    tasks = {}
    for line in data.splitlines():
        fields = line.split(None, 2)
        if len(fields) == 3:
            tasks[int(fields[0])] = (int(fields[1]), fields[2])
    require(child in tasks)
    direct = {pid for pid, (parent, _) in tasks.items() if parent == child}
    for parent, command in tasks.values():
        if parent in direct:
            raise Refused("检测到后台子进程")
        if parent == child:
            require(_allowed_tool_command(command, mcode_runtime), "检测到后台命令或未知工具")


def check(row, created, auto, terms=None, title=None):
    address = row["herdrAddress"]
    term = verify_foreground(address, created, row, auto, terms=terms)
    require(not connected(address, created), "正在使用 Ferret 自由通信")
    background(address)
    tools_only(row["childPid"], row.get("runtime") if row.get("agent") == "mcode" else None)
    empty_prompt(address, row, title=title)
    latest = verify_foreground(address, created, row, auto)
    require(all(term.get(k) == latest.get(k) for k in ("turn", "status_ms")))


def operate(action, address, created):
    require(action in ("sleep", "auto", "wake", "check"))
    rows = records()
    terms = listing()
    term = next((t for t in terms if t["address"] == address), None)
    require(term and term["created_ms"] == created)
    row = match(term, rows)
    require(row, "未找到对应的受管会话")
    instance = row["instanceId"]
    status = store.control_socket(instance, "status", 1.0)
    require(status.get("ok") and status.get("sessionId") == row.get("sessionId")
            and status.get("launcherPid") == row["launcherPid"]
            and (status.get("childPid") or 0) == row["childPid"])
    if row.get("agent") == "agy" and row.get("childPid"):
        row["sessionId"] = history.agy_id(row["childPid"])
    title = None
    blank = row.get("agent") == "mcode" and row.get("sessionId") is None
    if blank:
        if action == "wake":
            require(store.sleeping(row) and row["studioSleep"].get("blankMcode") is True)
        else:
            require(term.get("turn") == 1 and (term.get("status") or {}).get("state") == "idle",
                    "未登记会话 ID，无法确认是新对话")
    elif row.get("agent") == "mcode":
        cwd = row.get("cwd")
        title = history.mcode_title(row) if cwd and Path(cwd).is_dir() else None
        require(bool(title), "未确认已保存的原会话，暂不操作")
    else:
        require(history.saved(row), "未确认已保存的原会话，暂不操作")
    sid = row["sessionId"]
    if action == "wake":
        require(store.sleeping(row) and status["status"] == "stopped")
        result = store.control_socket(instance, "wake", 7.0, row)
        latest = store.lookup_instance(instance)
        require(result.get("ok") and result.get("sessionId") == sid
                and latest.get("state") == "running" and latest.get("sessionId") == sid
                and result.get("childPid") == latest.get("childPid") and latest.get("childPid"),
                "未能恢复原会话，请重试")
        return
    require(not store.sleeping(row) and status["status"] == "running")
    check(row, created, action == "auto", terms=terms, title=title)
    if blank:
        require(status.get("canSleepBlank") is True,
                "此启动器不支持空白对话休眠，请新建对话或发送首条消息后再试")
    if action == "check":
        return
    result = store.control_socket(instance, "hibernate", 9.0, dict(row, created=created, blankMcode=blank))
    require(result.get("ok") and result.get("sessionId") == sid and not result.get("childPid"),
            "未能确认会话身份或停止进程，已取消休眠")


def main(args):
    try:
        if args == ["scan"]:
            return dict(ok=True, items=scan())
        action, address, created = args
        if action == "check":
            operate(action, address, int(created))
        else:
            with store.lifecycle_lock():
                operate(action, address, int(created))
        return dict(ok=True)
    except Refused as error:
        return dict(ok=False, error=str(error))
    except (OSError, ValueError, KeyError, TypeError, AttributeError,
            store.StoreError, sqlite3.Error, subprocess.SubprocessError):
        return dict(ok=False, error="无法核实当前会话或正在切号，请稍后重试")


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1:]), ensure_ascii=False))
