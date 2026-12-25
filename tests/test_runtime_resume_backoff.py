"""Exercise OSC 7577 retries with a deterministic clock and shared registry."""
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "mods/studio"))
from runtime import launcher


class ResumeBackoffTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir="/private/tmp" if sys.platform == "darwin" else None)
        self.addCleanup(temp.cleanup)
        runtime_dir = Path(temp.name) / "runtime"
        runtime_dir.mkdir(mode=0o700)
        self.registry_file = runtime_dir / "sessions.json"
        self.start_patch(patch.dict(os.environ, {
            "STUDIO_LAUNCHERS_DIR": temp.name,
            "STUDIO_RUNTIME_DIR": str(runtime_dir),
        }))
        self.inst = launcher.ManagedLauncher("mcode")
        self.inst.osc_token = "test"
        self.inst.child = SimpleNamespace(pid=123, poll=lambda: None)
        self.row = dict(agent="mcode", cwd="/w", sessionId="mvs_" + uuid.uuid4().hex, generation=1)
        self.clock = self.start_patch(patch.object(launcher.time, "monotonic"))
        path = self.start_patch(patch.object(launcher.store, "registry_path"))
        self.stat = path.return_value.stat.return_value
        self.stat.st_mtime_ns = 100
        self.lookup = self.start_patch(patch.object(
            launcher.store, "lookup_instance", side_effect=lambda _: dict(self.row),
        ))
        self.saved = self.start_patch(patch.object(launcher.history, "saved", return_value=False))
        self.emit = self.start_patch(patch.object(launcher.osc_resume, "emit", return_value=True))

    def start_patch(self, patcher):
        self.addCleanup(patcher.stop)
        return patcher.start()

    def tick(self, now, **changes):
        self.clock.return_value = now
        if changes:
            self.row.update(changes)
            self.stat.st_mtime_ns += 1
        self.inst._sync_osc_resume()

    def test_unrelated_writes_do_not_reset_or_bypass_backoff(self):
        attempts = []
        for now in range(91):
            self.stat.st_mtime_ns += 1
            self.tick(now)
            if self.saved.called:
                attempts.append(now)
                self.saved.reset_mock()
        self.assertEqual(attempts, [0, 2, 6, 14, 30, 60, 90])

    def test_saved_session_replaces_old_command_during_backoff(self):
        self.saved.return_value = True
        self.tick(0)
        self.saved.return_value = False
        self.tick(1, sessionId="mvs_" + uuid.uuid4().hex)
        for now in (3, 7, 15, 31):
            self.tick(now)
        self.saved.return_value = True
        new_sid = "mvs_" + uuid.uuid4().hex
        self.tick(32, sessionId=new_sid)
        self.assertEqual(self.inst.reported_resume[0], new_sid)
        self.assertEqual(self.emit.call_count, 2)

    def test_each_key_change_restarts_at_two_seconds(self):
        self.tick(0)
        for now, change in [(1, dict(generation=2)), (4, dict(cwd="/other")),
                            (7, dict(sessionId="mvs_" + uuid.uuid4().hex))]:
            self.saved.reset_mock()
            self.tick(now, **change)
            self.saved.assert_called_once()
            self.tick(now + 1)
            self.saved.assert_called_once()
            self.tick(now + 2)
            self.assertEqual(self.saved.call_count, 2)

    def test_retry_without_registry_change_stops_after_success(self):
        self.tick(0)
        self.saved.return_value = True
        self.tick(1)
        self.emit.assert_not_called()
        self.lookup.assert_called_once()
        self.tick(2)
        self.emit.assert_called_once()
        self.tick(10)
        self.assertEqual(self.lookup.call_count, 2)

    def test_clearing_session_cancels_pending_retry(self):
        sid = self.row["sessionId"]
        self.tick(0)
        self.tick(2)
        self.tick(3, sessionId=None)
        self.saved.return_value = True
        self.tick(4, sessionId=sid)
        self.emit.assert_called_once()

    def test_transient_registry_error_does_not_consume_session_change(self):
        for now in (0, 2, 6, 14, 30):
            self.tick(now)
        self.lookup.side_effect = OSError("busy")
        new_sid = "mvs_" + uuid.uuid4().hex
        self.tick(31, sessionId=new_sid)
        self.lookup.reset_mock()
        self.lookup.side_effect = lambda _: dict(self.row)
        self.saved.return_value = True
        self.tick(32)
        self.lookup.assert_not_called()
        self.tick(33)
        self.emit.assert_called_once()
        self.assertEqual(self.inst.reported_resume[0], new_sid)

    def test_agy_skips_lsof_when_presence_mtime_unchanged_and_backs_off(self):
        agy = launcher.ManagedLauncher("agy")
        agy.osc_token = "test"
        agy.child = SimpleNamespace(pid=456, poll=lambda: None)
        sid = str(uuid.uuid4())
        presence = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: presence.rmdir() if presence.exists() else None)
        with patch.object(launcher.Path, "home", return_value=presence), \
             patch.object(launcher.history, "agy_id", return_value=sid) as agy_id:
            (presence / ".gemini/antigravity-cli/presence").mkdir(parents=True)
            self.addCleanup(lambda: __import__("shutil").rmtree(presence / ".gemini", ignore_errors=True))
            self.saved.return_value = True
            self.clock.return_value = 0.0
            agy._sync_osc_resume()
            self.assertEqual(agy_id.call_count, 1)
            self.assertIsNotNone(agy.reported_resume)
            # Same mtime after 10s must skip lsof
            self.clock.return_value = 11.0
            agy._sync_osc_resume()
            self.assertEqual(agy_id.call_count, 1)
            # Error triggers exponential backoff
            agy._agy_presence_mtime = -1
            agy_id.side_effect = OSError("lsof failed")
            self.clock.return_value = 22.0
            agy._sync_osc_resume()
            self.assertEqual(agy._agy_failures, 1)
            self.assertEqual(agy._next_resume_check, 24.0)

    def _codex_inst(self, gen=1, pid=777, code=-15):
        inst = launcher.ManagedLauncher("codex")
        inst.generation = gen
        inst.child = SimpleNamespace(pid=pid, poll=lambda: code)
        return inst

    def _codex_row(self, inst, sid, **extra):
        row = dict(
            agent="codex", instanceId=inst.instance, generation=inst.generation,
            launcherPid=os.getpid(), childPid=inst.child.pid, state="running", sessionId=sid,
        )
        row.update(extra)
        return row

    def _sleep_row(self, row, address="t1", **extra):
        sid = row["sessionId"]
        return dict(
            row, state="paused", childPid=0,
            studioSleep=dict(created=1, session=sid, address=address, launcher=os.getpid()),
            **extra,
        )

    def _set_pending(self, inst, mode="hibernate", at=0.0, **extra):
        inst._stop_pending = dict(mode=mode, child=inst.child, at=at, generation=inst.generation, **extra)

    def _stored(self, inst):
        return launcher.store.load_instances().get(inst.instance)

    def test_stop_timeout_delayed_exit_and_wake_rollback(self):
        inst = self._codex_inst()
        sid = str(uuid.uuid4())
        running_row = self._codex_row(inst, sid)
        sleep_row = self._sleep_row(running_row)
        with patch.object(launcher.store, "registry_path", return_value=self.registry_file):
            launcher.store.update_instance(inst.instance, running_row)
            self._set_pending(inst, sleep_row=sleep_row)
            self.clock.return_value = 2.0
            self.assertTrue(launcher.ops.settle_pending_stop(inst))
            self.assertTrue(inst.paused)
            self.assertEqual(inst.sleep_row, sleep_row)
            self.assertIsNone(inst._stop_pending)
            self.assertEqual(self._stored(inst), sleep_row)

        # _wake failing with StoreError after child started must terminate child & roll back
        terminated = []
        class FakeProc:
            def __init__(self):
                self.pid = 888
                self.dead = False
            def poll(self):
                return 0 if self.dead else None
            def terminate(self):
                terminated.append(True)
                self.dead = True
            def wait(self, timeout=None):
                return 0
        proc = FakeProc()
        row = self._sleep_row(running_row, herdrAddress="t1", cwd="/w")
        inst.paused = True
        inst.sleep_row = row
        def bad_spawn(args, cwd):
            inst.child = proc
            raise launcher.store.StoreError("store_busy")
        self.saved.return_value = True
        with patch.object(launcher.store, "registry_path", return_value=self.registry_file), \
             patch.object(inst, "spawn", side_effect=bad_spawn):
            launcher.store.update_instance(inst.instance, row)
            err = inst._wake(row, {"expectedSessionId": sid})
            self.assertEqual(err, "resume_failed")
            self.assertTrue(terminated)
            self.assertEqual(self._stored(inst), row)

    def test_settle_pending_stop_retries_on_write_error_and_recovers(self):
        inst = self._codex_inst()
        sid = str(uuid.uuid4())
        running_row = self._codex_row(inst, sid)
        sleep_row = self._sleep_row(running_row)
        with patch.object(launcher.store, "registry_path", return_value=self.registry_file):
            launcher.store.update_instance(inst.instance, running_row)
            self._set_pending(inst, sleep_row=sleep_row)
            real_write = launcher.store.write_file
            writes = {"n": 0}
            def flaky_write(path, value):
                writes["n"] += 1
                if writes["n"] == 1:
                    raise OSError("transient disk error")
                return real_write(path, value)

            with patch.object(launcher.store, "write_file", side_effect=flaky_write):
                self.clock.return_value = 2.0
                self.assertFalse(launcher.ops.settle_pending_stop(inst))
                # Must NOT enter paused=True / _stop_pending=None split state
                self.assertFalse(inst.paused)
                self.assertIsNone(inst.sleep_row)
                self.assertIsNotNone(inst._stop_pending)
                self.assertEqual(inst._stop_pending["attempts"], 1)
                self.assertAlmostEqual(inst._stop_pending["retry_at"], 2.25)
                self.assertEqual(self._stored(inst)["state"], "running")
                # Main loop timeout must stay bounded by retry_at - now (never None)
                timeout = launcher.ops.main_loop_timeout(
                    inst.paused, True, inst._stop_pending["retry_at"], None, 0.0, now=2.1,
                )
                self.assertIsNotNone(timeout)
                self.assertAlmostEqual(timeout, 0.15)
                # Before retry_at, retry is deferred
                self.clock.return_value = 2.1
                self.assertFalse(launcher.ops.settle_pending_stop(inst))
                self.assertEqual(writes["n"], 1)
                # At retry_at, retry succeeds and reconciles memory + sessions.json
                self.clock.return_value = 2.25
                self.assertTrue(launcher.ops.settle_pending_stop(inst))
                self.assertTrue(inst.paused)
                self.assertEqual(inst.sleep_row, sleep_row)
                self.assertIsNone(inst._stop_pending)
                self.assertEqual(self._stored(inst), sleep_row)

            # Also verify switch mode write failure -> retry -> recovery
            inst2 = self._codex_inst(gen=2, pid=778)
            launcher.store.update_instance(inst2.instance, self._codex_row(inst2, sid))
            self._set_pending(inst2, mode="switch", at=10.0)
            writes["n"] = 0
            with patch.object(launcher.store, "write_file", side_effect=flaky_write):
                self.clock.return_value = 11.0
                self.assertFalse(launcher.ops.settle_pending_stop(inst2))
                self.assertFalse(inst2.paused)
                self.assertIsNotNone(inst2._stop_pending)
                self.clock.return_value = 11.25
                self.assertTrue(launcher.ops.settle_pending_stop(inst2))
                self.assertTrue(inst2.paused)
                self.assertIsNone(inst2._stop_pending)
                persisted = self._stored(inst2)
                self.assertEqual(persisted["state"], "paused")
                self.assertEqual(persisted["childPid"], 0)
                self.assertEqual(persisted["sessionId"], sid)

            # Immediate hibernate stop write failure keeps _stop_pending retryable
            inst3 = self._codex_inst(gen=1, pid=779)
            inst3.address = "t9"
            state3 = {"code": None}
            inst3.child = SimpleNamespace(pid=779, poll=lambda: state3["code"])
            row3 = self._codex_row(inst3, sid, herdrAddress="t9", cwd="/w")
            launcher.store.update_instance(inst3.instance, row3)
            self.saved.return_value = True
            writes["n"] = 0
            def stop_ok(_budget):
                state3["code"] = -15
                return True
            with patch.object(inst3, "_stop_child", side_effect=stop_ok), \
                 patch.object(launcher.store, "write_file", side_effect=flaky_write):
                self.clock.return_value = 20.0
                err = inst3._hibernate(row3, dict(created=9, expectedChildPid=779, expectedSessionId=sid))
                self.assertEqual(err, "verification_failed")
                self.assertFalse(inst3.paused)
                self.assertIsNotNone(inst3._stop_pending)
                self.clock.return_value = 20.25
                self.assertTrue(launcher.ops.settle_pending_stop(inst3))
                self.assertTrue(inst3.paused)
                self.assertTrue(launcher.store.sleeping(self._stored(inst3)))

    def test_settle_pending_stop_rejects_stale_generation_and_foreign_pid(self):
        inst = self._codex_inst()
        sid = str(uuid.uuid4())
        newer_row = self._codex_row(inst, sid, generation=2, childPid=999)
        old_sleep = self._sleep_row(self._codex_row(inst, sid))
        with patch.object(launcher.store, "registry_path", return_value=self.registry_file):
            launcher.store.update_instance(inst.instance, newer_row)
            self._set_pending(inst, sleep_row=old_sleep)
            self.clock.return_value = 1.0
            self.assertFalse(launcher.ops.settle_pending_stop(inst))
            self.assertFalse(inst.paused)
            self.assertIsNone(inst.sleep_row)
            self.assertIsNone(inst._stop_pending)
            self.assertEqual(self._stored(inst), newer_row)

            # Foreign launcherPid must also not be overwritten
            foreign_row = dict(newer_row, generation=1, launcherPid=os.getpid() + 9999)
            launcher.store.update_instance(inst.instance, foreign_row)
            self._set_pending(inst, sleep_row=old_sleep)
            self.assertFalse(launcher.ops.settle_pending_stop(inst))
            self.assertFalse(inst.paused)
            self.assertEqual(self._stored(inst), foreign_row)

            # Same-gen SessionStart writing new sid blocks stale retry and first rollback
            new_sid = str(uuid.uuid4())
            changed_row = dict(newer_row, generation=1, sessionId=new_sid)
            launcher.store.update_instance(inst.instance, changed_row)
            self._set_pending(inst, sleep_row=old_sleep, expected_sid=sid)
            self.assertFalse(launcher.ops.settle_pending_stop(inst))
            self.assertFalse(inst.paused)
            self.assertEqual(self._stored(inst)["sessionId"], new_sid)

            # First rollback in _wake and _resume_for_switch must not clobber changed sid
            inst.paused = True
            inst.sleep_row = dict(old_sleep, cwd="/w", herdrAddress="t1")
            self.saved.return_value = True
            def spawn_new_sid(args, cwd):
                inst.generation += 1
                inst.child = SimpleNamespace(pid=889, poll=lambda: 1, wait=lambda timeout=None: 1)
                launcher.store.update_instance(
                    inst.instance, dict(changed_row, generation=inst.generation, sessionId=new_sid),
                )
            with patch.object(inst, "spawn", side_effect=spawn_new_sid):
                self.assertEqual(inst._wake(inst.sleep_row, {"expectedSessionId": sid}), "resume_failed")
                self.assertEqual(self._stored(inst)["sessionId"], new_sid)
                self.assertFalse(inst.paused)
                inst.paused = True
                inst.child = SimpleNamespace(pid=889, poll=lambda: 1)
                paused_old = dict(newer_row, generation=inst.generation, state="paused", childPid=0, cwd="/w")
                self.assertEqual(inst._resume_for_switch(paused_old), "resume_exited")
                self.assertEqual(self._stored(inst)["sessionId"], new_sid)

            # Exit finally cleanup must not delete an entry owned by another launcherPid
            launcher.store.update_instance(inst.instance, foreign_row)
            with patch.object(inst, "spawn", side_effect=OSError("boom")):
                with self.assertRaises(OSError):
                    inst.run([])
            self.assertEqual(self._stored(inst), foreign_row)
            # Owned entry is deleted on exit
            launcher.store.update_instance(inst.instance, changed_row)
            self.assertTrue(launcher.ops.remove_owned_instance(inst.instance))
            self.assertIsNone(self._stored(inst))

    def test_codex_unknown_args_fail_closed_across_lifecycle(self):
        inst = self._codex_inst(pid=555, code=None)
        inst.args = ["--unknown", "val", "--sandbox", "read-only"]
        sid = str(uuid.uuid4())
        self.assertIsNone(inst._codex_resume_args("/w", sid))

        self.saved.return_value = True
        running = self._codex_row(inst, sid, cwd="/w")
        with patch.object(inst, "_stop_child") as stop_mock:
            self.assertEqual(
                inst._hibernate(running, dict(created=1, expectedChildPid=555, expectedSessionId=sid)),
                "expectation_mismatch",
            )
            self.assertEqual(
                inst._stop_for_switch(running, dict(expectedChildPid=555, expectedSessionId=sid)),
                "unsupported_args",
            )
            stop_mock.assert_not_called()

        inst.child = SimpleNamespace(pid=555, poll=lambda: 0)
        inst.paused = True
        sleep_row = self._sleep_row(running, herdrAddress="t1")
        inst.sleep_row = sleep_row
        self.assertEqual(inst._wake(sleep_row, {"expectedSessionId": sid}), "unsupported_args")
        self.assertEqual(inst._resume_for_switch(dict(running, state="paused", childPid=0)), "unsupported_args")

        # resume subcommand keeps safe flags and rejects unknown options fail-closed
        csa = launcher.history.codex_safe_args
        self.assertEqual(csa(["resume", "--sandbox", "read-only"], "/cwd"), ["--sandbox", "read-only"])
        self.assertEqual(csa(["resume", sid, "--sandbox", "read-only"], "/cwd"), ["--sandbox", "read-only"])
        self.assertEqual(csa(["resume", "--last", "--sandbox", "read-only"], "/cwd"), ["--sandbox", "read-only"])
        self.assertIsNone(csa(["resume", "--unknown", "x"], "/cwd"))
        self.assertIsNone(csa(["resume", sid, "--unknown", "x"], "/cwd"))
        self.assertIsNone(csa(["exec", "--sandbox", "read-only"], "/cwd"))
        self.assertIsNone(csa(["foo", "--unknown", "x"], "/cwd"))


if __name__ == "__main__":
    unittest.main()
