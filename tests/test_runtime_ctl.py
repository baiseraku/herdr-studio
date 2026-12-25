"""Tests for Studio's public runtime/ctl.py (protocol v1) and runtime/setup.py."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "mods/studio"))
from runtime import ctl, setup, store

MOCK_CODEX = """#!/usr/bin/python3
import os, subprocess, sys, time
subprocess.run([sys.executable, "-I", "-B", os.environ["STUDIO_RUNTIME_CTL"],
                "register", "--instance", os.environ["STUDIO_INSTANCE_ID"],
                "--session", os.environ["SID"]], stdout=subprocess.DEVNULL)
while True:
    time.sleep(0.05)
"""


class RuntimeCtlTests(unittest.TestCase):
    def setUp(self):
        box = tempfile.TemporaryDirectory(dir="/private/tmp" if sys.platform == "darwin" else None)
        self.addCleanup(box.cleanup)
        self.home = Path(box.name).resolve()
        env = patch.dict(os.environ, dict(
            HOME=str(self.home),
            PATH=str(self.home) + ":/usr/bin:/bin",
            HC_TERMINAL_ID="t10",
            CODEX_HOME=str(self.home / ".codex"),
        ), clear=True)
        env.start()
        self.addCleanup(env.stop)

    def _run_ctl(self, *args):
        proc = subprocess.run(
            [sys.executable, "-I", "-B", str(ROOT / "mods/studio/runtime/ctl.py"), *args],
            capture_output=True, text=True, timeout=15,
        )
        return proc.returncode, json.loads(proc.stdout)

    def test_version_and_setup(self):
        code, info = self._run_ctl("version")
        self.assertEqual(code, 0)
        self.assertEqual(info["protocol"], 1)
        self.assertTrue(Path(info["launcher"]).is_file())
        self.assertEqual(info["agents"], ["codex", "agy", "mcode"])

        menu = self.home / ".config/herdr-app/programs.json"
        menu.parent.mkdir(parents=True)
        menu.write_text('{"programs":{"other":{"run":["x"]},"mcode":{"name":"MiniMax"}}}')
        res = setup.configure_herdr(self.home, hooks=True)
        self.assertEqual(res["updated"], 4)
        self.assertTrue(res["codexHook"])
        self.assertTrue(res["mcodeHook"])
        res2 = setup.configure_herdr(self.home, hooks=True)
        self.assertEqual(res2["updated"], 0)
        self.assertFalse(res2["codexHook"])
        self.assertFalse(res2["mcodeHook"])
        programs = json.loads(menu.read_text())["programs"]
        self.assertEqual(programs["other"]["run"], ["x"])
        self.assertEqual(programs["mcode"]["name"], "MiniMax")
        for key, agent in setup.PROGRAMS.items():
            tpl = self.home / ".config/herdr-core/templates" / f"{agent}.md"
            self.assertIn("command: " + " ".join(programs[key]["run"]), tpl.read_text())

        # Respect custom CODEX_HOME when installing hooks.
        custom_codex = self.home / "custom-codex"
        with patch.dict(os.environ, {"CODEX_HOME": str(custom_codex)}):
            res3 = setup.configure_herdr(self.home, hooks=True)
            self.assertTrue(res3["codexHook"])
        self.assertTrue((custom_codex / "hooks.json").is_file())

    def test_lifecycle_control_and_sleep_exclusion(self):
        sid = str(uuid.uuid4())
        os.environ["SID"] = sid
        sdir = self.home / ".codex/sessions/2026/12/01"
        sdir.mkdir(parents=True)
        (sdir / f"rollout-{sid}.jsonl").write_text("{}")
        codex = self.home / "codex"
        codex.write_text(MOCK_CODEX)
        codex.chmod(0o700)
        p = subprocess.Popen(
            [sys.executable, "-I", "-B", str(ROOT / "mods/studio/runtime/agent_launcher.py"), "codex"],
            cwd=self.home, stdin=subprocess.DEVNULL,
        )
        self.addCleanup(lambda: (p.terminate(), p.wait(timeout=5)) if p.poll() is None else None)
        instance = None
        for _ in range(100):
            _, listing = self._run_ctl("list", "--agent", "codex")
            if listing["instances"] and listing["instances"][0].get("sessionId") == sid:
                instance = listing["instances"][0]
                break
            time.sleep(0.05)
        self.assertIsNotNone(instance)
        iid = instance["instanceId"]
        code, ver = self._run_ctl("verify", "--agent", "codex", "--address", "t10", "--pid", str(p.pid))
        self.assertEqual(code, 0)
        self.assertTrue(ver["verified"])
        self.assertFalse(ver["sleeping"])

        term = dict(address="t10", state="live", created_ms=99, parent=None,
                    status=dict(app="codex", state="idle"),
                    foreground=dict(pid=p.pid, name="Python", cwd=str(self.home)))
        with patch.object(ctl.store, "hc_list", return_value=[term]), \
             patch.object(ctl.store, "hc_get", return_value=term):
            disc = ctl.cmd_discover(str(self.home / ".codex"))
            self.assertTrue(disc["allIdle"])
            self.assertEqual(disc["managedRestorableCount"], 1)

        # Account switch stop & resume round-trip
        expected = json.dumps({iid: {"sessionId": sid, "childPid": instance["childPid"]}})
        code, stopped = self._run_ctl("control", "--action", "stop_for_switch",
                                      "--instances", iid, "--expected", expected)
        self.assertEqual(code, 0, stopped)
        self.assertEqual(stopped["results"][0]["status"], "stopped")
        code, resumed = self._run_ctl("control", "--action", "resume", "--instances", iid)
        self.assertEqual(code, 0, resumed)
        self.assertEqual(resumed["results"][0]["status"], "running")

        # Mark as studioSleep and verify discover excludes it & control rejects it
        row = store.lookup_instance(iid)
        reply = store.control_socket(iid, "hibernate", 8.0, dict(
            created=99, sessionId=sid, childPid=row["childPid"],
        ))
        self.assertTrue(reply["ok"], reply)
        code, ver_sleep = self._run_ctl("verify", "--agent", "codex", "--address", "t10", "--pid", str(p.pid))
        self.assertTrue(ver_sleep["verified"])
        self.assertTrue(ver_sleep["sleeping"])
        # Sleeping verify must also validate expected helperOptions
        code, ver_mismatch = self._run_ctl(
            "verify", "--agent", "codex", "--address", "t10", "--pid", str(p.pid),
            "--expected", json.dumps({"model": "gpt-5"}),
        )
        self.assertEqual(code, 0)
        self.assertFalse(ver_mismatch["verified"])
        with patch.object(ctl.store, "hc_list", return_value=[term]), \
             patch.object(ctl.store, "hc_get", return_value=term):
            disc = ctl.cmd_discover(str(self.home / ".codex"))
            self.assertEqual(disc["sessions"], [])
        code, denied = self._run_ctl("control", "--action", "resume", "--instances", iid)
        self.assertEqual(code, 1)
        self.assertEqual(denied["results"][0]["error"], "studio_sleeping")

        # Wake from studioSleep, then stop_for_switch + resume must NOT deadlock
        sleep_row = store.lookup_instance(iid)
        woke = store.control_socket(iid, "wake", 8.0, sleep_row)
        self.assertTrue(woke["ok"], woke)
        after_wake = store.lookup_instance(iid)
        self.assertNotIn("studioSleep", after_wake)
        expected2 = json.dumps({iid: {"sessionId": sid, "childPid": after_wake["childPid"]}})
        code, stopped2 = self._run_ctl("control", "--action", "stop_for_switch",
                                       "--instances", iid, "--expected", expected2)
        self.assertEqual(code, 0, stopped2)
        self.assertFalse(store.sleeping(store.lookup_instance(iid)))
        code, resumed2 = self._run_ctl("control", "--action", "resume", "--instances", iid)
        self.assertEqual(code, 0, resumed2)
        self.assertEqual(resumed2["results"][0]["status"], "running")

    def test_ctl_edge_cases_and_setup_disabled_mcode(self):
        # store_busy must not be rewritten to launcher_unavailable
        with patch.object(ctl.store, "lifecycle_lock", side_effect=store.StoreError("store_busy")):
            res = ctl.cmd_control("stop_for_switch", ["inst_abc"])
            self.assertFalse(res["ok"])
            self.assertEqual(res["results"][0]["error"], "store_busy")
        # valid_instance runs before acting on earlier instances
        with patch.object(ctl.store, "control_socket") as sock:
            with self.assertRaises(store.StoreError):
                ctl.cmd_control("status", ["valid_1", "../bad"])
            sock.assert_not_called()
        # discover must not collapse multiple entries with herdrAddress=None
        pid = os.getpid()
        home_str = str((self.home / ".codex").resolve())
        fake_rows = {
            "inst1": dict(agent="codex", instanceId="inst1", launcherPid=pid, childPid=pid,
                          state="running", herdrAddress=None, codexHome=home_str),
            "inst2": dict(agent="codex", instanceId="inst2", launcherPid=pid, childPid=pid,
                          state="running", herdrAddress=None, codexHome=home_str),
        }
        with patch.object(ctl.store, "load_instances", return_value=fake_rows), \
             patch.object(ctl.store, "hc_list", return_value=[]):
            disc = ctl.cmd_discover(home_str)
            ids = {s["instanceId"] for s in disc["sessions"]}
            self.assertEqual(ids, {"inst1", "inst2"})
        # setup continues installing codex hook when MiniMax hooks are disabled
        mroot = self.home / ".minimax"
        mroot.mkdir(parents=True, exist_ok=True)
        (mroot / "hooks.json").write_text('{"enabled": false}\n')
        out = setup.configure_herdr(self.home, hooks=True)
        self.assertTrue(out["codexHook"])
        self.assertFalse(out["mcodeHook"])
        self.assertIn("mcodeHookSkipped", out)
        # Newly created codex hooks.json must not include MiniMax's enabled flag
        codex_hooks = json.loads((self.home / ".codex/hooks.json").read_text())
        self.assertNotIn("enabled", codex_hooks)
        # mutate_instance skips rewriting when doc["instances"] is unchanged
        store.update_instance("noop1", dict(instanceId="noop1", launcherPid=pid))
        with patch.object(store, "write_file", wraps=store.write_file) as wf:
            store.mutate_instance("noop1", lambda entries, key: entries.get(key))
            wf.assert_not_called()


if __name__ == "__main__":
    unittest.main()
