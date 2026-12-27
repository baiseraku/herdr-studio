"""Unified PTY launcher keeping a stable PID for codex, agy and mcode."""
import json
import os
from pathlib import Path
import secrets
import selectors
import signal
import socket
import sqlite3
import subprocess
import threading
import time

from . import history, launcher_ops as ops, osc_resume, store


def _retry_delay(failures):
    return min(30.0, 2.0 ** min(failures, 5))


class ManagedLauncher:
    def __init__(self, agent, settings=None):
        if agent not in store.AGENTS:
            raise ValueError(f"unsupported agent: {agent}")
        self.agent = agent
        self.helper_options = settings
        self.instance = secrets.token_hex(8)
        self.path = store.socket_path(self.instance)
        self.cwd = os.getcwd()
        self.address = os.getenv("HC_TERMINAL_ID") or os.getenv("HERDR_PANE_ID")
        self.guard = threading.Lock()
        self._osc_lock = threading.Lock()
        self.closing = False
        self._close_signal = None
        self.child = None
        self.paused = False
        self.sleep_row = None
        self._stop_pending = None
        self.generation = 0
        self.args = []
        self.ctl = str(Path(__file__).resolve().with_name("ctl.py"))
        self.entry = Path(__file__).resolve().with_name("agent_launcher.py")
        self.reported_resume = None
        self._reg_mtime = None
        self._registry_failures = 0
        self._pending_resume_key = None
        self._resume_failures = 0
        self._resume_retry_at = 0.0
        self._next_resume_check = 0.0
        self._agy_presence_mtime = None
        self._agy_failures = 0
        self._main_r = self._main_w = None
        self._worker_r = self._worker_w = None
        self.home = store.codex_home_path().resolve() if agent == "codex" else None
        self.binary = (
            os.environ.get("STUDIO_CODEX_BIN") or os.environ.get("FERRET_CODEX_BIN") or "codex"
            if agent == "codex"
            else os.environ.get(f"STUDIO_{agent.upper()}_BIN") or agent
        )
        self.osc_token = os.environ.pop("OSC7577_TOKEN", None)
        self.env = dict(
            os.environ,
            STUDIO_AGENT=agent,
            STUDIO_INSTANCE_ID=self.instance,
            STUDIO_RUNTIME_CTL=self.ctl,
        )
        if agent == "mcode" and self.binary == "mcode":
            ops.mcode_path(self.env)
        if agent == "codex":
            self.env.update(
                CODEX_HOME=str(self.home),
                FERRET_CODEX_INSTANCE_ID=self.instance,
                FERRET_CODEX_REGISTER_CLI=self.ctl,
            )
        else:
            for key in ("FERRET_CODEX_INSTANCE_ID", "FERRET_CODEX_GENERATION", "FERRET_CODEX_REGISTER_CLI"):
                self.env.pop(key, None)
            self.env.update(FERRET_AGENT=agent, FERRET_AGENT_INSTANCE_ID=self.instance)

    def _record_codex(self, state, pid, cwd=None):
        store.register_codex_session(
            self.instance, None, cwd=cwd, herdr_address=self.address,
            launcher_pid=os.getpid(), child_pid=pid, generation=self.generation,
            state=state, codex_home=self.home, helper_options=self.helper_options,
        )

    def _record_other(self, state, pid, args, cwd):
        session = self.sleep_row["sessionId"] if self.sleep_row else None
        if self.agent == "mcode":
            session = ops.mcode_session_arg(args) or session
        base = dict(
            agent=self.agent, instanceId=self.instance, generation=self.generation,
            helperOptions=self.helper_options, launcherPid=os.getpid(),
            childPid=pid, state=state, cwd=cwd,
            herdrAddress=self.address, controllable=True, sessionId=session,
            runtime=history.mcode_runtime(self.env) if self.agent == "mcode" else None,
        )
        if state == "starting":
            store.update_instance(self.instance, base)
            return

        def apply(entries, key):
            existing = entries.get(key)
            row = dict(base)
            if (not row["sessionId"] and isinstance(existing, dict)
                    and existing.get("generation") == self.generation and existing.get("sessionId")):
                row["sessionId"] = existing["sessionId"]
            entries[key] = row

        store.mutate_instance(self.instance, apply)

    def spawn(self, args, cwd):
        if self.closing:
            raise store.StoreError("closing")
        self.generation += 1
        if self.agent == "codex":
            gen = str(self.generation)
            self.env["STUDIO_CODEX_GENERATION"] = gen
            self.env["FERRET_CODEX_GENERATION"] = gen
            # Publish before Popen so an immediate SessionStart can register.
            self._record_codex("starting", None, cwd)
            flags = args[:args.index("--")] if "--" in args else args
            if not any(a == "--remote" or a.startswith("--remote=") or a == "--no-daemon" for a in flags):
                args = ["--no-daemon", *args]
            if self.closing:
                raise store.StoreError("closing")
            self.child = subprocess.Popen([self.binary, *args], cwd=cwd, env=self.env)
            if self.closing:
                raise store.StoreError("closing")
            self._record_codex("running", self.child.pid)
            if self.generation == 1:
                initial_sid = osc_resume.codex_initial_session(args)
                if initial_sid and history.saved({
                    "agent": "codex", "cwd": cwd,
                    "codexHome": str(self.home), "sessionId": initial_sid,
                }):
                    store.register_codex_session(
                        self.instance, initial_sid, cwd=cwd,
                        generation=self.generation, codex_home=self.home,
                    )
        else:
            # Publish starting entry before Popen so immediate mcode hooks can match.
            self._record_other("starting", None, args, cwd)
            if self.closing:
                raise store.StoreError("closing")
            self.child = subprocess.Popen([self.binary, *args], cwd=cwd, env=self.env)
            if self.closing:
                raise store.StoreError("closing")
            self._record_other("running", self.child.pid, args, cwd)

    def signal(self, signum, frame):
        if signum == signal.SIGCHLD:
            ops.notify(self._main_w)
            return
        if signum in (signal.SIGTERM, signal.SIGHUP):
            self.closing = True
            if self._close_signal is None:
                self._close_signal = signum
            ops.notify(self._main_w)
            ops.notify(self._worker_w)
        child = self.child
        if child is not None:
            try:
                if signum in (signal.SIGINT, signal.SIGWINCH):
                    try:
                        if os.tcgetpgrp(0) == os.getpgrp() == os.getpgid(child.pid):
                            return
                    except OSError:
                        pass
                child.send_signal(signum)
            except OSError:
                pass

    def _stop_child(self, budget):
        return ops.stop_child(self.child, budget)

    def _codex_resume_args(self, cwd, sid):
        options = history.codex_safe_args(self.args, cwd if sid else None)
        if options is None:
            return None
        if self.helper_options and "effort" in self.helper_options:
            effort = self.helper_options["effort"]
            options.extend(["-c", f'model_reasoning_effort="{effort}"'])
        if sid:
            options.extend(["resume", store.session_uuid(sid)])
        return options

    def _hibernate(self, row, request):
        return ops.hibernate(self, row, request)

    def _wake(self, row, request):
        return ops.wake(self, row, request)

    def _stop_for_switch(self, row, request):
        return ops.stop_for_switch(self, row, request)

    def _resume_for_switch(self, row):
        return ops.resume_for_switch(self, row)

    def handle(self, action, request=None):
        request = request or {}
        with self.guard:
            ops.settle_pending_stop(self)
            row = store.lookup_instance(self.instance)
            error = None
            try:
                if self.closing or row.get("launcherPid") != os.getpid():
                    error = "closing"
                elif action == "hibernate":
                    error = self._hibernate(row, request)
                elif action == "wake":
                    error = self._wake(row, request)
                elif action == "stop_for_switch":
                    error = self._stop_for_switch(row, request)
                elif action == "resume":
                    error = self._resume_for_switch(row)
                elif action != "status":
                    error = "invalid_action"
            except (OSError, KeyError, TypeError, ValueError, sqlite3.Error,
                    subprocess.SubprocessError, store.StoreError):
                error = "verification_failed"
            alive = self.child is not None and self.child.poll() is None
            current = self.sleep_row if self.sleep_row is not None else row
            return dict(
                ok=not error, error=error, launcherPid=os.getpid(),
                canSleepBlank=ops.can_sleep_blank(self, current),
                sessionId=current.get("sessionId"),
                childPid=self.child.pid if alive else None,
                status="running" if alive else "stopped",
            )

    def listen(self, server):
        server.setblocking(False)
        with selectors.DefaultSelector() as sel:
            sel.register(server, selectors.EVENT_READ, "accept")
            if self._worker_r is not None:
                sel.register(self._worker_r, selectors.EVENT_READ, "stop")
            while not self.closing:
                try:
                    events = sel.select()
                except InterruptedError:
                    continue
                except OSError:
                    return
                for key, _ in events:
                    if key.data == "stop":
                        ops.drain(self._worker_r)
                        if self.closing:
                            return
                        continue
                    try:
                        conn, _ = server.accept()
                    except BlockingIOError:
                        continue
                    except OSError:
                        return
                    with conn:
                        try:
                            conn.settimeout(2)
                            if store.peer_uid(conn) != os.getuid():
                                continue
                            request = store.receive(conn)
                            if not isinstance(request, dict):
                                continue
                            result = self.handle(request.get("action"), request)
                            conn.sendall((json.dumps(result) + "\n").encode("utf-8"))
                        except (OSError, TypeError, ValueError, store.StoreError):
                            continue

    def _emit_resume_for(self, row, sid):
        with self._osc_lock:
            try:
                cmd = osc_resume.resume_command(
                    self.agent, self.entry, self.args, sid,
                    row.get("cwd") or self.cwd, self.helper_options,
                )
                if not cmd:
                    return True
                marker = (sid, tuple(cmd))
                if marker == self.reported_resume:
                    return True
                if not history.saved(dict(row, sessionId=sid)):
                    return False
                if osc_resume.emit(osc_resume.format_osc7577(os.getpid(), cmd, self.osc_token)):
                    self.reported_resume = marker
                    return True
                return False
            except (OSError, ValueError, TypeError, sqlite3.Error, store.StoreError):
                return False

    def _sync_registered_resume(self, now):
        # Watch for a new session even while the previous one is backing off.
        mtime = store.registry_path().stat().st_mtime_ns
        retry_due = self._resume_failures > 0 and now >= self._resume_retry_at
        if mtime == self._reg_mtime and not retry_due:
            return
        row = store.lookup_instance(self.instance)
        self._reg_mtime = mtime
        sid = row.get("sessionId")
        if sid:
            key = (sid, row.get("generation"), row.get("cwd"))
            if key != self._pending_resume_key:
                self._pending_resume_key = key
                self._resume_failures = 0
                self._resume_retry_at = 0.0
            elif now < self._resume_retry_at:
                return
            if not self._emit_resume_for(row, sid):
                self._resume_failures += 1
                self._resume_retry_at = now + _retry_delay(self._resume_failures)
                return
        self._pending_resume_key = None
        self._resume_failures = 0
        self._resume_retry_at = 0.0

    def _sync_osc_resume(self):
        if not self.osc_token or self.closing:
            return
        now = time.monotonic()
        if now < self._next_resume_check:
            return
        with self.guard:
            if self.paused or self.closing or self.child is None or self.child.poll() is not None:
                return
            child_pid = self.child.pid
        try:
            if self.agent == "agy":
                self._next_resume_check = now + (10.0 if self.reported_resume else 1.0)
                presence = Path.home() / ".gemini/antigravity-cli/presence"
                try:
                    mtime = presence.stat().st_mtime_ns
                except FileNotFoundError:
                    self._agy_failures = 0
                    return
                if self.reported_resume and mtime == self._agy_presence_mtime:
                    self._agy_failures = 0
                    return
                sid = history.agy_id(child_pid)
                if sid and self._emit_resume_for({"agent": "agy", "cwd": self.cwd}, sid):
                    self._agy_presence_mtime = mtime
                self._agy_failures = 0
            else:
                self._next_resume_check = now + 1.0
                self._sync_registered_resume(now)
                self._registry_failures = 0
        except (OSError, ValueError, TypeError, sqlite3.Error,
                subprocess.SubprocessError, store.StoreError):
            if self.agent == "agy":
                self._agy_failures += 1
                self._next_resume_check = now + _retry_delay(self._agy_failures)
            else:
                self._registry_failures += 1
                self._next_resume_check = now + _retry_delay(self._registry_failures)

    def run(self, args):
        self._main_r, self._main_w = ops.make_pipe()
        self._worker_r, self._worker_w = ops.make_pipe()
        for sig in (signal.SIGWINCH, signal.SIGINT, signal.SIGTERM, signal.SIGHUP, signal.SIGCHLD):
            signal.signal(sig, self.signal)
        worker = None
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
                mask = os.umask(0o177)
                try:
                    server.bind(str(self.path))
                finally:
                    os.umask(mask)
                self.path.chmod(0o600)
                server.listen(8)
                self.args = args
                self.spawn(args, self.cwd)
                if self.osc_token and self.address:
                    threading.Thread(
                        target=osc_resume.enable_keep,
                        args=(self.address,),
                        kwargs={"stop": lambda: self.closing},
                        daemon=True,
                    ).start()
                worker = threading.Thread(target=self.listen, args=(server,), daemon=True)
                worker.start()
                try:
                    with selectors.DefaultSelector() as sel:
                        sel.register(self._main_r, selectors.EVENT_READ)
                        while not self.closing:
                            with self.guard:
                                ops.settle_pending_stop(self)
                                paused = self.paused
                                pending = self._stop_pending
                                retry_at = pending.get("retry_at") if pending is not None else None
                                if (not paused and pending is None
                                        and self.child is not None and self.child.poll() is not None):
                                    self.closing = True
                                    ops.notify(self._worker_w)
                                    break
                            if not paused and pending is None:
                                self._sync_osc_resume()
                            if self.closing:
                                break
                            timeout = ops.main_loop_timeout(
                                paused, pending is not None, retry_at,
                                self.osc_token, self._next_resume_check,
                            )
                            try:
                                if sel.select(timeout):
                                    ops.drain(self._main_r)
                            except InterruptedError:
                                continue
                finally:
                    with self.guard:
                        self.closing = True
                    ops.notify(self._worker_w)
                    worker.join(timeout=6)
            ops.shutdown_child(self.child)
            if self.paused and self._close_signal:
                return -self._close_signal
            code = self.child.poll() if self.child is not None else None
            if code is not None:
                return code
            return -self._close_signal if self._close_signal else 0
        finally:
            with self.guard:
                self.closing = True
            ops.notify(self._worker_w)
            if worker is not None and worker.is_alive():
                worker.join(timeout=6)
            ops.shutdown_child(self.child)
            self.path.unlink(missing_ok=True)
            try:
                ops.remove_owned_instance(self.instance)
            except (OSError, store.StoreError):
                pass
            for fd in (self._main_r, self._main_w, self._worker_r, self._worker_w):
                if fd is not None:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
            self._main_r = self._main_w = self._worker_r = self._worker_w = None
