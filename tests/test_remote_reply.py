"""Exercise both remote routes using a local hc substitute and Ferret's stub."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path("mods/studio").resolve()))
from ferret_fixture import StubBridge
import mirror
import reply_files
import transfer


class RemoteReplyTests(unittest.TestCase):
    def setUp(self):
        Path(".cache").mkdir(exist_ok=True)
        box = tempfile.TemporaryDirectory(dir=Path(".cache").resolve())
        self.addCleanup(box.cleanup)
        self.base = base = Path(box.name)
        self.remote = base / "服务器"
        self.local = base / "local"
        self.folder = self.local / "cache/docs"
        self.folder.mkdir(parents=True)
        (self.remote / "docs").mkdir(parents=True)
        self.pdf = self.remote / "docs/图 (1).pdf"
        self.pdf.write_bytes(b"%PDF remote")
        self.note = self.remote / "note.md"
        self.note.write_text("remote")
        (self.folder / self.pdf.name).write_bytes(b"local")
        (self.remote / "docs/credentials.json").touch()
        self.bridge = StubBridge(base, "mirror-id", self.local, self.remote, sandbox="read-only")
        env = patch.dict(os.environ, self.bridge.env())
        env.start()
        self.addCleanup(env.stop)
        cache = patch.object(mirror, "CACHE", base / "snapshots")
        cache.start()
        self.addCleanup(cache.stop)
        self.channel = dict(id="mirror-id", binding=self.bridge.binding)

    def test_ferret(self):
        links = (f'[PDF]({self.pdf.name}) [缓存]({self.folder / self.pdf.name}) '
                 f'credentials.json {self.note} [外部]({self.base}/x.png) ../note.md')
        with patch.object(reply_files, "latest_reply", return_value=links), \
                patch.object(mirror.ferret_bridge, "call_fetch", side_effect=AssertionError):
            result = reply_files.lookup("t7", 9, str(self.folder), self.channel)
            self.assertEqual(result, [str(self.pdf), str(self.note)])
        result = reply_files.mirror_files(str(self.local), f"[图](cache/docs/{self.pdf.name})",
                                          "mirror-id", self.bridge.binding)
        self.assertEqual(result, [str(self.pdf)])
        snapshot = mirror.request("get", str(self.folder), result[0], "mirror-id", self.bridge.binding)
        self.assertEqual(Path(snapshot["file"]).read_bytes(), self.pdf.read_bytes())
        self.assertFalse((self.local / ".ferret/audit.log").exists())

    def test_changed_binding(self):
        self.bridge.state["probeHost"] = "another"
        self.bridge.save()
        with self.assertRaises(mirror.PreviewError):
            reply_files.mirror_files(str(self.local), "note.md", "mirror-id", self.channel["binding"])

    def test_remote_arguments(self):
        text = "参考 docs/ 这段是私有说明 资料见 docs/a.pdf。 [图](docs/图 (1).pdf)"
        with patch.object(mirror, "request", wraps=mirror.request) as request:
            self.assertEqual(reply_files.mirror_files(str(self.local), text, "mirror-id",
                                                      self.channel["binding"]), [str(self.pdf)])
            request.assert_called_once_with("list", str(self.local), str(self.remote / "docs"),
                                            "mirror-id", self.channel["binding"])
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"[]")) as run:
            reply_files.reply_files(self.remote, text, "lab")
            root, checks = json.loads(run.call_args.kwargs["input"])
            self.assertEqual(root, str(self.remote))
            self.assertEqual([p for p, _ in checks], [str(self.remote / "docs/a.pdf"), str(self.pdf)])
        with patch.object(mirror, "request", side_effect=mirror.ferret_bridge.BridgeError("离线")):
            with self.assertRaises(OSError):
                reply_files.mirror_files(str(self.local), text, "mirror-id", self.channel["binding"])

    def test_guarded_reads(self):
        run = subprocess.run

        def local_endpoint(argv, **kwargs):
            self.assertEqual(argv[1:4], ["exec", "--on", "lab"])
            self.assertEqual(json.loads(argv[-1])["previewRoot"], str(self.remote))
            return run(argv[argv.index("--") + 1:], **kwargs)

        doc = self.pdf.with_suffix(".md")
        doc.write_text("正常内容")
        for machine in ("", "lab"):
            with patch.object(subprocess, "run", local_endpoint):
                result = mirror.request("reply-file", machine, str(self.pdf), str(self.remote))
                self.assertEqual(Path(result["file"]).read_bytes(), b"%PDF remote")
                self.assertEqual(mirror.request("reply-text", machine, str(doc), str(self.remote)),
                                 {"text": "正常内容"})
        outside = self.base / "outside"
        outside.mkdir()
        for file in (self.pdf, doc):
            (outside / file.name).write_text("越界内容")
        self.assertEqual(reply_files.reply_files(self.remote, f"[图]({self.pdf})"), [str(self.pdf)])
        self.pdf.parent.rename(self.remote / "old")
        self.pdf.parent.symlink_to(outside, target_is_directory=True)
        with patch.object(subprocess, "run", local_endpoint):
            for machine in ("", "lab"):
                for op, file in (("reply-file", self.pdf), ("reply-text", doc)):
                    with self.assertRaises(mirror.PreviewError):
                        mirror.request(op, machine, str(file), str(self.remote))
                with self.note.open("wb") as stream:
                    stream.truncate(1024 * 1024 + 1)
                with self.assertRaises(mirror.PreviewError):
                    mirror.request("reply-text", machine, str(self.note), str(self.remote))
        with patch.object(subprocess, "run", side_effect=lambda argv, **kw: run(
                argv[argv.index("--") + 1:], **kw)):
            with self.assertRaises(mirror.PreviewError):
                mirror.request("native", "lab", str(self.pdf))

    def test_native(self):
        run = subprocess.run
        term = dict(address="lab/t7", state="live", created_ms=9, cwd=str(self.remote),
                    status=dict(app="antigravity", state="idle"))
        (self.remote / "alias.pdf").symlink_to(self.pdf)
        big = self.remote / "large.png"
        with big.open("wb") as f:
            f.truncate(transfer.HC_LIMIT + 1)
        screen = dict(how="screen", complete=True, text=(
            f'正文不应发给远端 [图]({self.pdf}) note.md docs/credentials.json alias.pdf '
            f'large.png [本机]({self.folder / self.pdf.name})\n─────\n>\n─────'))
        calls = []

        def fake(argv, **kw):
            calls.append(argv[1])
            if argv[1] in ("get", "read"):
                self.assertEqual(argv[2], "lab/t7")
                if argv[1] == "read":
                    self.assertEqual(argv[-2:], ["--lines", "0"])
                return subprocess.CompletedProcess(argv, 0, json.dumps(
                    term if argv[1] == "get" else screen).encode())
            self.assertEqual(argv[1:4], ["exec", "--on", "lab"])
            if kw["input"]:
                checks = str(json.loads(kw["input"]))
                for s in ("正文不应", "credentials", str(self.local)):
                    self.assertNotIn(s, checks)
            return run(argv[argv.index("--") + 1:], **kw)

        with patch.object(subprocess, "run", fake), \
                patch.object(reply_files, "latest_reply", side_effect=AssertionError):
            def scan(address="lab/t7", created=9):
                return reply_files.lookup(address, created, str(self.remote), {"on": "lab"})
            self.assertEqual(scan("other/t7"), [])
            self.assertEqual(scan("t7"), [])
            self.assertFalse(calls)
            self.assertEqual(scan(), [str(self.pdf), str(self.note)])
            self.assertEqual(calls, ["get", "read", "exec"])
            screen["complete"] = False
            self.assertEqual(scan(), [])
            self.assertEqual(calls[-1], "read")
            self.assertEqual(scan(created=10), [])
            self.assertEqual(calls[-1], "get")
            file = Path(mirror.request("native", "lab", str(self.pdf))["file"])
            self.assertEqual(file.suffix, ".pdf")
            self.assertEqual(file.read_bytes(), b"%PDF remote")
            self.pdf.write_bytes(b"new pdf")
            new = Path(mirror.request("native", "lab", str(self.pdf))["file"])
            self.assertNotEqual(file, new)
            self.assertEqual(new.read_bytes(), b"new pdf")
            with self.assertRaises(mirror.PreviewError):
                mirror.request("native", "lab", str(self.remote / "docs/credentials.json"))


if __name__ == "__main__":
    unittest.main()
