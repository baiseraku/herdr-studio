"""Read a bounded projection of a managed local CLI conversation for Studio."""
from contextlib import closing
from hashlib import sha256
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import dormancy, history, store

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
    if role == "user" and text.startswith('<hc from="'):
        label = re.match(r'<hc from="([^"]+)"[^>]*>', text)
        if label:
            return {"role": "helper", "name": excerpt(label[1], 60),
                    "text": re.sub(r"</hc>$", "", text[label.end():]).strip()}
    if text:
        return {"role": role, "text": text}


def tool(name, detail=""):
    return {"role": "tool", "text": excerpt(name, 100) or "工具调用",
            "detail": excerpt(detail, 350)}


def pack(entries, older=False):
    # Group adjacent operations. Never return tool output, arguments, reasoning,
    # system/developer instructions or the complete underlying record.
    rows = []
    for item in entries:
        if not item:
            continue
        if item["role"] != "tool":
            rows.append(item)
            continue
        if not rows or rows[-1]["role"] != "tools":
            rows.append({"role": "tools", "items": [], "count": 0})
        group = rows[-1]
        group["count"] += 1
        group["items"] = (group["items"] + [item])[-12:]
    total = 0
    for i in range(len(rows) - 1, -1, -1):
        total += len(json.dumps(rows[i], ensure_ascii=False))
        if total > 56000 or len(rows) - i > 48:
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
        return message("user" if kind == "usermessage" else "assistant", text)
    if kind == "commandexecution":
        # Commands can include user data, heredocs or secrets. Show status only.
        code = item.get("exitCode", item.get("exit_code"))
        return tool("执行命令", "退出码 " + str(code) if isinstance(code, int) else "")
    if kind == "filechange":
        paths = [Path(c["path"]).name for c in item.get("changes", []) if isinstance(c.get("path"), str)]
        return tool("修改文件", "、".join(paths[:5]))
    if kind == "mcptoolcall":
        return tool("MCP", item.get("tool"))
    if kind == "websearch" or (kind == "extension" and item.get("kind") == "web_search"):
        return tool("搜索网页")


def codex(row):
    sid = store.session_uuid(row["sessionId"])
    db = Path(row["codexHome"]) / "thread_history_1.sqlite"
    if db.is_file():
        try:
            with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=.25)) as conn:
                items = conn.execute("""
                    SELECT item_type, CASE WHEN length(CAST(item_json AS BLOB))<=? THEN item_json END
                    FROM thread_items WHERE thread_id=? AND item_type IN
                      ('userMessage','agentMessage','commandExecution','fileChange','webSearch','mcpToolCall')
                    ORDER BY rollout_ordinal DESC LIMIT ?
                """, (MAX_ITEM, sid, LIMIT + 1)).fetchall()
            if items:
                return pack((codex_item(object_from(raw) or {"type": kind})
                             for kind, raw in reversed(items[:LIMIT])), len(items) > LIMIT)
        except sqlite3.Error:
            pass
    path = history.codex_rollout_path(row["codexHome"], sid)
    if not path:
        raise ValueError("missing rollout")
    records, older = tail(path)
    events = [r["payload"] for r in records if r.get("type") == "event_msg"
              and isinstance(r.get("payload"), dict)]
    # Response items can contain injected context. Prefer the UI events only.
    rows = []
    previous = None
    for event in events:
        kind = event.get("type")
        if kind == "item_completed" and isinstance(event.get("item"), dict):
            entry = codex_item(event["item"])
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
    return pack(rows, older)


def agy(row):
    sid = store.session_uuid(row["sessionId"])
    root = Path.home() / ".gemini/antigravity-cli/brain"
    path = root / sid / ".system_generated/logs/transcript.jsonl"
    try:
        records, older = tail(path)
    except FileNotFoundError:
        # CLI creates a new conversation's transcript on the first turn.
        return pack([])
    rows = []
    for item in records:
        content = item.get("content") or ""
        if item.get("type") == "USER_INPUT":
            if "<USER_REQUEST>" in content:
                content = content.split("<USER_REQUEST>", 1)[1].split("</USER_REQUEST>", 1)[0]
            rows.append(message("user", content.split("<ADDITIONAL_METADATA>", 1)[0]))
        elif item.get("type") == "PLANNER_RESPONSE":
            rows.append(message("assistant", content))
        elif item.get("type") == "GENERIC" and isinstance(item.get("exit_code"), int):
            rows.append(tool("执行命令", "退出码 " + str(item["exit_code"])))
    return pack(rows, older)


def mcode(row):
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
    rows = []
    for role, raw in reversed(records[:LIMIT]):
        item = object_from(raw)
        rows.append(message(role, item.get("msg_content")))
        if role == "assistant":
            for call in (item.get("tool_calls") or [])[:32]:
                rows.append(tool(call.get("tool_name")))
    return pack(rows, len(records) > LIMIT)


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
        row = dict(row, sessionId=history.agy_id(row["childPid"]))
        if not row["sessionId"]:
            raise ValueError("ambiguous agy conversation")
    if agent == "mcode" and not row.get("sessionId"):
        if term.get("turn") != 1 or status.get("state") != "idle":
            raise ValueError("unregistered mcode session")
        dormancy.empty_prompt(address, row)
    identity = [address, created, agent, row["instanceId"], row.get("sessionId")]
    draft = sha256(json.dumps(identity).encode()).hexdigest()
    row = dict(row, draft=draft)
    identity.extend([row["generation"], row["childPid"], term.get("turn")])
    token = sha256(json.dumps(identity).encode()).hexdigest()
    return row, token, status.get("state")


def snapshot(address, created, app, expected=""):
    row, token, state = binding(address, int(created), app)
    if expected:
        if token != expected or state != "idle":
            return {"ready": False}
        # Do not queue behind a TUI draft, approval or picker. Core checks
        # idle again at delivery, but cannot atomically compare a CLI ID.
        dormancy.empty_prompt(address, row)
        _, latest, status = binding(address, int(created), app)
        return {"ready": latest == expected and status == "idle"}
    data = {"rows": [], "older": False}
    if row.get("sessionId"):
        data = {"codex": codex, "agy": agy, "mcode": mcode}[row["agent"]](row)
    latest, current, _ = binding(address, int(created), app)
    if latest["draft"] != row["draft"]:
        raise ValueError("session changed")
    return dict(data, token=current, draft=row["draft"])


if __name__ == "__main__":
    try:
        result = snapshot(*sys.argv[1:])
    except (ValueError, KeyError, OSError, TypeError, AttributeError, sqlite3.Error, store.StoreError,
            subprocess.SubprocessError, dormancy.Refused):
        result = {"error": True}
    print(json.dumps(result, ensure_ascii=False))
