"""Read a bounded projection of a managed local CLI conversation for Studio."""
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import dormancy, history, store, chat_events as events, chat_menu

LIMIT = 240
MAX_ITEM = 512 * 1024
MAX_TEXT = 12000


def excerpt(value, limit=MAX_TEXT):
    if not isinstance(value, str):
        return ""
    value = value.strip()
    return value if len(value) <= limit else value[:limit] + "\n…（已截断）"


def message(role, text):
    text = excerpt(text)
    if role == "user" and text.startswith("<hc>") and text.endswith("</hc>"):
        return {"role": "helper", "name": "Herdr 通知", "text": re.sub(r"</?hc>", "", text).strip()}
    if role == "user" and text.startswith('<hc from="'):
        label = re.match(r'<hc from="([^"]+)"[^>]*>', text)
        if label:
            return {"role": "helper", "name": excerpt(label[1], 60),
                    "text": re.sub(r"</hc>$", "", text[label.end():]).strip()}
    if text:
        return {"role": role, "text": text}


def pack(entries, older=False, limit=48):
    # Group adjacent operations. Never return raw output, full arguments, reasoning,
    # system/developer instructions or the complete underlying record.
    rows = []
    for item in entries:
        if not item:
            continue
        if item["role"] != "tool":
            rows.append(item)
            continue
        if not rows or rows[-1]["role"] != "tools" or rows[-1].get("turn") != item.get("turn"):
            rows.append({"role": "tools", "items": [], "count": 0})
        group = rows[-1]
        if not group["count"]:
            group.update({k: item[k] for k in ("eid", "turn") if k in item})
        group["count"] += 1
        group["items"] = (group["items"] + [item])[-36:]
    total = 0
    for i in range(len(rows) - 1, -1, -1):
        total += len(json.dumps(rows[i], ensure_ascii=False))
        if total > 1200 * limit or len(rows) - i > limit:
            return {"rows": rows[i + 1:], "older": True}
    return {"rows": rows, "older": older}


def object_from(raw):
    if raw and len(raw) <= MAX_ITEM:
        try:
            obj = json.loads(raw)
            if isinstance(obj, dict):
                return obj
        except (ValueError, RecursionError):
            pass
    return {}


def tail(path):
    with path.open("rb") as stream:
        start = max(0, stream.seek(0, 2) - 4 * 1024 * 1024)
        stream.seek(start)
        if start:
            stream.readline(4 * 1024 * 1024)
        lines = stream.read().splitlines()
    return [object_from(line) for line in lines[-2000:]], bool(start or len(lines) > 2000)


def codex_item(item):
    kind = item.get("type", "").lower()
    if kind in ("usermessage", "agentmessage"):
        text = item.get("text") or "\n".join(
            x["text"] for x in item.get("content", [])
            if x.get("type") in ("text", "output_text") and isinstance(x.get("text"), str))
        if kind == "usermessage":
            images = [Path(x["path"]).name for x in item.get("content", [])
                      if x.get("type") == "localImage" and isinstance(x.get("path"), str)]
            if images:
                text = ("图片 · " + "、".join(images[:8]) + "\n\n" + text).strip()
        entry = message("user" if kind == "usermessage" else "assistant", text)
        if entry and item.get("phase") == "final_answer":
            entry["final"] = True
        if entry and item.get("phase") == "commentary":
            entry["progress"] = True
        return entry
    return events.codex_tool(item)


def codex(row, limit=48):
    sid = store.session_uuid(row["sessionId"])
    db = Path(row["codexHome"]) / "thread_history_1.sqlite"
    if db.is_file():
        try:
            with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=.25)) as conn:
                columns = {r[1] for r in conn.execute("PRAGMA table_info(thread_items)")}
                stamp = "created_at_ms" if "created_at_ms" in columns else "NULL"
                ids = "item_id, turn_id" if {"item_id", "turn_id"} <= columns else "NULL, NULL"
                compressions = conn.execute("""
                    SELECT COUNT(*) FROM thread_items WHERE thread_id=? AND item_type='contextCompaction'
                """, (sid,)).fetchone()[0]
                items = conn.execute(f"""
                    SELECT {stamp}, {ids}, item_type, CASE WHEN length(CAST(item_json AS BLOB))<=? THEN item_json END
                    FROM thread_items WHERE thread_id=? AND item_type IN
                      ('userMessage','agentMessage','commandExecution','fileChange','webSearch','mcpToolCall',
                       'contextCompaction','imageView','plan')
                    ORDER BY rollout_ordinal DESC LIMIT ?
                """, (MAX_ITEM, sid, LIMIT + 1)).fetchall()
            if items:
                rows = []
                for at, eid, turn, kind, raw in reversed(items[:LIMIT]):
                    entry = codex_item(object_from(raw) or {"type": kind})
                    if entry and isinstance(at, int):
                        entry["at"] = at
                    if entry and eid:
                        entry.update(eid=eid, turn=turn)
                    rows.append(entry)
                number = compressions
                for entry in reversed(rows):
                    if entry and entry.get("role") == "compact":
                        entry["text"] = f"上下文已压缩 · 第 {number} 次"
                        number -= 1
                return dict(pack(rows, len(items) > LIMIT, limit), meta={"compressions": compressions})
        except sqlite3.Error:
            pass
    path = history.codex_rollout_path(row["codexHome"], sid)
    if not path:
        raise ValueError("missing rollout")
    records, older = tail(path)
    messages = [r["payload"] for r in records if r.get("type") == "event_msg"
              and isinstance(r.get("payload"), dict)]
    # Response items can contain injected context. Prefer the UI events only.
    rows = []
    previous = None
    for event in messages:
        kind = event.get("type")
        if kind == "item_completed" and isinstance(event.get("item"), dict):
            entry = codex_item(event["item"])
        elif kind == "context_compacted":
            entry = events.codex_tool(event)
        elif kind in ("user_message", "agent_message"):
            entry = message("user" if kind == "user_message" else "assistant", event.get("message"))
        else:
            continue
        if not entry:
            continue
        # Old and new clients can emit both encodings for a single message.
        if not (previous and previous[0] != kind and previous[1] == entry):
            rows.append(entry)
        previous = (kind, entry)
    return pack(rows, older, limit)


def agy(row, limit=48):
    sid = store.session_uuid(row["sessionId"])
    root = Path.home() / ".gemini/antigravity-cli/brain"
    path = root / sid / ".system_generated/logs/transcript.jsonl"
    try:
        records, older = tail(path)
    except FileNotFoundError:
        # CLI creates a new conversation's transcript on the first turn.
        return pack([])
    rows = []
    meta = {}
    for item in records:
        content = item.get("content") or ""
        if item.get("type") == "USER_INPUT":
            if "<USER_REQUEST>" in content:
                content = content.split("<USER_REQUEST>", 1)[1].split("</USER_REQUEST>", 1)[0]
            rows.append(message("user", content.split("<ADDITIONAL_METADATA>", 1)[0]))
        elif item.get("type") == "PLANNER_RESPONSE":
            rows.append(message("assistant", content))
            meta = events.model_meta(item.get("model"), item.get("effort")) or meta
        elif item.get("type") == "GENERIC" and isinstance(item.get("exit_code"), int):
            rows.append(events.operation("执行命令", events.command_label(item.get("command"))
                                         or "Antigravity 终端", item))
        elif item.get("type") in ("CONTEXT_COMPACTION", "CONTEXT_COMPACTED"):
            rows.append({"role": "compact", "text": "上下文已压缩"})
        else:
            continue
        if rows[-1]:
            stamp = events.millis(item.get("created_at"))
            if stamp:
                rows[-1]["at"] = stamp
            if item.get("step_index") is not None:
                rows[-1]["eid"] = str(item["step_index"])
    return dict(pack(rows, older, limit), meta=meta)


def mcode(row, limit=48):
    sid = row["sessionId"]
    if not re.fullmatch(r"mvs_[0-9a-f]{32}", sid):
        raise ValueError("invalid session")
    with history.mcode_database(row) as conn:
        records = conn.execute("""
            SELECT m.role, CASE WHEN length(CAST(m.data_json AS BLOB))<=? THEN m.data_json END
            FROM local_runtime_message_rows m JOIN local_runtime_sessions s ON s.session_id=m.session_id
            WHERE m.session_id=? AND s.workspace_dir=? AND m.role IN ('user','assistant')
            ORDER BY m.id DESC LIMIT ?
        """, (MAX_ITEM, sid, row["cwd"], LIMIT + 1)).fetchall()
        try:
            queued = conn.execute("""SELECT COUNT(*) FROM local_runtime_queue_items
                WHERE session_id=? AND status NOT IN ('completed','cancelled','failed','delivered')""",
                (sid,)).fetchone()[0]
        except sqlite3.OperationalError:
            queued = 0  # Older runtimes have no queue table.
    rows = []
    meta = {"queued": queued} if queued else {}
    for role, raw in reversed(records[:LIMIT]):
        item = object_from(raw)
        entry = message(role, item.get("msg_content"))
        if entry and isinstance(item.get("timestamp"), int):
            entry["at"] = item["timestamp"]
        if entry and item.get("msg_id"):
            entry["eid"] = item["msg_id"]
        turn = item.get("turn_id") or item.get("turnId")
        if entry and turn:
            entry["turn"] = turn
        if entry and role == "assistant" and item.get("finish_reason") == "stop" and not item.get("tool_calls"):
            entry["final"] = True
        rows.append(entry)
        if role == "assistant":
            stats = item.get("context_usage") or {}
            info = item.get("context_usage_telemetry") or {}
            meta.update(events.model_meta(info.get("model"), info.get("effort"),
                        stats.get("used_tokens"), stats.get("context_window_tokens")))
            for call in (item.get("tool_calls") or [])[:32]:
                op = events.mcode_tool(call)
                if turn:
                    op["turn"] = turn
                if call.get("tool_call_id"):
                    op["eid"] = call["tool_call_id"]
                rows.append(op)
    return dict(pack(rows, len(records) > LIMIT, limit), meta=meta)


def binding(address, created, app):
    if not re.fullmatch(r"t[a-z0-9]+", address):
        raise ValueError("not local")
    term = store.hc_get(address, timeout=2)
    status = term.get("status") or {}
    if (term.get("address") != address or term.get("created_ms") != created
            or not term.get("reported") or status.get("app") != app):
        raise ValueError("terminal changed")
    agent = "agy" if app == "antigravity" else app
    row = dormancy.match_instance(term, dormancy.records())
    if (not row or row.get("agent") != agent or row.get("state") != "running"
            or agent not in store.AGENTS or not row.get("cwd") or row["cwd"] != term.get("cwd")):
        raise ValueError("unmanaged terminal")
    if agent == "agy":
        # The launcher emits the presence ID over OSC but does not always
        # persist it. A resumed agent can change conversations in place.
        sid = history.agy_id(row["childPid"])
        if sid:
            row = dict(row, sessionId=sid)
        else:
            # A fresh AGY CLI has no presence lock until its first request.
            # The welcome screen is the identity proof for that one blank turn.
            screen = store.rpc("terminal.read", dict(
                terminal=address, lines=0, caller=f"ppid:{os.getppid()}"), timeout=2)
            if (screen.get("how") != "screen" or screen.get("complete") is not True
                    or not history.empty_prompt("agy", screen.get("text") or "")):
                raise ValueError("ambiguous agy conversation")
            row = dict(row, sessionId=None)
    if agent == "mcode" and not row.get("sessionId"):
        if term.get("turn") != 1 or status.get("state") != "idle":
            raise ValueError("unregistered mcode session")
        dormancy.empty_prompt(address, row)
    identity = [address, created, agent, row["instanceId"], row.get("sessionId")]
    draft = sha256(json.dumps(identity).encode()).hexdigest()
    row = dict(row, draft=draft, statusAt=term.get("status_ms"))
    identity.extend([row["generation"], row["childPid"]])
    token = sha256(json.dumps(identity).encode()).hexdigest()
    return row, token, status.get("state")


def check_input(address, row):
    """Sending is allowed during a turn. Do not apply the sleep eligibility rules."""
    screen = store.rpc("terminal.read", dict(terminal=address, lines=0,
                       caller=f"ppid:{os.getppid()}"), timeout=2)
    if screen.get("how") != "screen" or not screen.get("complete"):
        return "无法读取终端输入栏，请在 TUI 检查"
    text = screen.get("text") or ""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    agent = row["agent"]
    if agent == "codex":
        # A busy CLI can have task notices above the prompt and a wrapped
        # status line below. Only the prompt and its own footer identify it.
        i = next((i for i in range(len(lines)-1, -1, -1) if lines[i].startswith("›")), -1)
        if i >= 0 and lines[i] != "› Ask Codex to do anything":
            return "终端已有输入或正在选择选项，请先在 TUI 处理"
        if i >= 0 and i + 1 < len(lines) and history._CODEX_STATUS_RE.match(lines[i+1]):
            if any("[Image #" in line for line in lines[max(0,i-2):i+1]):
                return "终端已有图片，请先在 TUI 处理"
            if len(lines) - i <= 9:
                return None
    elif agent == "mcode":
        if not row.get("sessionId"):
            if history.empty_prompt("mcode", text, blank=True):
                return None
        else:
            # mcode_title() intentionally rejects working, queued and busy
            # sessions for sleep. For chat verify the same ID, cwd and title.
            with history.mcode_database(row) as conn:
                title = conn.execute("""SELECT title FROM local_runtime_sessions
                    WHERE session_id=? AND workspace_dir=? AND archived=0
                    AND title IN (SELECT title FROM local_runtime_sessions WHERE workspace_dir=?
                    AND archived=0 GROUP BY title HAVING COUNT(*)=1)""",
                    (row["sessionId"], row["cwd"], row["cwd"])).fetchone()
            if title and title[0] and history.empty_prompt("mcode", chat_menu.prompt(text), title[0], row=row):
                return None
    elif history.empty_prompt(agent, text):
        return None
    return "未识别到空白输入栏，请在 TUI 检查草稿或菜单"


def snapshot(address, created, app, expected="", count="48"):
    row, token, state = binding(address, int(created), app)
    if expected and count in ("skills", "picker") and token == expected:
        if count == "skills":
            return {"skills": chat_menu.skills(row)}
        return {"picker": chat_menu.screen(address, row["agent"]).get("picker"), "state": state}
    if expected:
        if token != expected:
            return {"ready": False, "reason": "会话已变更，请核对后重试"}
        if state not in ("idle", "working", "done"):
            return {"ready": False, "reason": "终端正等待确认，请在 TUI 处理"}
        reason = check_input(address, row)
        if reason:
            return {"ready": False, "reason": reason}
        _, latest, status = binding(address, int(created), app)
        if latest != expected or status != state:
            return {"ready": False, "reason": "对话状态刚刚变化，请重试"}
        return {"ready": True, "state": status}
    limit = min(192, max(48, int(count)))
    data = {"rows": [], "older": False}
    if row.get("sessionId"):
        data = {"codex": codex, "agy": agy, "mcode": mcode}[row["agent"]](row, limit)
        if row["agent"] == "codex":
            path = history.codex_rollout_path(row["codexHome"], row["sessionId"])
            data.setdefault("meta", {}).update(events.codex_meta(row, path))
    latest, current, state = binding(address, int(created), app)
    options = row.get("helperOptions") or {}
    data["meta"] = {**events.model_meta(options.get("model"), options.get("effort")), **data.get("meta", {})}
    if latest["draft"] != row["draft"]:
        raise ValueError("session changed")
    meta = data["meta"]
    if state != "working":
        meta.pop("activity", None)
        meta.update(chat_menu.screen(address, row["agent"]))
    if state == "working":
        meta["since"] = latest.get("statusAt")
        events.pending(meta, data["rows"])
        try:
            screen = store.rpc("terminal.read", dict(terminal=address, lines=0,
                               caller=f"ppid:{os.getppid()}"), timeout=.5)
            activity = events.activity(screen.get("text") or "")
            if activity and (not meta.get("activity") or activity == "正在压缩上下文"):
                meta["activity"] = activity
        except (ValueError, OSError, store.StoreError, subprocess.SubprocessError):
            pass
    # Stable GPUI text IDs preserve selection when earlier rows are loaded.
    occurrences = {}
    data["rows"] = events.fold_history(data["rows"], state in ("idle", "done"))
    for item in reversed(data["rows"]):
        # The start of a folded process can change when loading earlier pages.
        first = item["items"][-1] if item["role"] == "process" else item
        if first["role"] == "tools":
            first = first["items"][0]
        identity = [item["role"], item.get("eid") or first.get("eid") or first]
        digest = sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()[:20]
        occurrences[digest] = occurrences.get(digest, 0) + 1
        item["key"] = f"{digest}-{occurrences[digest]}"
    return dict(data, token=current, draft=row["draft"])


if __name__ == "__main__":
    try:
        result = snapshot(*sys.argv[1:])
    except (ValueError, KeyError, OSError, TypeError, AttributeError, sqlite3.Error, store.StoreError,
            subprocess.SubprocessError, dormancy.Refused):
        result = {"error": True}
    print(json.dumps(result, ensure_ascii=False))
