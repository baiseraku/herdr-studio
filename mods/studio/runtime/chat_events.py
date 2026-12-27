"""User-visible execution details. Never project raw output, prompts or reasoning."""
from datetime import datetime
from pathlib import Path
import json
import re
import shlex
import sqlite3
from contextlib import closing


def safe(value, size=160):
    if not isinstance(value, str):
        return ""
    value = " ".join(value.split())
    if re.search(r"(?i)(authorization|bearer\s|password|secret|token[=:]|api[-_]?key|sk-[\w-]{10})", value):
        return "已隐藏敏感参数"
    return value[:size] + ("…" if len(value) > size else "")


def command_label(value):
    # Show operations and file operands, never paste shell source, inline
    # programs, heredoc bodies, environment assignments or arbitrary flags.
    if not isinstance(value, str):
        return ""
    if re.match(r"^(?:/[\w/]+/)?(?:ba|z)?sh -[a-z]*c ", value):
        try:
            value = shlex.split(value)[2]
        except (ValueError, IndexError):
            return ""
    if "<<" in value.partition("\n")[0] and "\n" in value:
        # Only expose the interpreter and recognizable file operands.
        runner = value.split(maxsplit=1)[0]
        if runner in ("python3", "python", "node", "swift", "/usr/bin/python3"):
            names = re.findall(r"""(?:Path|open|readFileSync)\(\s*["'](?:[\w./-]*/)?([\w.-]{1,65}\.(?:py|js|ts|swift|md|cjs|json|txt))["']""", value[:12000])
            suffix = " · " + "、".join(dict.fromkeys(names[:3])) if names else ""
            return safe(Path(runner).name + " 内联脚本" + suffix)
    labels = []
    for chunk in re.split(r"[;|&]+", value.split("\n", 1)[0].split("<<", 1)[0])[:5]:
        try:
            words = shlex.split(chunk)
        except ValueError:
            continue
        if not words:
            continue
        name = Path(words[0]).name
        if name not in ("git rg grep sed awk cat tail head ls find wc du stat file diff cut sort uniq "
                        "python python3 node npm pnpm yarn bash zsh sh swift swiftc cargo go pytest "
                        "make cmake tsc bun pip curl wget cd mkdir cp mv rm touch chmod ps date pwd "
                        "sips herdr-app hc xcodebuild sqlite3 echo printf which open unzip tar").split():
            continue
        label = [name]
        for i, arg in enumerate(words[1:]):
            if arg in ("-c", "-e", "--eval", "-H", "--header", "-d", "--data"):
                break
            if not re.fullmatch(r"[\w./@+-]{1,110}", arg) or arg.startswith("-"):
                continue
            if not i and name in ("git", "cargo", "npm", "pnpm", "go", "herdr-app", "hc", "make", "yarn"):
                if re.fullmatch(r"[a-z-]{1,24}", arg):
                    label.append(arg)
            elif re.search(r"\.(?:jsx?|tsx?|cjs|mjs|py|md|toml|swift|rs|sh|css|html|json|go|pdf|txt|png)$", arg):
                label.append(Path(arg).name)
            if len(label) >= 3:
                break
        labels.append(" ".join(label))
    return safe("  ·  ".join(labels[:3]))


def operation(name, detail="", item=None):
    data = item or {}
    row = {"role": "tool", "text": safe(name, 85) or "工具调用", "detail": safe(detail, 240)}
    code = data.get("exitCode", data.get("exit_code"))
    state = data.get("status")
    if isinstance(code, int):
        row.update(code=code, state="ok" if code == 0 else "failed")
    elif state in ("completed", "success", "succeeded"):
        row["state"] = "ok"
    elif state in ("failed", "declined", "error", "cancelled"):
        row["state"] = "failed"
    elif state in ("queued", "pending", "waiting", "pending_approval"):
        row["state"] = "pending"
    elif state in ("running", "inProgress", "in_progress"):
        row["state"] = "running"
    return row


def codex_tool(item):
    kind = item.get("type", "").lower()
    if kind == "commandexecution":
        return operation("执行命令", command_label(item.get("command")) or "Shell 脚本", item)
    if kind == "filechange":
        paths = [Path(c["path"]).name for c in item.get("changes", []) if isinstance(c.get("path"), str)]
        return operation("修改文件", "、".join(paths[:6]), item)
    if kind == "imageview":
        return operation("查看图片", Path(item.get("path") or "").name, item)
    if kind == "mcptoolcall":
        return operation("MCP", " / ".join(filter(None, [item.get("server"), item.get("tool")])), item)
    if kind == "websearch" or (kind == "extension" and item.get("kind") == "web_search"):
        return operation("搜索网页", safe(item.get("query")), item)
    if kind in ("contextcompaction", "context_compacted"):
        return {"role": "compact", "text": "上下文已压缩"}
    if kind == "plan":
        return {"role": "assistant", "name": "执行计划", "text": str(item.get("text") or "")[:2400]}


def mcode_tool(call):
    raw = call.get("tool_call_args")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (ValueError, RecursionError):
            raw = {}
    args = raw if isinstance(raw, dict) else {}
    path = args.get("file_path") or args.get("path")
    detail = command_label(args.get("command"))
    if not detail and isinstance(path, str):
        detail = Path(path).name
    if not detail:
        detail = safe(args.get("query") or args.get("pattern") or args.get("skill"))
    description = safe(args.get("description"), 100)
    if description and description != detail:
        detail = " · ".join(filter(None, [description, detail]))
    status = call.get("tool_call_status")
    labels = {"0": "pending", "1": "running", "2": "completed", "3": "failed", "4": "cancelled"}
    return operation(call.get("tool_name"), detail, {"status": labels.get(str(status), status)})


def millis(stamp):
    if isinstance(stamp, str):
        try:
            return int(datetime.fromisoformat(stamp.replace("Z", "+00:00")).timestamp() * 1000)
        except (ValueError, OverflowError, OSError):
            pass


def model_meta(model=None, effort=None, used=None, window=None):
    result = {}
    if isinstance(model, str) and re.fullmatch(r"[\w./:+-]{1,160}", model):
        result["model"] = model
        if not effort and model.lower().endswith(("-low", "-medium", "-high", "-xhigh", "-max")):
            effort = model.split("-")[-1]
    if effort in ("none", "minimal", "low", "medium", "high", "xhigh", "max", "auto"):
        result["effort"] = effort
    if isinstance(window, int) and window > 0 and isinstance(used, int) and used >= 0:
        result.update(used=used, window=window)
    return result


def waiting_tool(lines):
    # A tool can be in flight before the history projection has a tool row.
    # Match the latest call before its result. Only expose the name.
    for line in reversed(lines[-128:]):
        head = line[:180]
        if any(k in head for k in (b'"task_started"', b'"task_complete"', b'"token_count"',
                                    b'"function_call_output"', b'"custom_tool_call_output"')):
            return None
        if b'"function_call"' not in head and b'"custom_tool_call"' not in head:
            continue
        if len(line) > 524288:
            return None
        try:
            event = json.loads(line)
            tool = event["payload"]
            if event["type"] == "response_item" and tool["type"] in ("function_call", "custom_tool_call"):
                name = tool.get("name", "")
                if isinstance(name, str) and re.fullmatch(r"[\w.-]{1,110}", name):
                    return name
        except (KeyError, TypeError, ValueError, RecursionError):
            continue
    return None


def codex_meta(row, path):
    meta = {}
    state = Path(row["codexHome"]) / "state_5.sqlite"
    if state.is_file():
        try:
            with closing(sqlite3.connect(state.as_uri()+"?mode=ro", uri=True, timeout=.1)) as conn:
                found = conn.execute("SELECT model,reasoning_effort FROM threads WHERE id=?",
                                     (row["sessionId"],)).fetchone()
            if found:
                meta.update(model_meta(*found))
        except sqlite3.Error:
            pass
    if not path:
        return meta
    # Only decode the most recent matching records in the bounded tail.
    with path.open("rb") as stream:
        stream.seek(max(0, stream.seek(0, 2) - 4194304))
        lines = stream.read().splitlines()
    waiting = waiting_tool(lines)
    if waiting:
        meta["activity"] = "等待工具返回 · " + waiting
    seen = set()
    for line in reversed(lines):
        if len(line) > 524288:
            continue
        kind = next((k for k in (b'turn_context', b'token_count') if k not in seen and k in line[:160]), None)
        if not kind:
            continue
        try:
            rec = json.loads(line)
            pl = rec["payload"]
            if rec["type"] == "turn_context":
                meta.update(model_meta(pl.get("model"), pl.get("effort")))
            elif rec["type"] == "event_msg" and pl["type"] == "token_count":
                info = pl["info"]
                meta.update(model_meta(used=info["last_token_usage"]["total_tokens"],
                                       window=info["model_context_window"]))
            else:
                continue
            seen.add(kind)
            if len(seen) == 2:
                break
        except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
            continue
    return meta


def fold_history(rows, finished):
    """Collapse only public progress and tool groups leading up to a final reply."""
    folded, pending = [], []

    def flush():
        if pending:
            folded.append({"role": "process", "items": pending.copy(),
                           "count": sum(r.get("count", 0) for r in pending)})
        pending.clear()

    if finished and rows and rows[-1]["role"] == "assistant" and not rows[-1].get("progress"):
        rows[-1]["final"] = True
    # Some CLI transcripts do not label final answers. Only infer the last
    # reply of an earlier exchange if a later user request follows it.
    next_user = False
    for row in reversed(rows):
        if row["role"] in ("user", "helper"):
            next_user = True
        elif row["role"] != "compact":
            if next_user and row["role"] == "assistant" and not row.get("progress") and not row.get("turn"):
                row["final"] = True
            next_user = False
    completed = {r["turn"] for r in rows if r.get("turn") and r.get("final")}
    done = False
    for row in reversed(rows):
        if row.get("final"):
            done = True
        elif row["role"] in ("tools", "assistant"):
            row["fold"] = done or row.get("turn") in completed
        elif row["role"] in ("user", "helper"):
            done = False
    for row in rows:
        if row.pop("fold", False):
            pending.append(row)
        else:
            flush()
            folded.append(row)
    flush()
    return folded


def activity(text):
    # Only read activity lines near the bottom of the terminal. Never forward
    # terminal text (it may contain drafts, approval contents or tool output).
    lines = [x.strip() for x in text.splitlines() if x.strip()][-15:]
    for line in reversed(lines):
        if line.startswith(("›", ">")):
            continue
        for pattern, label in (
            (r"compacting (?:conversation|context)|正在压缩上下文", "正在压缩上下文"),
            (r"waiting (?:for|on) (?:a |the )?(?:tool|function)|等待工具(?:调用|执行|返回)", "等待工具返回"),
            (r"queued (?:messages?|for tool)|\d+ (?:in queue|queued)|排队等待|队列中", "排队中"),
            (r"retrying (?:model|request)|reconnecting", "正在重试连接"),
        ):
            if re.search(pattern, line, re.I):
                return label
    return ""


def pending(meta, rows):
    latest = rows[-1] if rows else {}
    if latest.get("role") != "tools":
        return
    tools = [op for op in latest["items"] if op.get("state") in ("pending", "running")]
    if tools:
        op = tools[-1]
        label = "排队等待工具" if op["state"] == "pending" else "等待工具返回"
        meta["activity"] = label + " · " + (op["detail"] or op["text"])
