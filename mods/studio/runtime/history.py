"""Identify exact agent conversations and preserve safe CLI launch flags."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import time
import uuid

from . import store

_CODEX_PATH_CACHE = {}
_CODEX_STATUS_RE = re.compile(
    r"(?i)^(?:"
    r"(?:gpt-|codex|o[1-9])"
    r"|[a-z0-9][a-z0-9._:/+-]{1,127}(?:"
    r"\s+(?:none|minimal|low|medium|high|xhigh|max|auto)\b"
    r"|\s*\((?:none|minimal|low|medium|high|xhigh|max|auto)\)"
    r"|\s*[·│|]"
    r"|\s+\d{1,3}%"
    r")"
    r"|[a-z0-9][a-z0-9._:/+-]*[-/:.][a-z0-9._:/+-]+$"
    r")"
)
_CODEX_SKIP_VALUE_OPTS = frozenset({
    "-c", "--config", "--enable", "--disable", "--add-dir",
    "-i", "--image", "--color", "--output-schema",
    "-o", "--output-last-message", "--local-provider",
})
_CODEX_SKIP_FLAGS = frozenset({
    "--oss", "--search", "--no-alt-screen", "--skip-git-repo-check",
})
_CODEX_RESUME_SKIP_FLAGS = frozenset({"--last", "--all"})


def agy_id(pid):
    root = (Path.home() / ".gemini/antigravity-cli/presence").resolve()
    data = subprocess.check_output(
        ["/usr/sbin/lsof", "-nP", "-a", "-p", str(pid), "-Fn"],
        text=True, errors="replace", timeout=3,
    )
    ids = {
        Path(line[1:]).stem for line in data.splitlines()
        if line.startswith("n") and line.endswith(".lock")
        and Path(line[1:]).resolve().parent == root
    }
    if len(ids) == 1:
        return store.session_uuid(ids.pop())
    return None


def mcode_runtime(env):
    return str(Path(
        env.get("MINIMAX_DATA_DIR") or env.get("MAVIS_DATA_DIR") or Path.home() / ".minimax"
    ).expanduser().resolve())


def mcode_database(row):
    db = Path(row["runtime"]) / "v2/sqlite/runtime-state.sqlite"
    return closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=0.3))


def mcode_title(row):
    sid = row.get("sessionId")
    if not sid or not re.fullmatch(r"mvs_[0-9a-f]{32}", sid):
        return None
    root = Path(row["runtime"]) / "v2"
    with mcode_database(row) as conn:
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
    sessions_root = (root / "sessions").resolve()
    manifest = (sessions_root / folder / "manifest.json").resolve()
    if sessions_root not in manifest.parents or not manifest.is_file():
        return None
    manifest_data = json.loads(manifest.read_text(encoding="utf-8"))
    if isinstance(manifest_data, dict) and manifest_data.get("sessionId") == sid:
        return title
    return None


def codex_rollout_path(codex_home, sid):
    sid = store.session_uuid(sid)
    home_str = str(codex_home)
    cache_key = (home_str, sid)
    cached = _CODEX_PATH_CACHE.get(cache_key)
    if cached is not None:
        try:
            if cached.is_file() and cached.stat().st_size > 0:
                return cached
        except OSError:
            pass
        _CODEX_PATH_CACHE.pop(cache_key, None)

    root = Path(home_str) / "sessions"
    if not root.is_dir():
        return None
    suffix = "-" + sid + ".jsonl"
    checked = set()

    def scan_day(day_dir):
        key = str(day_dir)
        if key in checked:
            return None
        checked.add(key)
        try:
            with os.scandir(day_dir) as entries:
                for entry in entries:
                    if entry.name.endswith(suffix) and entry.is_file():
                        try:
                            if entry.stat().st_size > 0:
                                found = Path(entry.path)
                                if len(_CODEX_PATH_CACHE) >= 256:
                                    _CODEX_PATH_CACHE.pop(next(iter(_CODEX_PATH_CACHE)))
                                _CODEX_PATH_CACHE[cache_key] = found
                                return found
                        except OSError:
                            pass
        except OSError:
            pass
        return None

    parsed = uuid.UUID(sid)
    if parsed.version == 7:
        ts = (parsed.int >> 80) / 1000.0
        for tm in (time.localtime(ts), time.gmtime(ts)):
            day_dir = root / f"{tm.tm_year:04d}" / f"{tm.tm_mon:02d}" / f"{tm.tm_mday:02d}"
            found = scan_day(day_dir)
            if found is not None:
                return found

    def subdirs_desc(path):
        try:
            with os.scandir(path) as entries:
                dirs = [e for e in entries if e.is_dir()]
        except OSError:
            return []
        dirs.sort(key=lambda e: e.name, reverse=True)
        return dirs

    for year in subdirs_desc(root):
        for month in subdirs_desc(year.path):
            for day in subdirs_desc(month.path):
                found = scan_day(day.path)
                if found is not None:
                    return found
    return None


def saved(row):
    agent = row.get("agent", "codex")
    cwd = row.get("cwd")
    if not cwd or not Path(cwd).is_dir() or not row.get("sessionId"):
        return False
    if agent == "codex":
        return codex_rollout_path(row["codexHome"], row["sessionId"]) is not None
    if agent == "agy":
        sid = store.session_uuid(row["sessionId"])
        f = Path.home() / ".gemini/antigravity-cli/conversations" / (sid + ".db")
        return f.is_file() and f.stat().st_size > 0
    return bool(mcode_title(row))


def _mcode_footer(lines, title, row, blank):
    footer = lines[-1]
    if blank:
        # A missing SessionStart alone does not prove the user is on the welcome page.
        return (not title and lines[0].startswith("███╗   ███╗")
                and any(s.startswith("╭─") for s in lines[:-4])
                and any(s.startswith("╰─") and s.endswith("╯") for s in lines[:-4])
                and "◇" not in footer and " │ " in footer and "✦ " in footer)
    # New MCode puts the workspace before the session title.
    if row and row.get("cwd"):
        workspace, separator, rest = footer.partition(" │ ")
        if separator and (workspace == Path(row["cwd"]).name or
                          workspace == row["cwd"] or
                          (workspace.startswith("~/") and Path(workspace).expanduser() == Path(row["cwd"]))):
            footer = rest
    if not title or not footer.startswith("◇ "):
        return False
    shown, sep, _ = footer[2:].partition(" │")
    if not sep:
        return False
    if not shown.endswith("…"):
        return shown == title
    # A narrow terminal may elide a long title. Check the visible prefix against
    # all unarchived siblings, never infer a session ID from screen text.
    prefix = shown[:-1].rstrip()
    if not row or not prefix or not title.startswith(prefix):
        return False
    with mcode_database(row) as conn:
        matches = conn.execute(
            """SELECT session_id, title FROM local_runtime_sessions
            WHERE workspace_dir=? AND archived=0 AND substr(title,1,?)=? LIMIT 2""",
            (row["cwd"], len(prefix), prefix),
        ).fetchall()
    return matches == [(row["sessionId"], title)]


def empty_prompt(agent, text, title=None, *, row=None, blank=False):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if agent == "codex":
        prompt = next((i for i in range(len(lines) - 1, -1, -1) if lines[i].startswith("›")), -1)
        return (
            prompt >= 0
            and lines[prompt] == "› Ask Codex to do anything"
            and 1 <= len(lines) - prompt - 1 <= 5
            and bool(_CODEX_STATUS_RE.match(lines[prompt + 1]))
            and not re.search(
                r"(?i)background (terminal|process)|queued message|\[Image #|后台终端",
                "\n".join(lines[max(0, prompt - 3):]),
            )
        )
    if len(lines) < 4:
        return False
    if agent == "mcode":
        return bool(re.fullmatch(r"─+", lines[-4]) and re.fullmatch(r"─+", lines[-2])
                    and re.fullmatch(r"› {1,2}Ask Mcode to do anything", lines[-3])
                    and _mcode_footer(lines, title, row, blank))
    for i in range(len(lines) - 2, max(0, len(lines) - 7), -1):
        if not lines[i - 1].startswith("──") or not lines[i + 1].startswith("──"):
            continue
        footer = " ".join(lines[i + 2:])
        return ((agent == "agy" and (lines[i] == ">" or lines[i].startswith("> Auto mode:")))
                and "? for shortcuts" in footer)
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
    in_resume = False
    resume_pos = 0
    while index < len(args):
        arg = args[index]
        index += 1
        if arg == "--":
            break
        if not arg.startswith("-"):
            if not in_resume:
                if arg == "resume":
                    in_resume = True
                    continue
                if any(a.startswith("-") for a in args[index:]):
                    return None
                break
            if resume_pos == 0:
                resume_pos += 1
                continue
            if any(a.startswith("-") for a in args[index:]):
                return None
            break
        if arg in ("--no-daemon", "--approve-for-me", "--dangerously-bypass-approvals-and-sandbox"):
            result.append(arg)
            continue
        if arg in _CODEX_SKIP_FLAGS or (in_resume and arg in _CODEX_RESUME_SKIP_FLAGS):
            continue
        option, sep, value = arg.partition("=")
        if option in ("--remote", "--remote-auth-token-env") or option in _CODEX_SKIP_VALUE_OPTS:
            if not sep:
                if index >= len(args):
                    return None
                index += 1
            continue
        if option not in allowed:
            return None
        if not sep:
            if index >= len(args) or args[index].startswith("-"):
                return None
            value = args[index]
            index += 1
        if cwd is not None and option in ("-C", "--cd"):
            value = cwd
        if not value or value.startswith("-"):
            return None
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
        elif sid is None:
            return None  # Never replay a --session invocation as a new conversation.
    if agent == "mcode" and sid is None:
        return result
    return [*result, option, sid]
