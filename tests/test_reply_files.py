"""Use real files and synthetic CLI transcripts. Do not inspect user sessions."""
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path("mods/studio").resolve()))
from reply_files import reply_files
from runtime import reply


class ReplyFiles(unittest.TestCase):
    def setUp(self):
        Path(".cache").mkdir(exist_ok=True)
        box = tempfile.TemporaryDirectory(dir=Path(".cache").resolve())
        self.addCleanup(box.cleanup)
        self.root = Path(box.name) / "项目 目录"
        self.root.mkdir()
        self.a = self.root / "报告 (1).pdf"
        self.b = self.root / "figure.png"
        self.c = self.root / "main.js"
        for file in (self.a, self.b, self.c):
            file.touch()
        self.term = dict(address="t7", state="live", created_ms=123, cwd=str(self.root),
                         foreground={"pid": 87}, status=dict(app="codex", state="idle"))
        self.row = dict(agent="codex", state="running", childPid=87, herdrAddress="t7",
                        cwd=str(self.root), sessionId=str(uuid.uuid4()),
                        codexHome=str(reply.store.codex_home_path().resolve()))

    def scan(self, text):
        return reply_files(self.root, text)

    def read(self, screen="", complete=True):
        with patch.object(reply.store, "hc_get", return_value=self.term), \
                patch.object(reply.dormancy, "records", return_value=[self.row]), \
                patch.object(reply.store, "rpc", return_value=dict(
                    text=screen, how="screen", complete=complete)) as rpc:
            text = reply.latest_reply("t7", 123, str(self.root))
            if rpc.called:
                self.assertEqual(rpc.call_args.args[1]["lines"], 0)
            return self.scan(text)

    def test_formats(self):
        text = f"已生成[查看]({self.a})、![图](./figure.png)，位置为 `main.js:12:4`。"
        self.assertEqual(self.scan(text), list(map(str, [self.a, self.b, self.c])))
        self.assertEqual(self.scan(f'见 [结果](<{self.a.as_uri()}>) 与 {self.a.as_uri()}。'),
                         [str(self.a)])
        self.assertEqual(self.scan(f'图：{self.b}，源码：“{self.c}#L2-L5”。'),
                         [str(self.b), str(self.c)])
        self.assertEqual(self.scan(f'[输出](sandbox:{self.b}) ./main.js:5-9'),
                         [str(self.b), str(self.c)])
        self.assertEqual(self.scan(f'[main.js](https://test.com/figure.png) file://host{self.b}'), [])
        self.assertEqual(self.scan('见 [代码](main.js#L10) 或 main.js:10。'), [str(self.c)])
        sub = self.root / "docs/实验 结果.csv"
        sub.parent.mkdir()
        sub.touch()
        self.assertEqual(self.scan("表格：docs/实验 结果.csv。"), [str(sub)])
        self.assertEqual(self.scan(f"请查看{self.b}！"), [str(self.b)])
        self.assertEqual(self.scan("https://example.org/a,main.js？figure.png！"), [str(self.b)])
        self.assertEqual(self.scan(f"见 {self.a.as_uri()}"), [str(self.a)])

    def test_private_or_outside_files(self):
        for name in ("secret.json", ".config/notes.md", ".env.txt", "env.json", "key.pem", "id_rsa.txt"):
            p = self.root / name
            p.parent.mkdir(exist_ok=True)
            p.touch()
            self.assertEqual(self.scan(f"[link]({p})"), [])
        outside = self.root.parent / "outside.md"
        outside.touch()
        (self.root / "jump").symlink_to(self.root.parent)
        (self.root / "alias.md").symlink_to(outside)
        os.mkfifo(self.root / "pipe.csv")
        (self.root / "dir.pdf").mkdir()
        self.assertEqual(self.scan(f"[x]({outside}) ../outside.md %2E%2E/outside.md "
                                   "alias.md jump/outside.md pipe.csv dir.pdf missing.txt"), [])
        self.assertEqual(self.scan("```sh\ncat main.js\n```"), [])
        self.c.write_bytes(b"a" * (1024 * 1024 + 1))
        self.assertEqual(self.scan("main.js"), [])

    def test_codex(self):
        path = self.root / "log.jsonl"

        def message(phase, text):
            return json.dumps(dict(type="response_item", payload=dict(
                type="message", role="assistant", phase=phase,
                content=[dict(type="output_text", text=text)])))

        path.write_text(message("commentary", "main.js") + "\n" +
                        message("final_answer", f"[查看报告]({self.a})") + "\n")
        with patch.object(reply.history, "codex_rollout_path", return_value=path):
            self.assertEqual(self.read("只显示链接文字"), [str(self.a)])
            self.term["parent"] = "t5"
            self.assertIsNone(reply.dormancy.match(self.term, [self.row]))
            self.assertEqual(self.read("只显示链接文字"), [str(self.a)])
            with path.open("a") as f:
                print(json.dumps(dict(type="event_msg", payload=dict(type="task_started"))), file=f)
            self.assertEqual(self.read("• main.js\n› Ask Codex to do anything\nGPT-6 high"), [])
            with path.open("a") as f:
                print(json.dumps(dict(type="event_msg", payload=dict(
                    type="task_complete", last_agent_message="figure.png"))), file=f)
            self.assertEqual(self.read(), [str(self.b)])
            self.row["childPid"] = 55
            fallback = "› 问题\n• main.js\n› Ask Codex to do anything\nGPT-6 high"
            self.assertEqual(self.read(fallback), [str(self.c)])
            self.term["created_ms"] = 124
            self.assertEqual(self.read(fallback), [])

    def test_mcode(self):
        self.term["status"]["app"] = "mcode"
        sid = "mvs_" + uuid.uuid4().hex
        self.row.update(agent="mcode", sessionId=sid, runtime=str(self.root))
        base = self.root / "v2/sqlite"
        base.mkdir(parents=True)
        db = sqlite3.connect(base / "runtime-state.sqlite")
        self.addCleanup(db.close)
        db.executescript("""
          CREATE TABLE local_runtime_sessions(session_id,workspace_dir);
          CREATE TABLE local_runtime_message_rows(id INTEGER PRIMARY KEY,session_id,role,data_json);
        """)
        db.execute("INSERT INTO local_runtime_sessions VALUES (?,?)", (sid, str(self.root)))
        db.execute("INSERT INTO local_runtime_message_rows VALUES (1,?,'assistant',?)",
                   (sid, json.dumps(dict(msg_content="[预览](figure.png)", thinking_content="main.js"))))
        db.execute("INSERT INTO local_runtime_message_rows VALUES (2,'other','assistant',?)",
                   (json.dumps(dict(msg_content="main.js")),))
        db.commit()
        self.assertEqual(self.read("预览"), [str(self.b)])
        self.term["parent"] = "t6"
        self.assertEqual(self.read("预览"), [str(self.b)])
        db.execute("INSERT INTO local_runtime_message_rows VALUES (3,?,'user',?)",
                   (sid, json.dumps(dict(msg_content="main.js"))))
        db.commit()
        self.assertEqual(self.read("main.js\n─────\n› Ask Mcode to do anything\n─────"), [])

    def test_agy(self):
        self.term["status"] = dict(app="antigravity", state="done")
        text = f'old main.js\n> 画图\n已完成：{self.b}\n─────\n> 草稿 main.js\n─────\n? for shortcuts'
        self.assertEqual(self.read(text), [str(self.b)])
        self.assertEqual(self.read(text, complete=False), [])
        self.assertEqual(self.read("main.js\n>\n没有新文件\n>"), [])
        self.assertEqual(self.read("main.js\n>\n没有新文件\n─────\n> 草稿\nfigure.png\n> 下一行\n─────"), [])
        self.assertEqual(self.read("main.js\n> 草稿\nfigure.png\n─────"), [])
        self.assertEqual(self.read("▸ Ran main.js\n✦ figure.png\n─────\n>\n─────"), [str(self.b)])
        self.assertEqual(reply.screen_reply("main.js\n› 草稿\nfigure.png\nGPT-6 high","codex"), "")
        self.assertEqual(reply.screen_reply("输出：/path/re\n  port.pdf\n────\n>\n────", "agy"),
                         "输出：/path/report.pdf")
        self.term["status"]["state"] = "working"
        self.assertEqual(self.read(text), [])


if __name__ == "__main__":
    unittest.main()
