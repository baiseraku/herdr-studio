"""SessionStart hook handler and installer for Codex and MiniMax Code."""
import json
import os
from pathlib import Path
import re
import shlex
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import history, store


def register_codex(event):
    instance = os.getenv("STUDIO_INSTANCE_ID") or os.getenv("FERRET_CODEX_INSTANCE_ID")
    if not instance:
        return 0
    cwd = event.get("cwd")
    if cwd is not None and (not isinstance(cwd, str) or not os.path.isabs(cwd)):
        return 1
    sid = store.session_uuid(event.get("session_id") or event.get("thread_id"))
    gen = os.getenv("STUDIO_CODEX_GENERATION") or os.getenv("FERRET_CODEX_GENERATION")
    store.register_codex_session(instance, sid, cwd=cwd, generation=gen)
    return 0


def register_mcode(event, pid):
    sid = event.get("session_id")
    if (event.get("hook_event_name") != "SessionStart" or not isinstance(sid, str)
            or not re.fullmatch(r"mvs_[a-f0-9]{32}", sid) or not event.get("cwd")):
        return 0
    event_cwd = Path(event["cwd"]).resolve()
    rows = store.load_instances()
    targets = [
        row for row in rows.values()
        if row.get("agent") == "mcode" and row.get("controllable")
        and row.get("childPid") == pid and row.get("state") == "running"
        and row.get("herdrAddress") and row.get("cwd")
        and Path(row["cwd"]).resolve() == event_cwd
    ]
    if not targets:
        instance_id = os.getenv("STUDIO_INSTANCE_ID") or os.getenv("FERRET_AGENT_INSTANCE_ID")
        candidate = rows.get(instance_id) if instance_id else None
        if (isinstance(candidate, dict) and candidate.get("agent") == "mcode"
                and candidate.get("controllable")
                and candidate.get("state") in ("starting", "running")
                and candidate.get("herdrAddress") and candidate.get("cwd")
                and Path(candidate["cwd"]).resolve() == event_cwd):
            targets = [candidate]
    if len(targets) != 1:
        return 0
    row, = targets
    status = store.control_socket(row["instanceId"], "status", 1.0)
    if (status.get("ok") and status.get("childPid") == pid
            and status.get("launcherPid") == row["launcherPid"] and pid == os.getppid()):
        def apply(entries, key):
            current = entries.get(key)
            if (current and current.get("state") in ("starting", "running")
                    and (current.get("childPid") == pid or current.get("state") == "starting")):
                current["sessionId"] = sid
        store.mutate_instance(row["instanceId"], apply)
    return 0


def _install_hook(root, command, backup_name, *, require_enabled,
                  legacy_marker=None, script_marker=None):
    path = Path(root) / "hooks.json"
    store.directory(root, private=not Path(root).exists())
    with store.locked(Path(root) / ".studio-hooks.lock", wait=True):
        raw = store.read_file(path, optional=True)
        if raw is not None:
            data = json.loads(raw)
        else:
            data = {"enabled": True, "hooks": {}} if require_enabled else {"hooks": {}}
        if not isinstance(data, dict):
            raise ValueError(f"{path} 格式无效")
        if require_enabled and data.get("enabled") is not True:
            raise ValueError("MiniMax 用户 Hook 未启用，未更改")
        hooks = data.get("hooks")
        if hooks is None:
            hooks = {}
            data["hooks"] = hooks
        elif not isinstance(hooks, dict):
            raise ValueError(f"{path} 格式无效")
        items = hooks.get("SessionStart")
        if items is None:
            items = []
            hooks["SessionStart"] = items
        elif not isinstance(items, list):
            raise ValueError(f"{path} 格式无效")
        handler = {"type": "command", "command": command, "timeout": 4}
        changed = False
        seen_handler = False
        filtered = []
        for entry in items:
            if not isinstance(entry, dict) or not isinstance(entry.get("hooks"), list):
                filtered.append(entry)
                continue
            kept = []
            for h in entry["hooks"]:
                cmd_str = str(h.get("command", "")) if isinstance(h, dict) else ""
                if legacy_marker and isinstance(h, dict) and legacy_marker in cmd_str:
                    changed = True
                    continue
                if h == handler:
                    if seen_handler:
                        changed = True
                        continue
                    seen_handler = True
                    kept.append(h)
                    continue
                if script_marker and isinstance(h, dict) and script_marker in cmd_str:
                    changed = True
                    continue
                kept.append(h)
            if len(kept) != len(entry["hooks"]):
                changed = True
            if kept:
                filtered.append(dict(entry, hooks=kept))
        items[:] = filtered
        if not seen_handler:
            items.append({"hooks": [handler]})
            changed = True
        if not changed:
            return False
        if raw is not None:
            backup = Path(root) / backup_name
            if not backup.exists():
                store.write_file(backup, raw)
        if raw != store.read_file(path, optional=True):
            raise ValueError("配置发生变化，请重试")
        encoded = (json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + "\n").encode("utf-8")
        store.write_file(path, encoded)
        return True


def install_codex(root=None, script=None):
    target = Path(root) if root else store.codex_home_path()
    entry = Path(script) if script else Path(__file__).resolve()
    cmd = f"/usr/bin/python3 -I -B {shlex.quote(str(entry))} --codex"
    return _install_hook(
        target, cmd, "hooks.json.before-studio", require_enabled=False,
        legacy_marker="/Applications/Ferret.app/Contents/Resources/codex_switch/session_hook.py",
        script_marker=str(entry),
    )


def install_mcode(root=None, script=None):
    target = Path(root) if root else Path(history.mcode_runtime(os.environ))
    entry = Path(script) if script else Path(__file__).resolve()
    cmd = f"/usr/bin/python3 -I -B {shlex.quote(str(entry))} --mcode"
    return _install_hook(
        target, cmd, "hooks.json.before-studio-sleep", require_enabled=True,
        legacy_marker="/Applications/Ferret.app/Contents/Resources/codex_switch/mcode_session.py",
        script_marker=str(entry),
    )


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    if args == ["--install-codex"]:
        changed = install_codex()
        print("已安装 Codex 会话登记" if changed else "Codex 会话登记已安装")
        return 0
    if args == ["--install-mcode"]:
        changed = install_mcode()
        print("已安装 MiniMax 会话登记" if changed else "MiniMax 会话登记已安装")
        return 0
    if args == ["--mcode"]:
        try:
            event = json.loads(sys.stdin.buffer.read(1024 * 1024))
            register_mcode(event, os.getppid())
        except (AttributeError, KeyError, TypeError, ValueError, OSError, store.StoreError):
            pass
        print("{}")
        return 0
    if args == ["--codex"] or not args:
        try:
            event = json.loads(sys.stdin.buffer.read(1024 * 1024).decode("utf-8"))
            return register_codex(event)
        except Exception:
            return 1
    sys.exit("Usage: session_hook.py [--codex|--mcode|--install-codex|--install-mcode]")


if __name__ == "__main__":
    sys.exit(main())
