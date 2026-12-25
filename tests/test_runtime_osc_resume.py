"""Unit and isolated real herdr-core integration tests for OSC 7577 resume."""
from base64 import b64decode
from hashlib import sha256
import json
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mods/studio"))
from runtime import helper_options, osc_resume, store

REAL_CORE = (Path.home() / ".local/share/herdr-core/current/Contents/MacOS/herdr-core").resolve()
CORE_BIN = REAL_CORE if REAL_CORE.is_file() else Path.home() / ".local/bin/herdr-core"

MOCK_AGENT = """#!/usr/bin/python3
import json, os, subprocess, sys, time
agent = os.path.basename(sys.argv[0])
log = os.path.join(os.getcwd(), f"{agent}.calls")
token = os.environ.get("OSC7577_TOKEN")
with open(log, "a") as fh:
    fh.write(json.dumps({"pid": os.getpid(), "args": sys.argv[1:], "hasToken": token is not None}) + "\\n")
if agent == "agy":
    lock_fh = open(os.environ["AGY_LOCK"], "a")
elif agent == "mcode" and "--session" not in sys.argv:
    time.sleep(0.15)
    subprocess.run([sys.executable, "-I", "-B", os.environ["HOOK"], "--mcode"],
                   input=json.dumps({"cwd": os.getcwd(), "session_id": os.environ["SID"],
                                     "hook_event_name": "SessionStart"}), text=True, stdout=subprocess.DEVNULL)
elif agent == "codex" and "resume" not in sys.argv:
    time.sleep(0.15)
    subprocess.run([sys.executable, "-I", "-B", os.environ["STUDIO_RUNTIME_CTL"],
                    "register", "--instance", os.environ["STUDIO_INSTANCE_ID"],
                    "--session", os.environ["SID"]], stdout=subprocess.DEVNULL)
while True:
    time.sleep(0.05)
"""


class OscResumeUnitTests(unittest.TestCase):
    def test_format_and_signature(self):
        seq = osc_resume.format_osc7577(42, ["/usr/bin/python3", "arg with space"], "secret-tok", now=1000)
        self.assertTrue(seq.startswith("\x1b]7577;"))
        self.assertTrue(seq.endswith("\x1b\\"))
        body, _, mac = seq[7:-2].partition(":mac=")
        self.assertEqual(mac, sha256(f"{body}:secret-tok".encode("utf-8")).hexdigest())
        parts = dict(item.split("=", 1) for item in body.split(":"))
        self.assertEqual(parts["pid"], "42")
        self.assertEqual(parts["time"], "1000")
        decoded = [b64decode(item).decode("utf-8") for item in parts["argv"].split(",")]
        self.assertEqual(decoded, ["/usr/bin/python3", "arg with space"])

    def test_resume_command_builders(self):
        sid = str(uuid.uuid4())
        entry = "/studio/agent_launcher.py"
        cmd = osc_resume.resume_command(
            "codex", entry, ["--model", "gpt-5", "initial task"], sid, "/work", {"effort": "high"},
        )
        self.assertEqual(cmd, [
            "/usr/bin/python3", "-I", "-B", entry, "codex",
            "--model", "gpt-5", "-c", 'model_reasoning_effort="high"', "resume", sid,
        ])
        self.assertIsNone(osc_resume.resume_command(
            "codex", entry, ["--unknown", "val", "--sandbox", "read-only"], sid, "/work",
        ))
        cmd_agy = osc_resume.resume_command("agy", entry, ["--model", "m1"], sid, "/work")
        self.assertEqual(cmd_agy, ["/usr/bin/python3", "-I", "-B", entry, "agy", "--model", "m1", "--conversation", sid])
        self.assertIsNone(osc_resume.resume_command("agy", entry, ["--prompt", "task"], sid, "/work"))
        msid = "mvs_" + uuid.uuid4().hex
        cmd_mcode = osc_resume.resume_command("mcode", entry, ["--model", "mm"], msid, "/work")
        self.assertEqual(cmd_mcode, ["/usr/bin/python3", "-I", "-B", entry, "mcode", "--model", "mm", "--session", msid])
        self.assertIsNone(osc_resume.resume_command("mcode", entry, ["--bad", "x"], msid, "/work"))
        self.assertEqual(osc_resume.codex_initial_session(["--model", "x", "resume", sid]), sid)
        self.assertEqual(osc_resume.codex_initial_session(["--profile", "resume", "resume", sid]), sid)
        self.assertIsNone(osc_resume.codex_initial_session(["--", "resume", sid]))

    def test_emit_handles_short_write_and_eintr(self):
        chunks = []
        calls = {"n": 0}
        def fake_write(fd, buf):
            calls["n"] += 1
            if calls["n"] == 2:
                raise InterruptedError()
            part = bytes(buf[:4])
            chunks.append(part)
            return len(part)
        with patch.object(osc_resume.os, "write", side_effect=fake_write):
            self.assertTrue(osc_resume.emit("hello world!"))
        self.assertEqual(b"".join(chunks), b"hello world!")

    def test_helper_options_filters_empty_mcp_and_retries_value_error(self):
        parsed = helper_options._options_from_labels("codex", {"studio.mcp": "m1, , ,m2"})
        self.assertEqual(parsed["require_mcp"], ["m1", "m2"])
        self.assertNotIn("require_mcp", helper_options._options_from_labels("codex", {"studio.mcp": " , "}))
        row = {"address": "t1", "template": "codex", "labels": {"studio.model": "gpt-5"}}
        with patch.object(store, "hc_get", side_effect=[ValueError("transient"), row]) as get:
            self.assertEqual(
                helper_options.recover_template_options("codex", "t1", retries=2, delay=0.0),
                {"model": "gpt-5"},
            )
            self.assertEqual(get.call_count, 2)

    def test_enable_keep_retries_transient_errors(self):
        with patch.object(
            osc_resume.store, "rpc",
            side_effect=[ConnectionRefusedError(), TimeoutError(), {"keep": True}],
        ) as rpc:
            self.assertTrue(osc_resume.enable_keep("t1", attempts=4, delay=0.0))
            self.assertEqual(rpc.call_count, 3)
        with patch.object(osc_resume.store, "rpc", side_effect=OSError("busy")) as rpc:
            self.assertFalse(osc_resume.enable_keep("t1", attempts=3, delay=0.0))
            self.assertEqual(rpc.call_count, 3)
        with patch.object(osc_resume.store, "rpc") as rpc:
            self.assertFalse(osc_resume.enable_keep("t1", attempts=3, delay=0.0, stop=lambda: True))
            rpc.assert_not_called()

    def test_recover_template_options_handles_malformed_rpc(self):
        for payload in (None, ["bad"], {"address": "t1", "template": None, "labels": ["bad"]}):
            with patch.object(store, "hc_get", return_value=payload):
                self.assertIsNone(helper_options.recover_template_options("codex", "t1", retries=1))

    def test_enable_keep_sleep_never_negative(self):
        sleeps = []
        with patch.object(osc_resume.store, "rpc", side_effect=OSError("busy")), \
             patch.object(osc_resume.time, "monotonic", side_effect=[10.0, 10.06]), \
             patch.object(osc_resume.time, "sleep", side_effect=sleeps.append):
            self.assertFalse(osc_resume.enable_keep("t1", attempts=2, delay=0.05, stop=lambda: False))
        self.assertTrue(all(s >= 0 for s in sleeps))


@unittest.skipUnless(CORE_BIN.is_file(), "herdr-core not installed")
class OscResumeCoreIntegrationTests(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory(dir="/private/tmp" if sys.platform == "darwin" else None)
        self.addCleanup(box.cleanup)
        self.home = Path(box.name).resolve()
        self.xdg = self.home / "state"
        self.xdg.mkdir(mode=0o700)
        self.session = "studio_osc_" + secrets.token_hex(4)
        self.env = {
            "HOME": str(self.home),
            "XDG_STATE_HOME": str(self.xdg),
            "HC_SESSION": self.session,
            "PATH": str(self.home) + ":/usr/bin:/bin",
            "CODEX_HOME": str(self.home / ".codex"),
            "HOOK": str(ROOT / "mods/studio/runtime/session_hook.py"),
        }
        for name in ("codex", "agy", "mcode"):
            bin_path = self.home / name
            bin_path.write_text(MOCK_AGENT)
            bin_path.chmod(0o700)
            self.env[f"STUDIO_{name.upper()}_BIN"] = str(bin_path)
        self.addCleanup(self._stop_core)

    def _hc(self, *args, timeout=15):
        return subprocess.run(
            [str(CORE_BIN), *args], env=self.env, stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=timeout,
        )

    def _stop_core(self):
        self._hc("server", "stop", timeout=10)

    def _wait_json(self, predicate, timeout=10.0):
        tfile = self.xdg / "herdr-core" / self.session / "terminals.json"
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if tfile.is_file():
                try:
                    data = json.loads(tfile.read_text())
                    if predicate(data):
                        return data
                except (OSError, ValueError):
                    pass
            time.sleep(0.15)
        self.fail("Timed out waiting for terminals.json condition")

    def _wait_calls(self, path, count, timeout=12.0):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if path.is_file():
                lines = [json.loads(line) for line in path.read_text().splitlines() if line.strip()]
                if len(lines) >= count:
                    return lines
            time.sleep(0.15)
        self.fail(f"Timed out waiting for {count} calls in {path}")

    def _ctl(self, *args):
        out = subprocess.check_output(
            [sys.executable, "-I", "-B", str(ROOT / "mods/studio/runtime/ctl.py"), *args],
            env=self.env, text=True,
        )
        return json.loads(out)

    def _wait_instance(self, agent, predicate, timeout=10.0):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            for row in self._ctl("list", "--agent", agent)["instances"]:
                if predicate(row):
                    return row
            time.sleep(0.15)
        self.fail(f"Timed out waiting for {agent} instance condition")

    def _term_resume_argv(self, term):
        res_info = term.get("resume") or {}
        launch = res_info.get("launch")
        if isinstance(launch, dict) and launch.get("argv"):
            return launch["argv"]
        for word in (res_info.get("words") or {}).values():
            rec = (word or {}).get("record") or {}
            if rec.get("argv"):
                return rec["argv"]
        return None

    def _get_terminal(self, addr):
        tfile = self.xdg / "herdr-core" / self.session / "terminals.json"
        if not tfile.is_file():
            return None
        try:
            data = json.loads(tfile.read_text())
        except (OSError, ValueError):
            return None
        return next((v for v in data["terminals"].values() if v.get("address") == addr), None)

    def _prepare_agent(self, agent, *, saved=True):
        if agent == "codex":
            sid = str(uuid.uuid4())
            sdir = self.home / ".codex/sessions/2026/12/01"
            sdir.mkdir(parents=True)
            rollout = sdir / f"rollout-{sid}.jsonl"
            rollout.write_text("{}" if saved else "")
            return sid, rollout, "resume"
        if agent == "agy":
            sid = str(uuid.uuid4())
            root = self.home / ".gemini/antigravity-cli"
            (root / "conversations").mkdir(parents=True)
            (root / "presence").mkdir(parents=True)
            (root / "conversations" / f"{sid}.db").write_bytes(b"db")
            self.env["AGY_LOCK"] = str(root / "presence" / f"{sid}.lock")
            return sid, None, "--conversation"
        sid = "mvs_" + uuid.uuid4().hex
        root = self.home / ".minimax/v2"
        (root / "sqlite").mkdir(parents=True)
        (root / "sessions/one").mkdir(parents=True)
        (root / "sessions/one/manifest.json").write_text(json.dumps({"sessionId": sid}))
        db_path = root / "sqlite/runtime-state.sqlite"
        db = sqlite3.connect(db_path)
        db.executescript("""
            CREATE TABLE local_runtime_sessions(session_id,title,status,archived,workspace_dir,history_relative_dir);
            CREATE TABLE local_runtime_background_tasks(owner_session_id,ended_at_ms,is_deleted);
            CREATE TABLE local_runtime_queue_items(session_id,status);
        """)
        status = "idle" if saved else "running"
        db.execute("INSERT INTO local_runtime_sessions VALUES(?, 'Example', ?, 0, ?, 'one')", (sid, status, str(self.home)))
        db.commit()
        db.close()
        return sid, db_path, "--session"

    def _verify_restart(self, agent, hibernate_first=False, delay_saved=False):
        sid, artifact, flag = self._prepare_agent(agent, saved=not delay_saved)
        self.env["SID"] = sid
        self._hc("server", "start")
        launcher = str(ROOT / "mods/studio/runtime/agent_launcher.py")
        # Mirror Herdr.app's real zsh -lic wrapper launch path.
        res = self._hc(
            "run", "--json", "--bg", "--cwd", str(self.home), "--",
            "/bin/zsh", "-lic", '"$@"; exec "$0" -li', "/bin/zsh",
            sys.executable, "-I", "-B", launcher, agent, "--model", "example",
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        addr = json.loads(res.stdout)["address"]
        calls_file = self.home / f"{agent}.calls"
        first_calls = self._wait_calls(calls_file, 1)
        self.assertFalse(first_calls[0]["hasToken"], "child must not inherit OSC7577_TOKEN")

        if delay_saved:
            self._wait_instance(agent, lambda r: r.get("sessionId") == sid)
            time.sleep(1.3)
            before = self._get_terminal(addr)
            self.assertFalse(before and self._term_resume_argv(before), "must not report before session is saved")
            if agent == "codex":
                artifact.write_text("{}")
            elif agent == "mcode":
                db = sqlite3.connect(artifact)
                db.execute("UPDATE local_runtime_sessions SET status='idle' WHERE session_id=?", (sid,))
                db.commit()
                db.close()

        def has_resume(data):
            term = next((v for v in data["terminals"].values() if v.get("address") == addr), None)
            return term and term.get("keep") is True and bool(self._term_resume_argv(term))

        data = self._wait_json(has_resume, timeout=10.0)
        term = next(v for v in data["terminals"].values() if v.get("address") == addr)
        launch_argv = self._term_resume_argv(term)
        self.assertIn(launcher, launch_argv)
        self.assertIn(flag, launch_argv)
        self.assertIn(sid, launch_argv)
        screen = self._hc("read", addr, "--lines", "0")
        self.assertNotIn("7577", screen.stdout)

        if hibernate_first:
            inst = self._ctl("list", "--agent", agent)["instances"][0]
            with patch.dict(os.environ, self.env, clear=True):
                hib = store.control_socket(inst["instanceId"], "hibernate", 8.0, {
                    "created": term["created_ms"], "sessionId": sid, "childPid": inst["childPid"],
                })
            self.assertTrue(hib["ok"], hib)

        stop_res = self._hc("server", "stop")
        self.assertEqual(stop_res.returncode, 0, stop_res.stderr)
        time.sleep(0.4)
        start_res = self._hc("server", "start")
        self.assertEqual(start_res.returncode, 0, start_res.stderr)

        after_calls = self._wait_calls(calls_file, 2, timeout=15.0)
        self.assertNotEqual(first_calls[0]["pid"], after_calls[1]["pid"])
        self.assertFalse(after_calls[1]["hasToken"])
        self.assertIn("--model", after_calls[1]["args"])
        self.assertIn(flag, after_calls[1]["args"])
        self.assertIn(sid, after_calls[1]["args"])

    def test_codex_restart_and_hibernate_restart(self):
        self._verify_restart("codex", hibernate_first=False)

    def test_codex_delayed_rollout_retries_and_resumes(self):
        self._verify_restart("codex", delay_saved=True)

    def test_codex_hibernate_survives_core_restart(self):
        self._verify_restart("codex", hibernate_first=True)

    def test_agy_restart_resumes_session(self):
        self._verify_restart("agy", hibernate_first=False)

    def test_mcode_restart_resumes_session(self):
        self._verify_restart("mcode", hibernate_first=False)

    def test_mcode_delayed_idle_retries_and_resumes(self):
        self._verify_restart("mcode", delay_saved=True)

    def test_template_helper_options_survive_core_restart(self):
        sid, _, _ = self._prepare_agent("codex")
        self.env["SID"] = sid
        launcher = str(ROOT / "mods/studio/runtime/agent_launcher.py")
        tpl_dir = self.home / ".config/herdr-core/templates"
        tpl_dir.mkdir(parents=True)
        (tpl_dir / "codex.md").write_text(
            f"---\ncommand: {sys.executable} -I -B {launcher} codex --herdr-template\n---\n"
        )
        expected = {
            "model": "gpt-5",
            "effort": "high",
            "require_mcp": ["m1", "m2"],
            "mcp_scope": "scope1",
        }
        self._hc("server", "start")
        res = self._hc(
            "run", "--json", "--bg", "--cwd", str(self.home),
            "--label", "studio.model=gpt-5",
            "--label", "studio.effort=high",
            "--label", "studio.mcp=m1,m2",
            "--label", "studio.scope=scope1",
            "codex",
        )
        self.assertEqual(res.returncode, 0, res.stderr)
        addr = json.loads(res.stdout)["address"]
        calls_file = self.home / "codex.calls"
        first_calls = self._wait_calls(calls_file, 1)

        inst_before = self._wait_instance("codex", lambda r: r.get("sessionId") == sid)
        self.assertEqual(inst_before.get("helperOptions"), expected)
        ver_before = self._ctl(
            "verify", "--agent", "codex", "--address", addr,
            "--pid", str(inst_before["childPid"]), "--expected", json.dumps(expected),
        )
        self.assertTrue(ver_before.get("verified"), ver_before)

        def has_resume(data):
            term = next((v for v in data["terminals"].values() if v.get("address") == addr), None)
            return term and term.get("keep") is True and bool(self._term_resume_argv(term))

        data = self._wait_json(has_resume, timeout=10.0)
        term = next(v for v in data["terminals"].values() if v.get("address") == addr)
        launch_argv = self._term_resume_argv(term)
        for token in ("--model", "gpt-5", "-c", 'model_reasoning_effort="high"', "resume", sid):
            self.assertIn(token, launch_argv)

        stop_res = self._hc("server", "stop")
        self.assertEqual(stop_res.returncode, 0, stop_res.stderr)
        time.sleep(0.4)
        start_res = self._hc("server", "start")
        self.assertEqual(start_res.returncode, 0, start_res.stderr)

        after_calls = self._wait_calls(calls_file, 2, timeout=15.0)
        self.assertNotEqual(first_calls[0]["pid"], after_calls[1]["pid"])
        for token in ("--model", "gpt-5", 'model_reasoning_effort="high"', "resume", sid):
            self.assertIn(token, after_calls[1]["args"])

        inst_after = self._wait_instance(
            "codex", lambda r: r.get("herdrAddress") == addr and r.get("childPid") == after_calls[1]["pid"],
        )
        self.assertEqual(inst_after.get("helperOptions"), expected)
        ver_after = self._ctl(
            "verify", "--agent", "codex", "--address", addr,
            "--pid", str(inst_after["childPid"]), "--expected", json.dumps(expected),
        )
        self.assertTrue(ver_after.get("verified"), ver_after)


if __name__ == "__main__":
    unittest.main()
