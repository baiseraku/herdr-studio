"""Unified PTY launcher keeping a stable PID for codex, agy and mcode."""
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import sqlite3
import subprocess
import threading
import time

from . import history, osc_resume, store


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
        self.closing = False
        self.child = None
        self.paused = False
        self.sleep_row = None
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

    def _record_other(self, args, cwd):
        session = self.sleep_row["sessionId"] if self.sleep_row else None
        if self.agent == "mcode" and "--session" in args:
            idx = args.index("--session") + 1
            if idx < len(args):
                session = args[idx]
        store.update_instance(self.instance, dict(
            agent=self.agent, instanceId=self.instance, generation=self.generation,
            helperOptions=self.helper_options, launcherPid=os.getpid(),
            childPid=self.child.pid, state="running", cwd=cwd,
            herdrAddress=self.address, controllable=True, sessionId=session,
            runtime=history.mcode_runtime(self.env) if self.agent == "mcode" else None,
        ))

    def spawn(self, args, cwd):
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
            self.child = subprocess.Popen([self.binary, *args], cwd=cwd, env=self.env)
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
            self.child = subprocess.Popen([self.binary, *args], cwd=cwd, env=self.env)
            self._record_other(args, cwd)

    def signal(self, signum, frame):
        if signum in (signal.SIGTERM, signal.SIGHUP):
            self.closing = True
        child = self.child
        if child is not None:
            try:
                if signum == signal.SIGINT:
                    try:
                        if os.tcgetpgrp(0) == os.getpgrp() == os.getpgid(child.pid):
                            return
                    except OSError:
                        pass
                child.send_signal(signum)
            except ProcessLookupError:
                pass

    def _stop_child(self, budget):
        if self.child.poll() is None:
            self.child.terminate()
        try:
            self.child.wait(timeout=budget)
            return True
        except subprocess.TimeoutExpired:
            return False

    def _codex_resume_args(self, cwd, sid):
        options = history.codex_safe_args(self.args, cwd if sid else None)
        if self.helper_options and "effort" in self.helper_options:
            effort = self.helper_options["effort"]
            options.extend(["-c", f'model_reasoning_effort="{effort}"'])
        if sid:
            options.extend(["resume", store.session_uuid(sid)])
        return options

    def _hibernate(self, row, request):
        if self.agent == "agy":
            row = dict(row, sessionId=history.agy_id(self.child.pid))
        sid = row.get("sessionId")
        if (self.paused or row.get("state") != "running" or not sid or not request.get("created")
                or row.get("childPid") != self.child.pid
                or request.get("expectedChildPid") != self.child.pid
                or request.get("expectedSessionId") != sid
                or self.child.poll() is not None or not history.saved(row)):
            return "expectation_mismatch"
        if self.agent != "codex" and not history.resume_args(self.agent, self.args, sid):
            return "expectation_mismatch"
        if self.agent == "mcode" and store.lookup_instance(self.instance) != row:
            return "conversation_changed"
        if self.osc_token:
            self._emit_resume_for(row, sid)
        if not self._stop_child(4.0):
            return "stop_timeout"
        self.paused = True
        self.sleep_row = dict(
            row, childPid=0, state="paused",
            studioSleep=dict(created=request["created"], session=sid,
                             address=self.address, launcher=os.getpid()),
        )
        store.update_instance(self.instance, self.sleep_row)
        return None

    def _wake(self, row, request):
        if (not self.paused or self.sleep_row != row or not store.sleeping(row)
                or row.get("sessionId") != request.get("expectedSessionId")
                or not history.saved(row)):
            return "not_stopped"
        sid = row["sessionId"]
        cwd = row.get("cwd") or self.cwd
        if self.agent == "codex":
            args = self._codex_resume_args(cwd, sid)
            wait_s = 0.5
        else:
            args = history.resume_args(self.agent, self.args, sid)
            if not args:
                return "unsupported_args"
            wait_s = 1.0
        try:
            self.spawn(args, cwd)
            try:
                self.child.wait(timeout=wait_s)
            except subprocess.TimeoutExpired:
                self.paused = False
                self.sleep_row = None
                return None
        except OSError:
            pass
        store.update_instance(self.instance, self.sleep_row)
        return "resume_failed"

    def _stop_for_switch(self, row, request):
        if self.agent != "codex":
            return "invalid_action"
        if store.sleeping(row):
            return "studio_sleeping"
        sid = row.get("sessionId")
        expected_sid = request.get("expectedSessionId", request.get("sessionId", sid))
        expected_pid = request.get("expectedChildPid", request.get("childPid", row.get("childPid")))
        if expected_sid != sid or expected_pid != row.get("childPid"):
            return "expectation_mismatch"
        if not self.paused and self.child.poll() is not None:
            return "already_exited"
        budget = max(0.05, min(5.0, float(request.get("timeout", 8)) - 0.1))
        if not self._stop_child(budget):
            return "stop_timeout"
        self.paused = True
        self._record_codex("paused", 0)
        if store.lookup_instance(self.instance).get("sessionId") != expected_sid:
            return "session_changed"
        return None

    def _resume_for_switch(self, row):
        if self.agent != "codex":
            return "invalid_action"
        if store.sleeping(row):
            return "studio_sleeping"
        if not self.paused or self.child.poll() is None:
            return "not_stopped"
        sid = row.get("sessionId")
        cwd = row.get("cwd") or self.cwd
        try:
            self.spawn(self._codex_resume_args(cwd, sid), cwd)
            time.sleep(0.25)
            if self.child.poll() is None:
                self.paused = False
                return None
            self._record_codex("paused", 0)
            return "resume_exited"
        except OSError:
            if self.child.poll() is not None:
                self._record_codex("paused", 0)
            return "resume_failed"

    def handle(self, action, request=None):
        request = request or {}
        with self.guard:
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
                sessionId=current.get("sessionId"),
                childPid=self.child.pid if alive else None,
                status="running" if alive else "stopped",
            )

    def listen(self, server):
        while not self.closing:
            try:
                conn, _ = server.accept()
            except socket.timeout:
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
                sid = history.agy_id(child_pid)
                if sid:
                    self._emit_resume_for({"agent": "agy", "cwd": self.cwd}, sid)
            else:
                self._next_resume_check = now + 1.0
                self._sync_registered_resume(now)
                self._registry_failures = 0
        except (OSError, ValueError, TypeError, sqlite3.Error,
                subprocess.SubprocessError, store.StoreError):
            if self.agent != "agy":
                self._registry_failures += 1
                self._next_resume_check = now + _retry_delay(self._registry_failures)

    def run(self, args):
        for sig in (signal.SIGWINCH, signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            signal.signal(sig, self.signal)
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as server:
            mask = os.umask(0o177)
            try:
                server.bind(str(self.path))
            finally:
                os.umask(mask)
            try:
                self.path.chmod(0o600)
                server.listen(8)
                server.settimeout(0.2)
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
                while not self.closing:
                    with self.guard:
                        if not self.paused and self.child.poll() is not None:
                            self.closing = True
                            break
                    self._sync_osc_resume()
                    time.sleep(0.05)
                worker.join(timeout=6)
                return self.child.poll() or 0
            finally:
                self.closing = True
                if self.child is not None and self.child.poll() is None:
                    if not self._stop_child(3.0):
                        self.child.kill()
                        try:
                            self.child.wait(timeout=1)
                        except subprocess.TimeoutExpired:
                            pass
                self.path.unlink(missing_ok=True)
                store.update_instance(self.instance, None)
