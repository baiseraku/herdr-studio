"""Identify exact agent conversations and preserve safe CLI launch flags."""
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import subprocess

from . import store


def agy_id(pid):
    root = Path.home() / ".gemini/antigravity-cli/presence"
    data = subprocess.check_output(
        ["/usr/sbin/lsof", "-nP", "-a", "-p", str(pid), "-Fn"],
        text=True, errors="replace", timeout=3,
    )
    ids = {
        Path(line[1:]).stem for line in data.splitlines()
        if line.startswith("n") and Path(line[1:]).parent == root and line.endswith(".lock")
    }
    if len(ids) == 1:
        return store.session_uuid(ids.pop())
    return None


def mcode_runtime(env):
    return str(Path(
        env.get("MINIMAX_DATA_DIR") or env.get("MAVIS_DATA_DIR") or Path.home() / ".minimax"
    ).expanduser().resolve())


def mcode_title(row):
    sid = row.get("sessionId")
    if not sid or not re.fullmatch(r"mvs_[0-9a-f]{32}", sid):
        return None
    root = Path(row["runtime"]) / "v2"
    db = root / "sqlite/runtime-state.sqlite"
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=0.3)) as conn:
        saved_row = conn.execute(
            """SELECT title, history_relative_dir FROM local_runtime_sessions
            WHERE session_id=? AND workspace_dir=? AND status='idle' AND archived=0""",
            (sid, row["cwd"]),
        ).fetchone()
        if not saved_row or not saved_row[0] or not saved_row[1]:
            return None
        title, folder = saved_row
        count = conn.execute(
            """SELECT count(*) FROM local_runtime_sessions
            WHERE workspace_dir=? AND title=? AND archived=0""",
            (row["cwd"], title),
        ).fetchone()
        busy = conn.execute(
            """SELECT 1 FROM local_runtime_background_tasks WHERE owner_session_id=?
            AND ended_at_ms IS NULL AND is_deleted=0""",
            (sid,),
        ).fetchone()
        queued = conn.execute(
            """SELECT 1 FROM local_runtime_queue_items WHERE session_id=?
            AND status NOT IN ('completed','cancelled','failed','delivered')""",
            (sid,),
        ).fetchone()
        if busy or queued or count[0] != 1:
            return None
    manifest = (root / "sessions" / folder / "manifest.json").resolve()
    if root / "sessions" not in manifest.parents or not manifest.is_file():
        return None
    if json.loads(manifest.read_text(encoding="utf-8")).get("sessionId") == sid:
        return title
    return None


def saved(row):
    agent = row.get("agent", "codex")
    cwd = row.get("cwd")
    if not cwd or not Path(cwd).is_dir() or not row.get("sessionId"):
        return False
    if agent == "codex":
        sid = store.session_uuid(row["sessionId"])
        home = Path(row["codexHome"])
        return any(
            p.is_file() and p.stat().st_size > 0
            for p in (home / "sessions").glob("*/*/*/*-" + sid + ".jsonl")
        )
    if agent == "agy":
        sid = store.session_uuid(row["sessionId"])
        f = Path.home() / ".gemini/antigravity-cli/conversations" / (sid + ".db")
        return f.is_file() and f.stat().st_size > 0
    return bool(mcode_title(row))


def empty_prompt(agent, text, title=None):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if agent == "codex":
        prompt = next((i for i in range(len(lines) - 1, -1, -1) if lines[i].startswith("›")), -1)
        return (
            prompt >= 0
            and lines[prompt] == "› Ask Codex to do anything"
            and 1 <= len(lines) - prompt - 1 <= 5
            and bool(re.match(r"(?i)^(gpt-|codex|o[1-9])", lines[prompt + 1]))
            and not re.search(
                r"(?i)background (terminal|process)|queued message|\[Image #|后台终端",
                "\n".join(lines[max(0, prompt - 3):]),
            )
        )
    if len(lines) < 4:
        return False
    for i in range(len(lines) - 2, max(0, len(lines) - 7), -1):
        if not lines[i - 1].startswith("──") or not lines[i + 1].startswith("──"):
            continue
        footer = " ".join(lines[i + 2:])
        if agent == "agy":
            return lines[i] == ">" and "? for shortcuts" in footer
        return bool(
            re.fullmatch(r"› {1,2}Ask Mcode to do anything", lines[i])
            and title and "◇ " + title + " │" in footer
        )
    return False


def connection_args(args):
    options = []
    tokens = iter(args[:args.index("--")] if "--" in args else args)
    for arg in tokens:
        option, sep, value = arg.partition("=")
        if option in ("--remote", "--remote-auth-token-env"):
            options.extend([option, value if sep else next(tokens, "")])
    return options


def codex_safe_args(args, cwd):
    allowed = {"-p", "--profile", "-C", "--cd", "-m", "--model",
               "-s", "--sandbox", "-a", "--ask-for-approval"}
    result = connection_args(args)
    index = 0
    while index < len(args):
        arg = args[index]
        index += 1
        if arg == "--" or not arg.startswith("-"):
            break
        if arg in ("--no-daemon", "--approve-for-me", "--dangerously-bypass-approvals-and-sandbox"):
            result.append(arg)
            continue
        option, sep, value = arg.partition("=")
        if option in ("--remote", "--remote-auth-token-env"):
            if not sep:
                index += 1
            continue
        if option not in allowed:
            continue
        if not sep:
            if index >= len(args) or args[index].startswith("-"):
                continue
            value = args[index]
            index += 1
        if cwd is not None and option in ("-C", "--cd"):
            value = cwd
        if value and not value.startswith("-"):
            result.extend([option, value])
    return result


def resume_args(agent, args, sid):
    result = []
    option = "--conversation" if agent == "agy" else "--session"
    allowed = {"--model", option}
    allowed.add("--effort" if agent == "agy" else "--profile")
    it = iter(args)
    for arg in it:
        if arg == "--server" and agent == "agy":
            result.append(arg)
            continue
        key, sep, value = arg.partition("=")
        if key not in allowed:
            return None
        if not sep:
            value = next(it, "")
        if not value or value.startswith("-"):
            return None
        if key != option:
            result.extend([key, value])
    return [*result, option, sid]
