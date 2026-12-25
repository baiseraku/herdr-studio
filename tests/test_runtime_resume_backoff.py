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
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.start_patch(patch.dict(os.environ, {"STUDIO_LAUNCHERS_DIR": temp.name}))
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


if __name__ == "__main__":
    unittest.main()
