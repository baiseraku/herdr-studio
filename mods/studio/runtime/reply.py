"""Read only the selected terminal's reply. Never send transcript text to the UI."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess

from . import dormancy, history, store


def codex_reply(row):
    path = history.codex_rollout_path(row["codexHome"], row["sessionId"])
    if not path:
        return None
    # Rollouts may contain very large tool results. Read a bounded tail and
    # stop at the current user message, even if the answer has no files.
    with path.open("rb") as stream:
        start = max(0, stream.seek(0, 2) - 2 * 1024 * 1024)
        stream.seek(start)
        lines = stream.read().splitlines()
    for line in reversed(lines):
        if len(line) > 512 * 1024:
            continue
        try:
            record = json.loads(line)
        except ValueError:
            continue
        item = record.get("payload") or {}
        if record.get("type") == "event_msg":
            if item.get("type") == "task_complete" and item.get("last_agent_message"):
                return item["last_agent_message"]
            if item.get("type") == "agent_message" and item.get("phase") in (None, "final_answer"):
                return item.get("message")
            if item.get("type") in ("user_message", "task_started"):
                return ""  # A new turn supersedes old visible files.
        if record.get("type") != "response_item" or item.get("type") != "message":
            continue
        if item.get("role") == "user":
            return ""
        if item.get("role") == "assistant" and item.get("phase") in (None, "final_answer"):
            return "\n".join(p["text"] for p in item["content"] if p.get("type") == "output_text")
    return None


def mcode_reply(row):
    sid = row["sessionId"]
    if not sid or not re.fullmatch(r"mvs_[0-9a-f]{32}", sid):
        return None
    path = Path(row["runtime"]) / "v2/sqlite/runtime-state.sqlite"
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=0.3)) as db:
        result = db.execute("""
            SELECT m.role, substr(m.data_json, 1, 524288)
            FROM local_runtime_message_rows m JOIN local_runtime_sessions s
              ON s.session_id=m.session_id
            WHERE m.session_id=? AND s.workspace_dir=? AND m.role IN ('user','assistant')
            ORDER BY m.id DESC LIMIT 1
        """, (sid, row["cwd"])).fetchone()
    if result:
        if result[0] != "assistant":
            return ""
        message = json.loads(result[1])
        return "" if message.get("tool_calls") else message.get("msg_content")
    return None


def screen_reply(text, app):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    prompt = ">" if app in ("agy", "antigravity") else "›"
    if app == "codex":
        if not history.empty_prompt("codex", text):
            return ""
        lines = lines[:max(i for i, line in enumerate(lines) if line.startswith(prompt))]
    else:
        # Exclude the *entire* input box, including drafts containing more
        # prompt characters. No guessing when either border is off screen.
        borders = [i for i, line in enumerate(lines) if re.fullmatch("─{2,}", line)]
        if len(borders) < 2:
            return ""
        top, bottom = borders[-2:]
        if bottom <= top + 1 or len(lines) - bottom > 6 or not lines[top + 1].startswith(prompt):
            return ""
        lines = lines[:top]
    # Drop older turns and tool activity before the final assistant marker.
    start = 0
    for i, line in enumerate(lines):
        if line.startswith(prompt):
            start = i + 1
        elif line.startswith(("• ", "✦ ")):
            start = i
        elif line.startswith(("▸ ", "⏺ Ran ", "└ ")):
            start = i + 1
    # TUI layouts can hard-wrap a long absolute path onto the next row.
    result = []
    for stripped in lines[start:]:
        if stripped.startswith("──"):
            continue
        if result and re.search(r'(?:^|[\s：`])(?:/|~/|\./)\S*$', result[-1]) and (
                not re.search(r'\.\w{1,12}$', result[-1]) and re.fullmatch(r'[\w./%-]+', stripped)):
            result[-1] += stripped
        else:
            result.append(stripped)
    return "\n".join(result)


def complete_reply(screen, app):
    if screen.get("how") != "screen" or screen.get("complete") is not True:
        return ""
    return screen_reply(screen.get("text") or "", app)


def checked_app(term, created, cwd):
    status = term.get("status") or {}
    app = status.get("app")
    if (term.get("created_ms") != created
            or term.get("cwd") != cwd or term.get("state") != "live"
            or status.get("state") not in ("idle", "done")
            or app not in ("codex", "mcode", "antigravity", "agy")):
        return None
    return app


def hc_path():
    hc = Path.home() / ".local/bin/hc"
    return str(hc) if hc.is_file() else shutil.which("hc") or "hc"


def native_reply(address, created, cwd, machine):
    if (not machine or machine.startswith("-") or re.search(r"[/\s\x00-\x1f]", machine)
            or not re.fullmatch(re.escape(machine) + r"/t[0-9a-z]+", address)):
        return ""
    # Never look up a remote terminal ID in the local session registry.
    def call(op, *args):
        result = subprocess.run([hc_path(), op, address, "--json", *args],
                                capture_output=True, timeout=12, check=True)
        return json.loads(result.stdout)

    term = call("get")
    app = checked_app(term, created, cwd)
    if not app or term.get("address") not in (address, address.split("/")[1]):
        return ""
    screen = call("read", "--lines", "0")
    return complete_reply(screen, app)


def latest_reply(address, created, cwd):
    if not re.fullmatch(r"t[0-9a-z]+", address):
        return ""
    term = store.hc_get(address, timeout=2)
    app = checked_app(term, created, cwd)
    if term.get("address") != address or not app:
        return ""
    if app in ("codex", "mcode"):
        try:
            row = dormancy.match_instance(term, dormancy.records())
            if (row and row.get("agent") == app and row.get("cwd") == cwd
                    and row.get("state") == "running" and row.get("sessionId")):
                text = codex_reply(row) if app == "codex" else mcode_reply(row)
                if isinstance(text, str):
                    return text
        except (OSError, ValueError, TypeError, KeyError, sqlite3.Error, store.StoreError):
            pass
    # History reads can send scroll input to a full-screen TUI. The screen
    # alone is passive, including when the user is reading a previous reply.
    screen = store.rpc("terminal.read", dict(terminal=address, lines=0,
                       caller=f"ppid:{os.getppid()}"), timeout=2)
    return complete_reply(screen, app)
