"""Public local control CLI (protocol v1) for Studio-managed Herdr sessions."""
import argparse
from contextlib import nullcontext
import json
import os
from pathlib import Path
import subprocess
import sys

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import store

PROTOCOL = 1


def _paused_valid(row):
    try:
        pid = int(row["launcherPid"])
        if pid <= 1:
            return False
        os.kill(pid, 0)
        status = store.control_socket(row["instanceId"], "status", 1.0)
        return (status.get("ok") and status.get("status") in ("paused", "stopped")
                and status.get("launcherPid") == pid
                and status.get("sessionId") == row.get("sessionId")
                and not status.get("childPid"))
    except (OSError, ValueError, TypeError, KeyError, store.StoreError):
        return False


def cmd_version():
    launcher = str(Path(__file__).resolve().with_name("agent_launcher.py"))
    return dict(ok=True, protocol=PROTOCOL, launcher=launcher, agents=list(store.AGENTS))


def cmd_list(agent=None):
    rows = []
    for row in store.load_instances().values():
        if agent and row.get("agent", "codex") != agent:
            continue
        if not store.not_exited(row.get("launcherPid")):
            continue
        rows.append(dict(row, sleeping=store.sleeping(row)))
    return dict(ok=True, instances=rows)


def _expected_matches(row, expected):
    if expected is None:
        return True
    actual = row.get("helperOptions") or {}
    if any(actual.get(k) != expected.get(k) for k in ("require_mcp", "mcp_scope")):
        return False
    return all(actual.get(k) == v for k, v in expected.items())


def cmd_verify(agent, address, pid, expected=None):
    if agent not in store.AGENTS or not address or type(pid) is not int or pid < 2:
        return dict(ok=True, verified=False, sleeping=False)
    for row in store.load_instances().values():
        if row.get("agent", "codex") != agent or row.get("herdrAddress") != address:
            continue
        if not store.not_exited(row.get("launcherPid")):
            continue
        if store.sleeping(row):
            if pid == row.get("launcherPid"):
                if not _expected_matches(row, expected):
                    return dict(ok=True, verified=False, sleeping=False)
                return dict(ok=True, verified=True, sleeping=True,
                            instanceId=row.get("instanceId"),
                            launcherPid=row.get("launcherPid"), childPid=0)
            continue
        if (row.get("state") == "running" and pid in (row.get("launcherPid"), row.get("childPid"))
                and store.not_exited(row.get("childPid"))):
            if not _expected_matches(row, expected):
                return dict(ok=True, verified=False, sleeping=False)
            return dict(ok=True, verified=True, sleeping=False,
                        instanceId=row.get("instanceId"),
                        launcherPid=row.get("launcherPid"), childPid=row.get("childPid"))
    return dict(ok=True, verified=False, sleeping=False)


def cmd_discover(codex_home=None):
    target_home = str(store.codex_home_path(codex_home).resolve())
    records = [r for r in store.load_instances().values() if r.get("agent", "codex") == "codex"]
    paused = [r for r in records if r.get("state") == "paused" or r.get("childPid") == 0]
    entries = [r for r in records if r not in paused]
    seen = set()
    sessions = []
    available = True
    try:
        terminals = store.hc_list(timeout=4)
        if not isinstance(terminals, list):
            raise ValueError
    except (FileNotFoundError, ConnectionRefusedError, NotADirectoryError):
        terminals = []
        available = not any(store.not_exited(r.get("launcherPid")) for r in records)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, store.StoreError):
        terminals = []
        available = False

    dormant = set()
    for row in paused:
        pid = row.get("launcherPid")
        if isinstance(pid, int) and pid > 1:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                store.update_instance(row["instanceId"], None, expected=row, prune=False)
                continue
            except OSError:
                pass
        valid = _paused_valid(row)
        addr = row.get("herdrAddress") or "instance:" + row["instanceId"]
        if valid and store.sleeping(row):
            dormant.add((addr, row["studioSleep"]["created"]))
            continue
        sessions.append(dict(
            row, herdrAddress=addr, parentAddress=None, name=addr,
            state="paused" if valid else "unknown", role="managed_main",
            canAutoRestore=bool(valid),
            blockingReason=None if valid else "launcher_unavailable",
        ))

    for brief in terminals:
        addr = brief.get("address")
        if (addr, brief.get("created_ms")) in dormant:
            continue
        if not addr or brief.get("state") in ("finished", "exited", "dead"):
            continue
        if any(s["herdrAddress"] == addr for s in sessions):
            continue
        agent = str(brief.get("agent") or "").lower()
        if (agent and "codex" not in agent
                and not any(r.get("herdrAddress") == addr for r in entries)
                and agent not in ("python", "python3")):
            continue
        try:
            detail = store.hc_get(addr, timeout=4)
            if not isinstance(detail, dict):
                raise ValueError
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, store.StoreError):
            detail = {"status": "unknown"}
            available = False
        fg = detail.get("foreground") or {}
        status = detail.get("status") or brief.get("status") or {}
        app = status.get("app") if isinstance(status, dict) else None
        state = status.get("state") if isinstance(status, dict) else status
        if not state:
            state = detail.get("state") or brief.get("state")
        if not state or state == "live":
            state = "unknown"
        match = None
        for row in entries:
            by_address = row.get("herdrAddress") == addr
            child = row.get("childPid")
            if child == 0:
                continue
            if fg.get("pid") and (child or row.get("launcherPid")):
                matches = (fg["pid"] in (child, row.get("launcherPid"))
                           and (not row.get("herdrAddress") or by_address))
            else:
                matches = by_address or (not row.get("herdrAddress") and row.get("launcherPid")
                                         and row["launcherPid"] == detail.get("pid"))
            if matches and row["instanceId"] not in seen:
                match = row
                break
        if not match and not any("codex" in str(s).lower()
                                 for s in (agent, app, fg.get("name"), detail.get("agent"))):
            continue
        row = match or {}
        if match:
            seen.add(row["instanceId"])
        parent = detail.get("parent") or brief.get("parent")
        role = "helper" if parent else ("managed_main" if match else "unmanaged_main")
        state = store.agent_state(state)
        settled = state == "idle"
        restorable = bool(match and settled and row.get("state") == "running" and row.get("childPid"))
        reason = None if settled else state
        if match and not restorable and not reason:
            reason = "unverified_terminal"
        sessions.append(dict(
            herdrAddress=addr, parentAddress=parent,
            name=detail.get("name") or brief.get("name") or addr,
            cwd=fg.get("cwd") or detail.get("cwd") or brief.get("cwd"),
            state=state, role=role, instanceId=row.get("instanceId"),
            sessionId=row.get("sessionId"), launcherPid=row.get("launcherPid"),
            codexHome=row.get("codexHome"),
            childPid=row.get("childPid") or fg.get("pid"),
            canAutoRestore=restorable, blockingReason=reason,
        ))

    for row in entries:
        if row["instanceId"] not in seen:
            if not store.not_exited(row.get("launcherPid")):
                store.update_instance(row["instanceId"], None, expected=row, prune=False)
                continue
            addr = row.get("herdrAddress")
            existing = next((s for s in sessions if addr and s.get("herdrAddress") == addr), None)
            if existing:
                existing.update(canAutoRestore=False, blockingReason="unverified_terminal")
                continue
            sessions.append(dict(
                row, parentAddress=None, name=row["instanceId"], state="unknown",
                role="managed_main", canAutoRestore=False,
                blockingReason="unverified_terminal",
            ))

    for item in sessions:
        if not item.get("herdrAddress"):
            item["herdrAddress"] = "instance:" + item["instanceId"]
        if item.get("instanceId") and item.get("codexHome") != target_home:
            item.update(canAutoRestore=False, blockingReason="CODEX_HOME 不一致")
    count = sum(bool(s["blockingReason"]) for s in sessions)
    return dict(
        ok=True, hcAvailable=available, allIdle=available and count == 0,
        blockingCount=count,
        managedRestorableCount=sum(s["canAutoRestore"] for s in sessions),
        sessions=sessions,
    )


def cmd_control(action, instances, timeout=8.0, expected=None):
    if action not in ("stop_for_switch", "resume", "status"):
        raise store.StoreError("invalid_action")
    targets = list(dict.fromkeys(instances))
    for instance in targets:
        store.valid_instance(instance)
    results = []
    for instance in targets:
        result = dict(instanceId=instance, ok=False, status="error",
                      sessionId=None, childPid=None, error=None)
        try:
            budget = timeout.get(instance, 8.0) if isinstance(timeout, dict) else float(timeout)
            checks = (expected or {}).get(instance)
            with store.lifecycle_lock() if action != "status" else nullcontext():
                row = store.lookup_instance(instance)
                if action != "status" and store.sleeping(row):
                    raise store.StoreError("studio_sleeping")
                reply = store.control_socket(instance, action, budget, checks)
            result.update(ok=reply.get("ok") is True, status=reply["status"],
                          sessionId=reply.get("sessionId"), childPid=reply.get("childPid"),
                          error=reply.get("error"))
        except store.StoreError as exc:
            result["error"] = (
                exc.code if exc.code in ("studio_sleeping", "store_busy")
                else "launcher_unavailable"
            )
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            result["error"] = "launcher_unavailable"
        results.append(result)
    ok = bool(results) and all(r["ok"] for r in results)
    response = dict(ok=ok, results=results)
    if not ok:
        response.update(errorCode="control_failed", error="部分启动器未完成操作")
    return response


def main(argv=None):
    args = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(add_help=False, allow_abbrev=False)
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("version")
    p_list = sub.add_parser("list")
    p_list.add_argument("--agent", choices=store.AGENTS)
    p_disc = sub.add_parser("discover")
    p_disc.add_argument("--codex-home")
    p_ver = sub.add_parser("verify")
    p_ver.add_argument("--agent", required=True)
    p_ver.add_argument("--address", required=True)
    p_ver.add_argument("--pid", type=int, required=True)
    p_ver.add_argument("--expected")
    p_ctl = sub.add_parser("control")
    p_ctl.add_argument("--action", required=True, choices=("stop_for_switch", "resume", "status"))
    p_ctl.add_argument("--instances", required=True)
    p_ctl.add_argument("--expected", default="{}")
    p_ctl.add_argument("--timeout", type=float, default=8.0)
    p_reg = sub.add_parser("register")
    p_reg.add_argument("--instance", required=True)
    p_reg.add_argument("--session", required=True)
    p_reg.add_argument("--cwd")
    p_reg.add_argument("--generation", type=int)
    p_sess = sub.add_parser("sessions")
    sess_sub = p_sess.add_subparsers(dest="subcmd", required=True)
    p_sreg = sess_sub.add_parser("register")
    p_sreg.add_argument("--instance", required=True)
    p_sreg.add_argument("--session", required=True)
    p_sreg.add_argument("--cwd")
    p_sreg.add_argument("--generation", type=int)
    try:
        ns = parser.parse_args(args)
        if ns.cmd == "version":
            reply = cmd_version()
        elif ns.cmd == "list":
            reply = cmd_list(ns.agent)
        elif ns.cmd == "discover":
            reply = cmd_discover(ns.codex_home)
        elif ns.cmd == "verify":
            exp = json.loads(ns.expected) if ns.expected is not None else None
            reply = cmd_verify(ns.agent, ns.address, ns.pid, exp)
        elif ns.cmd == "control":
            reply = cmd_control(ns.action, [x for x in ns.instances.split(",") if x],
                                ns.timeout, json.loads(ns.expected))
        else:
            reply = store.register_codex_session(ns.instance, ns.session, cwd=ns.cwd, generation=ns.generation)
    except Exception as exc:
        code = exc.code if isinstance(exc, store.StoreError) else "operation_failed"
        reply = dict(ok=False, errorCode=code, error=str(exc))
    sys.stdout.buffer.write((json.dumps(reply, ensure_ascii=False) + "\n").encode("utf-8"))
    return 0 if reply.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
