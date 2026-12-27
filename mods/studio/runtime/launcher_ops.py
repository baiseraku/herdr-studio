"""Process control and sleep/switch lifecycle operations for ManagedLauncher."""
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import time

from . import history, store


def mcode_path(env):
    """Herdr templates use a non-login shell, where nvm may not be on PATH."""
    path = env.get("PATH", os.defpath)
    if shutil.which("mcode", path=path):
        return
    root = Path(env.get("NVM_DIR") or Path.home() / ".nvm")
    if not root.is_absolute():
        return
    try:
        alias = (root / "alias/default").read_text().strip().lstrip("v")
        if not re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,2}", alias):
            return
        versions = []
        for version in (root / "versions/node").iterdir():
            if re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", version.name):
                if (version.name[1:] + ".").startswith(alias + "."):
                    versions.append((tuple(map(int, version.name[1:].split("."))), version))
        if versions:
            folder = str(max(versions)[1] / "bin")
            if all(shutil.which(name, path=folder) for name in ("node", "mcode")):
                env["PATH"] = folder + os.pathsep + path
    except (OSError, UnicodeError, ValueError):
        return


def make_pipe():
    r_fd, w_fd = os.pipe()
    os.set_blocking(r_fd, False)
    os.set_blocking(w_fd, False)
    return r_fd, w_fd


def notify(fd):
    if fd is not None:
        try:
            os.write(fd, b"\x01")
        except OSError:
            pass


def drain(fd):
    if fd is not None:
        while True:
            try:
                if not os.read(fd, 256):
                    break
            except OSError:
                break


def mcode_session_arg(args):
    tokens = args[:args.index("--")] if "--" in args else args
    session = None
    for i, arg in enumerate(tokens):
        if arg == "--session" and i + 1 < len(tokens):
            session = tokens[i + 1]
        elif arg.startswith("--session="):
            value = arg.split("=", 1)[1]
            if value:
                session = value
    return session


def stop_child(child, budget):
    if child.poll() is None:
        try:
            child.terminate()
        except OSError:
            pass
    try:
        child.wait(timeout=budget)
        return True
    except subprocess.TimeoutExpired:
        return False


def shutdown_child(child):
    if child is not None and child.poll() is None:
        if not stop_child(child, 3.0):
            try:
                child.kill()
                child.wait(timeout=1)
            except (OSError, subprocess.SubprocessError):
                pass


def abort_spawn(launcher, prev_child):
    child = launcher.child
    if child is not None and child is not prev_child:
        if child.poll() is None:
            if not stop_child(child, 2.0):
                try:
                    child.kill()
                    child.wait(timeout=1.0)
                except (OSError, subprocess.SubprocessError):
                    pass
        else:
            try:
                child.wait(timeout=0.1)
            except (OSError, subprocess.SubprocessError):
                pass


_STOP_RETRY_DELAYS = (0.25, 0.5, 1.0, 2.0, 5.0)


def main_loop_timeout(paused, has_pending, retry_at, osc_token, next_resume_check, now=None):
    if now is None:
        now = time.monotonic()
    timeout = None
    if not paused and not has_pending and osc_token:
        timeout = max(0.0, next_resume_check - now)
    if has_pending and retry_at is not None:
        retry_wait = max(0.0, retry_at - now)
        timeout = retry_wait if timeout is None else min(timeout, retry_wait)
    return timeout


def remove_owned_instance(instance):
    my_pid = os.getpid()

    def remove_owned(entries, key):
        existing = entries.get(key)
        if isinstance(existing, dict) and existing.get("launcherPid") == my_pid:
            entries.pop(key, None)
            return True
        return False

    return store.mutate_instance(instance, remove_owned)


def _commit_pending_stop(launcher, pending):
    pending_gen = pending.get("generation", launcher.generation)
    valid_gens = pending.get("valid_generations")
    if valid_gens is None:
        valid_gens = {pending_gen}
    if "valid_sids" in pending:
        valid_sids = pending["valid_sids"]
    elif "expected_sid" in pending:
        valid_sids = {pending["expected_sid"]}
    elif pending["mode"] == "hibernate":
        valid_sids = {pending["sleep_row"].get("sessionId")}
    else:
        valid_sids = None
    my_pid = os.getpid()

    def matches(existing):
        if (not isinstance(existing, dict)
                or existing.get("generation") not in valid_gens
                or existing.get("launcherPid") != my_pid):
            return False
        if valid_sids is not None and existing.get("sessionId") not in valid_sids:
            return False
        return True

    if pending["mode"] == "hibernate":
        sleep_row = pending["sleep_row"]

        def apply_hibernate(entries, key):
            if not matches(entries.get(key)):
                return False
            entries[key] = sleep_row
            return True

        return store.mutate_instance(launcher.instance, apply_hibernate)

    def apply_switch(entries, key):
        existing = entries.get(key)
        if not matches(existing):
            return False
        row = dict(existing)
        row.update(
            state="paused",
            childPid=0,
            launcherPid=my_pid,
            generation=pending_gen,
            agent="codex",
            controllable=True,
        )
        if launcher.helper_options is not None:
            row["helperOptions"] = launcher.helper_options
        row.pop("studioSleep", None)
        entries[key] = row
        return True

    return store.mutate_instance(launcher.instance, apply_switch)


def settle_pending_stop(launcher):
    pending = launcher._stop_pending
    if pending is None:
        return False
    pending_gen = pending.get("generation", launcher.generation)
    if launcher.child is not pending["child"] or launcher.generation != pending_gen:
        launcher._stop_pending = None
        return False
    code = launcher.child.poll() if launcher.child is not None else 0
    if code is None:
        return False
    if launcher.closing:
        launcher._stop_pending = None
        return False
    now = time.monotonic()
    if not pending.get("exited"):
        delayed_term = (
            code in (-signal.SIGTERM, 128 + signal.SIGTERM)
            or (now - pending["at"]) < 30.0
        )
        if not delayed_term:
            launcher._stop_pending = None
            return False
        pending["exited"] = True
    retry_at = pending.get("retry_at")
    if retry_at is not None and now < retry_at:
        return False
    try:
        committed = _commit_pending_stop(launcher, pending)
    except (OSError, store.StoreError):
        attempts = pending.get("attempts", 0) + 1
        pending["attempts"] = attempts
        delay = _STOP_RETRY_DELAYS[min(attempts - 1, len(_STOP_RETRY_DELAYS) - 1)]
        pending["retry_at"] = now + delay
        notify(launcher._main_w)
        return False
    launcher._stop_pending = None
    if not committed:
        return False
    launcher.paused = True
    if pending["mode"] == "hibernate":
        launcher.sleep_row = pending["sleep_row"]
    notify(launcher._main_w)
    return True


def can_sleep_blank(launcher, row):
    return (launcher.agent == "mcode" and row.get("agent") == "mcode"
            and "sessionId" in row and row["sessionId"] is None
            and row.get("cwd") == launcher.cwd and os.path.isdir(launcher.cwd)
            and history.resume_args("mcode", launcher.args, None) is not None)


def hibernate(launcher, row, request):
    orig_sid = row.get("sessionId")
    if launcher.agent == "agy":
        row = dict(row, sessionId=history.agy_id(launcher.child.pid))
    sid = row.get("sessionId")
    blank = request.get("blankMcode") is True
    if blank and (not can_sleep_blank(launcher, row) or "expectedSessionId" not in request):
        return "expectation_mismatch"
    if (launcher.paused or row.get("state") != "running" or not request.get("created")
            or row.get("childPid") != launcher.child.pid
            or request.get("expectedChildPid") != launcher.child.pid
            or request.get("expectedSessionId") != sid
            or launcher.child.poll() is not None or (not blank and not history.saved(row))):
        return "expectation_mismatch"
    if launcher.agent == "codex":
        if launcher._codex_resume_args(row.get("cwd") or launcher.cwd, sid) is None:
            return "expectation_mismatch"
    elif history.resume_args(launcher.agent, launcher.args, sid) is None:
        return "expectation_mismatch"
    if launcher.agent == "mcode" and store.lookup_instance(launcher.instance) != row:
        return "conversation_changed"
    if launcher.osc_token and not blank:
        launcher._emit_resume_for(row, sid)
    sleep_row = dict(
        row, childPid=0, state="paused",
        studioSleep=dict(created=request["created"], session=sid,
                         address=launcher.address, launcher=os.getpid()),
    )
    if blank:
        sleep_row["studioSleep"]["blankMcode"] = True
    valid_sids = {sid, None} if (launcher.agent == "agy" and orig_sid is None) else {sid}
    if not launcher._stop_child(4.0):
        launcher._stop_pending = dict(
            mode="hibernate", child=launcher.child, sleep_row=sleep_row,
            at=time.monotonic(), generation=launcher.generation,
            expected_sid=sid, valid_sids=valid_sids,
        )
        return "stop_timeout"
    if launcher.closing:
        launcher._stop_pending = None
        return "closing"
    launcher._stop_pending = dict(
        mode="hibernate", child=launcher.child, sleep_row=sleep_row,
        at=time.monotonic(), generation=launcher.generation,
        expected_sid=sid, valid_sids=valid_sids, exited=True,
    )
    if not settle_pending_stop(launcher):
        return "verification_failed"
    return None


def wake(launcher, row, request):
    if (not launcher.paused or launcher.sleep_row != row or not store.sleeping(row)
            or "expectedSessionId" not in request or row.get("sessionId") != request["expectedSessionId"]):
        return "not_stopped"
    if row["studioSleep"].get("blankMcode") is True:
        if not can_sleep_blank(launcher, row):
            return "not_stopped"
    elif not history.saved(row):
        return "not_stopped"
    sid = row["sessionId"]
    cwd = row.get("cwd") or launcher.cwd
    if launcher.agent == "codex":
        args = launcher._codex_resume_args(cwd, sid)
        if args is None:
            return "unsupported_args"
        wait_s = 0.5
    else:
        args = history.resume_args(launcher.agent, launcher.args, sid)
        if args is None:
            return "unsupported_args"
        wait_s = 1.0
    prev_child = launcher.child
    prev_gen = launcher.generation
    try:
        launcher.spawn(args, cwd)
        try:
            launcher.child.wait(timeout=wait_s)
        except subprocess.TimeoutExpired:
            launcher.paused = False
            launcher.sleep_row = None
            launcher._stop_pending = None
            launcher._agy_presence_mtime = None
            launcher._agy_failures = 0
            launcher._next_resume_check = 0.0
            notify(launcher._main_w)
            return None
    except (OSError, store.StoreError):
        abort_spawn(launcher, prev_child)
    if not launcher.closing:
        rollback_row = (
            dict(launcher.sleep_row, generation=launcher.generation)
            if "generation" in launcher.sleep_row else launcher.sleep_row
        )
        now = time.monotonic()
        pending = dict(
            mode="hibernate", child=launcher.child, sleep_row=rollback_row,
            at=now, generation=launcher.generation,
            valid_generations={prev_gen, launcher.generation},
            expected_sid=sid, valid_sids={sid}, exited=True,
        )
        try:
            if _commit_pending_stop(launcher, pending):
                launcher.sleep_row = rollback_row
            else:
                launcher.paused = False
                launcher.sleep_row = None
                launcher._stop_pending = None
        except (OSError, store.StoreError):
            launcher.paused = False
            launcher.sleep_row = None
            pending["attempts"] = 1
            pending["retry_at"] = now + _STOP_RETRY_DELAYS[0]
            launcher._stop_pending = pending
            notify(launcher._main_w)
    return "closing" if launcher.closing else "resume_failed"


def stop_for_switch(launcher, row, request):
    if launcher.agent != "codex":
        return "invalid_action"
    if store.sleeping(row):
        return "studio_sleeping"
    sid = row.get("sessionId")
    expected_sid = request.get("expectedSessionId", request.get("sessionId", sid))
    expected_pid = request.get("expectedChildPid", request.get("childPid", row.get("childPid")))
    if expected_sid != sid or expected_pid != row.get("childPid"):
        return "expectation_mismatch"
    if not launcher.paused and launcher.child.poll() is not None:
        return "already_exited"
    if launcher._codex_resume_args(row.get("cwd") or launcher.cwd, sid) is None:
        return "unsupported_args"
    budget = max(0.05, min(5.0, float(request.get("timeout", 8)) - 0.1))
    if not launcher._stop_child(budget):
        launcher._stop_pending = dict(
            mode="switch", child=launcher.child, at=time.monotonic(),
            generation=launcher.generation, expected_sid=expected_sid,
        )
        return "stop_timeout"
    if launcher.closing:
        launcher._stop_pending = None
        return "closing"
    launcher._stop_pending = dict(
        mode="switch", child=launcher.child, at=time.monotonic(),
        generation=launcher.generation, expected_sid=expected_sid, exited=True,
    )
    if not settle_pending_stop(launcher):
        return "verification_failed"
    if store.lookup_instance(launcher.instance).get("sessionId") != expected_sid:
        return "session_changed"
    return None


def _rollback_switch(launcher, prev_gen, sid):
    if launcher.closing:
        return
    now = time.monotonic()
    pending = dict(
        mode="switch", child=launcher.child, at=now,
        generation=launcher.generation,
        valid_generations={prev_gen, launcher.generation},
        expected_sid=sid, exited=True,
    )
    try:
        if not _commit_pending_stop(launcher, pending):
            launcher.paused = False
            launcher._stop_pending = None
    except (OSError, store.StoreError):
        launcher.paused = False
        pending["attempts"] = 1
        pending["retry_at"] = now + _STOP_RETRY_DELAYS[0]
        launcher._stop_pending = pending
        notify(launcher._main_w)


def resume_for_switch(launcher, row):
    if launcher.agent != "codex":
        return "invalid_action"
    if store.sleeping(row):
        return "studio_sleeping"
    if not launcher.paused or launcher.child.poll() is None:
        return "not_stopped"
    sid = row.get("sessionId")
    cwd = row.get("cwd") or launcher.cwd
    args = launcher._codex_resume_args(cwd, sid)
    if args is None:
        return "unsupported_args"
    prev_child = launcher.child
    prev_gen = launcher.generation
    try:
        launcher.spawn(args, cwd)
        try:
            launcher.child.wait(timeout=0.25)
        except subprocess.TimeoutExpired:
            launcher.paused = False
            launcher._stop_pending = None
            launcher._next_resume_check = 0.0
            notify(launcher._main_w)
            return None
        _rollback_switch(launcher, prev_gen, sid)
        return "closing" if launcher.closing else "resume_exited"
    except (OSError, store.StoreError):
        abort_spawn(launcher, prev_child)
        _rollback_switch(launcher, prev_gen, sid)
        return "closing" if launcher.closing else "resume_failed"
