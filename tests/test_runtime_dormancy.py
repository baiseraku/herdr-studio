"""Tests for Studio-owned managed launchers, hooks, sleep/wake and guards."""
import json
import os
from pathlib import Path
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
from runtime import dormancy as d, history, session_hook, store

MOCK = """#!/usr/bin/python3
from pathlib import Path
import os, sys, json, time, subprocess
agent = Path(sys.argv[0]).name
if agent == "agy":
    lock = open(os.environ["LOCK"], "a")
if agent == "mcode" and "--session" not in sys.argv and not os.getenv("BLANK_MCODE"):
    time.sleep(0.2)
    subprocess.run([sys.executable, "-I", "-B", os.environ["HOOK"], "--mcode"],
                   input=json.dumps(dict(cwd=os.getcwd(), session_id=os.environ["SID"],
                                         hook_event_name="SessionStart")), text=True)
if agent == "codex":
    subprocess.run([sys.executable, "-I", "-B", os.environ["STUDIO_RUNTIME_CTL"],
                    "register", "--instance", os.environ["STUDIO_INSTANCE_ID"],
                    "--session", os.environ["SID"]], stdout=subprocess.DEVNULL)
with open("calls", "a") as f:
    print(json.dumps([os.getpid(), sys.argv[1:]]), file=f)
if Path("fail").exists():
    sys.exit(1)
while True:
    time.sleep(0.05)
"""


class RuntimeDormancyTests(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory(dir="/private/tmp" if sys.platform == "darwin" else None)
        self.addCleanup(box.cleanup)
        self.home = Path(box.name).resolve()
        env = patch.dict(os.environ, dict(
            HOME=str(self.home),
            PATH=str(self.home) + ":/usr/bin:/bin",
            HC_TERMINAL_ID="t42",
            HOOK=str(ROOT / "mods/studio/runtime/session_hook.py"),
            CODEX_HOME=str(self.home / ".codex"),
        ), clear=True)
        env.start()
        self.addCleanup(env.stop)
        self.term = dict(
            address="t42", state="live", created_ms=42, turn=2, reported=True,
            status_ms=2, status=dict(app="codex", state="idle"), foreground={"pid": 23},
        )
        self.sid = str(uuid.uuid4())

    def _mini(self):
        self.sid = "mvs_" + uuid.uuid4().hex
        root = self.home / ".minimax/v2"
        (root / "sqlite").mkdir(parents=True)
        path = root / "sessions/one"
        path.mkdir(parents=True)
        (path / "manifest.json").write_text(json.dumps(dict(sessionId=self.sid)))
        db = sqlite3.connect(root / "sqlite/runtime-state.sqlite")
        db.executescript("""
            CREATE TABLE local_runtime_sessions(session_id,title,status,archived,workspace_dir,history_relative_dir);
            CREATE TABLE local_runtime_background_tasks(owner_session_id,ended_at_ms,is_deleted);
            CREATE TABLE local_runtime_queue_items(session_id,status);
        """)
        db.execute("INSERT INTO local_runtime_sessions VALUES(?, 'Example','idle',0,?,'one')",
                   (self.sid, str(self.home)))
        db.commit()
        db.close()

    def _start(self, agent):
        if agent == "mcode":
            if not os.getenv("BLANK_MCODE"):
                self._mini()
        elif agent == "agy":
            root = self.home / ".gemini/antigravity-cli"
            for name in ("conversations", "presence"):
                (root / name).mkdir(parents=True)
            (root / "conversations" / (self.sid + ".db")).write_bytes(b"db")
            os.environ["LOCK"] = str(root / "presence" / (self.sid + ".lock"))
        else:
            root = self.home / ".codex/sessions/2026/12/01"
            root.mkdir(parents=True)
            (root / ("rollout-" + self.sid + ".jsonl")).write_text("{}")
        os.environ["SID"] = self.sid
        f = self.home / agent
        f.write_text(MOCK)
        f.chmod(0o700)
        self.term["status"]["app"] = "antigravity" if agent == "agy" else agent
        p = subprocess.Popen(
            [sys.executable, "-I", "-B", str(ROOT / "mods/studio/runtime/agent_launcher.py"),
             agent, "--model", "example"],
            cwd=self.home, stdin=subprocess.DEVNULL,
        )
        self.addCleanup(self._stop, p)
        self.term["foreground"]["pid"] = p.pid
        self.term["foreground"]["name"] = "Python"
        self.calls = self.home / "calls"
        for _ in range(100):
            if self.calls.exists() and self.calls.stat().st_size:
                break
            self.assertIsNone(p.poll())
            time.sleep(0.05)
        self.assertTrue(self.calls.exists())
        self.first = json.loads(self.calls.read_text().splitlines()[0])[0]

    def _stop(self, p):
        if p.poll() is None:
            p.terminate()
            p.wait(timeout=5)

    def _cycle(self, agent, flag, failure=False):
        self._start(agent)
        display = {
            "codex": "› Ask Codex to do anything\n GPT-6 high",
            "agy": "────\n>\n────\n? for shortcuts",
            "mcode": "────\n› Ask Mcode to do anything\n────\n◇ Example │ Auto",
        }[agent]
        if os.getenv("BLANK_MCODE"):
            self.term["turn"] = 1
            display = ("███╗   ███╗ ██████╗\n╭─ MCode ─╮\n╰────╯\n"
                       "────\n›  Ask Mcode to do anything\n────\n/work │ Auto │ ✦ model")
        screen = dict(how="screen", complete=True, text=display)
        with patch.object(d, "listing", return_value=[self.term]), \
             patch.object(d, "background"), \
             patch.object(d.store, "rpc", return_value=screen):
            # Works cleanly even without Ferret's peer-links.sqlite3 present.
            self.assertFalse(d.connected("t42", 42))
            self.assertFalse(d.scan()["t42"]["sleeping"])
            self.assertFalse(d.main(["sleep", "t42", "44"])["ok"])
            if not flag:
                self.term["turn"] = 2
                self.assertFalse(d.main(["sleep", "t42", "42"])["ok"])
                self.term["turn"] = 1
                screen["text"] = "────\n› Ask Mcode to do anything\n────\n◇ Unregistered │ Auto"
                self.assertFalse(d.main(["sleep", "t42", "42"])["ok"])
                screen["text"] = display
            check = d.main(["check", "t42", "42"])
            self.assertTrue(check["ok"], check)
            screen["text"] = display.replace("› ", "› draft ").replace(">", "> draft")
            self.assertFalse(d.main(["auto", "t42", "42"])["ok"])
            screen["text"] = display
            result = d.main(["auto", "t42", "42"])
            self.assertTrue(result["ok"], result)
            self.assertTrue(d.scan()["t42"]["sleeping"])
            with self.assertRaises(ProcessLookupError):
                os.kill(self.first, 0)
            if failure:
                (self.home / "fail").touch()
                self.assertFalse(d.main(["wake", "t42", "42"])["ok"])
                self.assertTrue(d.scan()["t42"]["sleeping"])
                (self.home / "fail").unlink()
            result = d.main(["wake", "t42", "42"])
            self.assertTrue(result["ok"], result)
            self.assertFalse(d.scan()["t42"]["sleeping"])
            pid, args = json.loads(self.calls.read_text().splitlines()[-1])
            self.assertNotEqual(self.first, pid)
            if flag:
                self.assertEqual(args[-4:], ["--model", "example", flag, self.sid])
            else:
                self.assertEqual(args, ["--model", "example"])
                self.assertIsNone(d.records()[0]["sessionId"])
                self.assertTrue(d.main(["check", "t42", "42"])["ok"])
            self.assertFalse(d.main(["wake", "t42", "42"])["ok"])

    def test_codex(self):
        self._cycle("codex", "resume", True)

    def test_agy(self):
        self._cycle("agy", "--conversation")

    def test_mcode(self):
        self._cycle("mcode", "--session", True)

    def test_blank_mcode(self):
        os.environ["BLANK_MCODE"] = "1"
        self._cycle("mcode", None, True)

    def test_peer_links_optional_guard(self):
        db_path = self.home / "Library/Application Support/Ferret/peer-links.sqlite3"
        db_path.parent.mkdir(parents=True)
        conn = sqlite3.connect(db_path)
        conn.execute("CREATE TABLE links(a TEXT, b TEXT)")
        conn.execute("INSERT INTO links VALUES('t42@42', 't99@99')")
        conn.commit()
        conn.close()
        self.assertTrue(d.connected("t42", 42))
        self.assertFalse(d.connected("t1", 1))
        # Existing database with missing table or corruption must fail closed.
        db_path.unlink()
        conn = sqlite3.connect(db_path)
        conn.execute("CREATE TABLE other(x TEXT)")
        conn.commit()
        conn.close()
        with self.assertRaises(sqlite3.Error):
            d.connected("t42", 42)
        with patch.object(d, "listing", return_value=[self.term]), \
             patch.object(d, "background"):
            res = d.main(["check", "t42", "42"])
            self.assertFalse(res["ok"])

    def test_guards_and_hook_install(self):
        row = dict(agent="codex", herdrAddress="t42", sessionId=self.sid,
                   launcherPid=23, childPid=24, state="running",
                   codexHome=str(self.home / ".codex"))
        with patch.object(d, "listing", return_value=[self.term]) as listing:
            for state in ("working", "blocked", "unknown", "error"):
                self.term["status"]["state"] = state
                with self.assertRaises(d.Refused):
                    d.verify_foreground("t42", 42, row, True)
            self.term["status"]["state"] = "idle"
            self.term["status_ms"] = time.time() * 1000
            with self.assertRaises(d.Refused):
                d.verify_foreground("t42", 42, row, True)
            listing.return_value.append(dict(parent="t42", state="live"))
            with self.assertRaises(d.Refused):
                d.verify_foreground("t42", 42, row, False)
        with patch.object(subprocess, "check_output", return_value="24 23 codex\n25 24 /bin/zsh"):
            with self.assertRaises(d.Refused):
                d.tools_only(24)
        self.assertIsNone(history.resume_args("agy", ["--prompt", "private"], self.sid))
        # mcode hook install replaces legacy Ferret hook, keeps custom entries, respects enabled=false
        root = self.home / ".minimax"
        root.mkdir(parents=True, exist_ok=True)
        (root / "hooks.json").write_text(json.dumps({"enabled": True, "hooks": {"SessionStart": [
            {"hooks": [{"type": "command", "command": "/Users/x/.codeisland/codeisland-bridge", "timeout": 5}]},
            {"hooks": [{"type": "command", "command": "/usr/bin/python3 -I -B /Applications/Ferret.app/Contents/Resources/codex_switch/mcode_session.py", "timeout": 4}]},
        ]}}))
        script = ROOT / "mods/studio/runtime/session_hook.py"
        self.assertTrue(session_hook.install_mcode(root, script))
        m_cmds = [h["command"] for e in json.loads((root / "hooks.json").read_text())["hooks"]["SessionStart"] for h in e["hooks"]]
        self.assertTrue(any("codeisland-bridge" in c for c in m_cmds))
        self.assertFalse(any("Ferret.app" in c for c in m_cmds))
        self.assertTrue(any("session_hook.py --mcode" in c for c in m_cmds))
        self.assertFalse(session_hook.install_mcode(root, script))
        path = root / "hooks.json"
        path.write_text('{"enabled":false}')
        with self.assertRaises(ValueError):
            session_hook.install_mcode(root, script)
        self.assertEqual(path.read_text(), '{"enabled":false}')
        # codex hook install replaces legacy Ferret hook, keeps codeisland-bridge, and is idempotent
        croot = self.home / ".codex"
        croot.mkdir(parents=True, exist_ok=True)
        (croot / "hooks.json").write_text(json.dumps({"hooks": {"SessionStart": [
            {"hooks": [{"type": "command", "command": "/Users/x/.codeisland/codeisland-bridge --source codex", "timeout": 5}]},
            {"hooks": [{"type": "command", "command": "/usr/bin/python3 -B /Applications/Ferret.app/Contents/Resources/codex_switch/session_hook.py", "timeout": 5}]},
        ]}}))
        self.assertTrue(session_hook.install_codex(croot, script))
        c_cmds = [h["command"] for e in json.loads((croot / "hooks.json").read_text())["hooks"]["SessionStart"] for h in e["hooks"]]
        self.assertTrue(any("codeisland-bridge" in c for c in c_cmds))
        self.assertFalse(any("Ferret.app" in c for c in c_cmds))
        self.assertTrue(any("session_hook.py --codex" in c for c in c_cmds))
        self.assertFalse(session_hook.install_codex(croot, script))

    def test_history_and_guard_regressions(self):
        # codex_safe_args skips non-whitelisted value options without losing later flags
        args = [
            "-c", 'model_reasoning_effort="low"', "--add-dir", "/tmp/x",
            "-i", "shot.png", "--output-schema", "s.json", "--local-provider", "ollama",
            "--model", "gpt-5", "--profile", "dev", "--sandbox", "read-only",
            "--ask-for-approval", "on-request", "initial prompt",
        ]
        self.assertEqual(
            history.codex_safe_args(args, "/work"),
            ["--model", "gpt-5", "--profile", "dev",
             "--sandbox", "read-only", "--ask-for-approval", "on-request"],
        )
        # Unknown options fail closed instead of silently dropping later safety flags
        self.assertIsNone(history.codex_safe_args(["--unknown", "value", "--sandbox", "read-only"], "/cwd"))
        self.assertIsNone(history.codex_safe_args(["--unknown=value", "--sandbox", "read-only"], "/cwd"))
        self.assertEqual(
            history.codex_safe_args(["--no-alt-screen", "--sandbox", "read-only"], "/cwd"),
            ["--sandbox", "read-only"],
        )
        # Codex empty_prompt accepts non-gpt model status lines but rejects prose
        self.assertTrue(history.empty_prompt(
            "codex", "› Ask Codex to do anything\nclaude-sonnet-4-5 high · 92% left",
        ))
        self.assertTrue(history.empty_prompt(
            "codex", "› Ask Codex to do anything\ndeepseek/deepseek-r1 · 100% left",
        ))
        self.assertFalse(history.empty_prompt(
            "codex", "› Ask Codex to do anything\nPlease review the diff above.",
        ))
        # manifest.json non-dict must return None instead of crashing
        self._mini()
        manifest = self.home / ".minimax/v2/sessions/one/manifest.json"
        manifest.write_text("[]")
        self.assertIsNone(history.mcode_title(dict(
            sessionId=self.sid, runtime=str(self.home / ".minimax"), cwd=str(self.home),
        )))
        # verify_foreground tolerates labels=None
        row = dict(agent="codex", herdrAddress="t42", sessionId=self.sid,
                   launcherPid=23, childPid=24, state="running",
                   codexHome=str(self.home / ".codex"))
        term_none_labels = dict(self.term, labels=None)
        with patch.object(d, "listing", return_value=[term_none_labels]):
            self.assertEqual(d.verify_foreground("t42", 42, row, False)["address"], "t42")
        # tools_only rejects whitelisted paths hidden inside shell arguments or inline flags
        for bad in (
            '24 23 codex\n25 24 /bin/bash -c "cat /x/manage_mcp/server.py"',
            '24 23 codex\n25 24 /usr/bin/python3 -c "open(\'/x/typesafe-mcp/launch.py\')"',
            "24 23 codex\n25 24 /usr/bin/python3 -c'import os' /x/manage_mcp/server.py",
            "24 23 codex\n25 24 /usr/bin/python3 -mhttp.server /x/manage_mcp/server.py",
            "24 23 codex\n25 24 /opt/homebrew/bin/node -e'process.exit(1)' /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /opt/homebrew/bin/node --eval=1 /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /opt/homebrew/bin/node --print=1 /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /opt/homebrew/bin/node -r /tmp/evil.js /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /usr/bin/env NODE_OPTIONS=--require=/tmp/e.js node /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /usr/bin/python3 evil.py /x/manage_mcp/server.py",
            "24 23 codex\n25 24 /usr/bin/python3 /x/../manage_mcp/server.py",
            "24 23 codex\n25 24 codex-code-mode-host --port 9",
            "24 23 codex\n25 24 /usr/local/bin/../codex-code-mode-host",
        ):
            with patch.object(subprocess, "check_output", return_value=bad):
                with self.assertRaises(d.Refused):
                    d.tools_only(24)
        for good in (
            "24 23 codex\n25 24 /usr/bin/python3 -I -B /x/manage_mcp/server.py",
            "24 23 codex\n25 24 /usr/bin/python3 -u /x/typesafe-mcp/launch.py",
            "24 23 codex\n25 24 /opt/homebrew/bin/node --no-warnings /x/mcp/zotero-server.mjs",
            "24 23 codex\n25 24 /opt/homebrew/bin/node --experimental-strip-types /x/Chumi/server/mcp/main.ts",
            "24 23 codex\n25 24 /usr/bin/env node /x/obsidian-cli-mcp/dist/index.js",
            "24 23 codex\n25 24 /usr/local/bin/codex-code-mode-host --port 9",
        ):
            with patch.object(subprocess, "check_output", return_value=good):
                d.tools_only(24)
        # session_hook rejects malformed non-dict JSON and deduplicates same-script entries
        bad_root = self.home / ".bad-hooks"
        bad_root.mkdir()
        (bad_root / "hooks.json").write_text("[]")
        script = ROOT / "mods/studio/runtime/session_hook.py"
        with self.assertRaises(ValueError):
            session_hook.install_mcode(bad_root, script)
        (bad_root / "hooks.json").write_text(json.dumps({"hooks": {"SessionStart": [
            {"hooks": [{"type": "command", "command": f"/usr/bin/python3 {script} --codex", "timeout": 9}]},
        ]}}))
        self.assertTrue(session_hook.install_codex(bad_root, script))
        text = (bad_root / "hooks.json").read_text()
        self.assertTrue(text.endswith("\n") and "\n  " in text)
        cmds = [h["command"] for e in json.loads(text)["hooks"]["SessionStart"] for h in e["hooks"]]
        self.assertEqual(len(cmds), 1)
        # UUIDv7 codex rollout fast path
        ts_ms = int(time.time() * 1000)
        raw_v7 = ((ts_ms & ((1 << 48) - 1)) << 80) | (0x7 << 76) | (0x2 << 62) | 0x1234
        v7_sid = str(uuid.UUID(int=raw_v7))
        tm = time.localtime(ts_ms / 1000.0)
        day_dir = self.home / ".codex/sessions" / f"{tm.tm_year:04d}" / f"{tm.tm_mon:02d}" / f"{tm.tm_mday:02d}"
        day_dir.mkdir(parents=True, exist_ok=True)
        (day_dir / f"rollout-test-{v7_sid}.jsonl").write_text("{}")
        self.assertTrue(history.saved(dict(
            agent="codex", cwd=str(self.home), codexHome=str(self.home / ".codex"), sessionId=v7_sid,
        )))


if __name__ == "__main__":
    unittest.main()
