"""Read-only GUI projection and identity checks, without contacting a live CLI."""
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mods/studio'))
from runtime import chat


class Chat(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=".cache")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.sid = "ae23b353-ca17-4753-b132-97a74f2c7773"

    def test_codex(self):
        row = dict(sessionId=self.sid, codexHome=str(self.root))
        db = sqlite3.connect(self.root / 'thread_history_1.sqlite')
        db.execute("CREATE TABLE thread_items(thread_id,item_type,item_json,rollout_ordinal)")
        for i, obj in enumerate([
            dict(type="userMessage", content=[dict(type="text", text="question")]),
            dict(type="commandExecution", command="hidden", aggregatedOutput="hidden", exitCode=0),
            dict(type="reasoning", text="hidden"),
            dict(type="fileChange", changes=[dict(path="/hidden/foo", diff="hidden")]),
            dict(type="agentMessage", text="reply")]):
            db.execute("INSERT INTO thread_items VALUES (?,?,?,?)", (self.sid, obj['type'], json.dumps(obj), i))
        db.execute("INSERT INTO thread_items VALUES ('other','agentMessage',?,9)",
                   (json.dumps(dict(type='agentMessage', text='hidden')),))
        db.commit()
        db.close()
        data = chat.codex(row)
        self.assertEqual([r["role"] for r in data["rows"]], ["user", "tools", "assistant"])
        self.assertNotIn('hidden', str(data))
        self.assertEqual(data["rows"][1]["count"], 2)

    def test_fallback(self):
        path = self.root / "rollout.jsonl"
        records = [
            dict(type="event_msg", payload=dict(type="user_message", message="hello")),
            dict(type="response_item", payload=dict(type="message", role="user", text="hidden")),
            dict(type="event_msg", payload=dict(type="item_completed", item=dict(
                type="AgentMessage", content=[dict(type="text", text="reply")])))]
        path.write_text("\n".join(map(json.dumps, records)) + '\n{"partial":')
        with patch.object(chat.history, 'codex_rollout_path', return_value=path):
            data = chat.codex(dict(sessionId=self.sid, codexHome=str(self.root)))
        self.assertEqual(data['rows'], [dict(role="user", text="hello"), dict(role="assistant", text="reply")])

    def test_fallback_compaction(self):
        path = self.root / "rollout.jsonl"
        path.write_text(json.dumps(dict(type="event_msg", payload=dict(type="context_compacted"))))
        with patch.object(chat.history, "codex_rollout_path", return_value=path):
            data = chat.codex(dict(sessionId=self.sid, codexHome=str(self.root)))
        self.assertEqual(data["rows"][0]["role"], "compact")

    def test_agy(self):
        path = self.root / ".gemini/antigravity-cli/brain" / self.sid / ".system_generated/logs/transcript.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text("\n".join(map(json.dumps, [
            dict(type="USER_INPUT", content="<USER_REQUEST>hello</USER_REQUEST><ADDITIONAL_METADATA>hidden"),
            dict(type="GENERIC", exit_code=0, content="hidden"),
            dict(type="PLANNER_RESPONSE", content="**reply**")])))
        with patch.object(Path, "home", return_value=self.root):
            data = chat.agy(dict(sessionId=self.sid))
        self.assertEqual(data["rows"][0]["text"], "hello")
        self.assertEqual(data["rows"][-1]["text"], "**reply**")
        self.assertNotIn("hidden", str(data))

    def test_mcode(self):
        sid = "mvs_" + "a"*32
        path = self.root / "v2/sqlite/runtime-state.sqlite"
        path.parent.mkdir(parents=True)
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE local_runtime_sessions(session_id,workspace_dir)")
        db.execute("CREATE TABLE local_runtime_message_rows(id,role,session_id,data_json)")
        db.execute("INSERT INTO local_runtime_sessions VALUES (?,?)", (sid, '/example'))
        data = dict(msg_content="answer", thinking_content="hidden", turn_id="one",
                    tool_calls=[dict(tool_name='read', tool_call_args="hidden")])
        db.execute("INSERT INTO local_runtime_message_rows VALUES (1,'assistant',?,?)", (sid, json.dumps(data)))
        db.commit()
        db.close()
        row = dict(sessionId=sid, runtime=str(self.root), cwd="/example")
        result = chat.mcode(row)
        self.assertEqual(result["rows"][1]["items"][0]["text"], "read")
        self.assertEqual([r["turn"] for r in result["rows"]], ["one", "one"])
        self.assertNotIn("hidden", str(result))
        self.assertEqual(chat.mcode(dict(row, cwd="/different"))["rows"], [])

    def test_identity(self):
        term = dict(address="t1", created_ms=10, state="live", reported=True, turn=1, cwd="/example",
                    status=dict(app="mcode", state="idle"), foreground=dict(pid=200))
        row = dict(instanceId="id", agent="mcode", state="running", generation=1, childPid=200,
                   cwd="/example", herdrAddress="t1", sessionId=None)
        with patch.object(chat, 'check_input', return_value=None), \
                patch.object(chat.store, 'hc_get', return_value=term), \
                patch.object(chat.dormancy, 'records', return_value=[row]), \
                patch.object(chat.dormancy, 'empty_prompt') as prompt:
            token = chat.snapshot("t1", 10, "mcode")["token"]
            self.assertTrue(chat.snapshot("t1", 10, "mcode", token)["ready"])
            self.assertTrue(prompt.called)
            prompt.side_effect = chat.dormancy.Refused()
            with self.assertRaises(chat.dormancy.Refused):
                chat.snapshot("t1", 10, "mcode", token)
            prompt.side_effect = None
            term["turn"] = 2
            with self.assertRaises(ValueError):
                chat.snapshot("t1", 10, "mcode")
            row["sessionId"] = "mvs_" + "1"*32
            self.assertFalse(chat.snapshot("t1", 10, "mcode", token)["ready"])
            for bad in [("t1", 11, "mcode"), ("t1", 10, "agy"), ("host/t1", 10, "mcode")]:
                with self.assertRaises(ValueError):
                    chat.snapshot(*bad)
            row.update(agent="agy", sessionId=None)
            term["status"]["app"] = "antigravity"
            with patch.object(chat.history, "agy_id", return_value=self.sid) as resolve:
                first, live_token, _ = chat.binding("t1", 10, "antigravity")
                self.assertEqual(first["sessionId"], self.sid)
                row["generation"] += 1
                second, new_token, _ = chat.binding("t1", 10, "antigravity")
                self.assertEqual(first["draft"], second["draft"])
                self.assertNotEqual(live_token, new_token)
                resolve.return_value = None
                with patch.object(chat.store, "rpc", return_value={
                    "how": "screen", "complete": True,
                    "text": "───\n>\n───\n? for shortcuts",
                }):
                    blank, blank_token, _ = chat.binding("t1", 10, "antigravity")
                self.assertIsNone(blank["sessionId"])
                self.assertNotEqual(blank_token, new_token)
            term["status"]["app"] = "mcode"
            row["agent"] = "mcode"
            term["foreground"]["pid"] = 201
            with self.assertRaises(ValueError):
                chat.snapshot("t1", 10, "mcode")

    def test_chat_prompt(self):
        screen = dict(how="screen", complete=True)
        with patch.object(chat.store, "rpc", return_value=screen):
            row = {"agent": "codex"}
            for prompt in ("› draft", "› /resume", "[Image #1]\n› Ask Codex to do anything"):
                screen["text"] = prompt + "\ngpt-6.3-astra low"
                self.assertTrue(chat.check_input("t1", row))
            screen["text"] = "background terminal\n› Ask Codex to do anything\ngpt-6.3-astra low\ncontext"
            self.assertIsNone(chat.check_input("t1", row))
            screen["text"] = "───\n>\n───\n? for shortcuts"
            self.assertIsNone(chat.check_input("t1", {"agent": "agy"}))
            screen["text"] = "───\n> Auto mode: edits & safe commands auto-approved\n───\n? for shortcuts"
            self.assertIsNone(chat.check_input("t1", {"agent": "agy"}))
            screen["complete"] = False
            self.assertTrue(chat.check_input("t1", {"agent": "agy"}))

    def test_status_guard(self):
        row = {"agent": "codex"}
        with patch.object(chat, "binding") as bind, patch.object(chat, "check_input", return_value=None) as check:
            def ready():
                return chat.snapshot("t1", 123, "codex", "same")
            for state in ("working", "idle", "done"):
                bind.return_value = (row, "same", state)
                self.assertEqual(ready(), {"ready": True, "state": state})
            check.reset_mock()
            bind.return_value = (row, "same", "blocked")
            self.assertFalse(ready()["ready"])
            check.assert_not_called()
            for after in [("same", "idle"), ("another", "working")]:
                bind.side_effect = [(row, "same", "working"), (row, *after)]
                self.assertFalse(ready()["ready"])

    def test_operations(self):
        row = chat.codex_item(dict(type="commandExecution", command='/bin/zsh -lc "git status -sb; node tests/chat.cjs"',
                                   exitCode=1, durationMs=231, aggregatedOutput="hidden"))
        self.assertEqual(row["state"], "failed")
        self.assertIn("git status", row["detail"])
        self.assertIn("chat.cjs", row["detail"])
        self.assertNotIn("hidden", str(row))
        self.assertNotIn("private", chat.events.command_label('curl -H "Authorization: private" https://example.com'))
        op = chat.events.mcode_tool(dict(tool_name="read", tool_call_status=2,
                                          tool_call_args='{"path":"/tmp/report.md"}'))
        self.assertEqual((op["state"], op["detail"]), ("ok", "report.md"))
        queued = chat.events.mcode_tool(dict(tool_name="bash", tool_call_status="queued"))
        meta = {}
        chat.events.pending(meta, chat.pack([queued])["rows"])
        self.assertIn("排队", meta["activity"])
        self.assertEqual(chat.events.activity("◊ Waiting for tool call"), "等待工具返回")
        self.assertEqual(chat.events.activity("Compacting context…"), "正在压缩上下文")
        self.assertFalse(chat.events.activity("› waiting for tool"))

    def test_pending_tool_from_rollout(self):
        call = b'{"type":"response_item","payload":{"type":"custom_tool_call","name":"exec","input":"private"}}'
        result = b'{"type":"response_item","payload":{"type":"custom_tool_call_output","output":"private"}}'
        self.assertEqual(chat.events.waiting_tool([call]), "exec")
        self.assertIsNone(chat.events.waiting_tool([call, result]))
        self.assertIsNone(chat.events.waiting_tool([call, b'{"type":"event_msg","payload":{"type":"task_complete"}}']))

    def test_fold(self):
        progress = dict(role="assistant", text="progress", progress=True, turn="1")
        op = dict(role="tool", text="read", eid="call1", turn="1")
        more = dict(role="tool", text="search", eid="call2", turn="1")
        answer = dict(role="assistant", text="final", final=True, turn="1")
        before = chat.pack([progress, op])["rows"]
        after = chat.pack([progress, op, more])["rows"]
        self.assertEqual(before[1]["eid"], after[1]["eid"])
        self.assertEqual(chat.events.fold_history(before, False), before)
        compressed = chat.codex_item(dict(type="contextCompaction"))
        after.extend([compressed, dict(role="user", text="steer"), *chat.pack([op])["rows"], answer])
        result = chat.events.fold_history(after, False)
        self.assertEqual([r["role"] for r in result], ["process","compact","user","process","assistant"])
        self.assertEqual(result[0]["count"], 2)
        self.assertNotIn("progress", result[-1])

    def test_boundaries(self):
        rows = [dict(role="assistant",text="last answer"),dict(role="helper",text="question"),
                dict(role="assistant",text="progress"),dict(role="assistant",text="reply")]
        self.assertEqual([r["role"] for r in chat.events.fold_history(rows, True)],
                         ["assistant","helper","process","assistant"])
        rows = [dict(role="assistant",text="progress", turn="1"), dict(role="tools",turn="1"),
                dict(role="helper",text="steer",turn="1"),dict(role="assistant",text="reply",turn="1",final=True)]
        self.assertEqual([r["role"] for r in chat.events.fold_history(rows, True)],
                         ["process","helper","assistant"])

    def test_cli_menus(self):
        screen = chat.chat_menu.projection
        model = "message\nSelect Model and Effort\n› 1. GPT-x (current)  Test\n2. GPT-y  Test\n↓\nenter select · esc back"
        self.assertEqual(screen("codex",model)["picker"]["labels"],["GPT-x","GPT-y"])
        self.assertFalse(screen("codex",model+"\nApprove?"))
        self.assertEqual(screen("codex","› Ask Codex to do anything\nGPT-6.3-Astra low · title")["effort"], "low")
        effort = "Select Reasoning Level for GPT-x\n1. Low (default)  A\n› 2. High (current)  B\nenter session · esc back"
        self.assertEqual(screen("codex",effort)["picker"]["selected"],1)
        mcode = ("╭─ Models ──\n│   A  minimax/A · 400K ctx │\n│ › ● B   minimax/B · 2 efforts · 400K ctx │\n"
                 "│ Think effort (←/→ to switch) │\n│ low [ default ] │\n│ enter apply · esc cancel │\n"
                 "╰──\n✦ DeepSeek-Flash-1214 · Effort default")
        info = screen("mcode",mcode)
        self.assertEqual(info["picker"],dict(kind="both",selected=1,labels=["A","B"],current=1,levels=["low","default"]))
        self.assertEqual(info["effort"],"default")
        self.assertNotIn("picker", screen("mcode",mcode.replace("enter apply","other")))

    def test_mcode_prefixed_status(self):
        screen={"how":"screen","complete":True,
                "text":"───\n›  Ask Mcode to do anything\n───\nherdr-studio │ ◇ 测试 │ Auto │ ✦ M4"}
        row={"agent":"mcode","cwd":"/work/herdr-studio","sessionId":"mvs_"+"a"*32,"runtime":str(self.root)}
        path=self.root/"v2/sqlite/runtime-state.sqlite"
        path.parent.mkdir(parents=True)
        with sqlite3.connect(path) as db:
            db.execute("CREATE TABLE local_runtime_sessions(session_id,title,workspace_dir,archived)")
            db.execute("INSERT INTO local_runtime_sessions VALUES (?, '测试', ?, 0)",(row["sessionId"], row["cwd"]))
        with patch.object(chat.store,"rpc",return_value=screen):
            self.assertIsNone(chat.check_input("t1",row))
            screen["text"]=screen["text"].replace("›  Ask Mcode to do anything","›  draft")
            self.assertTrue(chat.check_input("t1",row))
            screen["text"]="Suggested next message · Tab accept\n"+screen["text"]
            self.assertIsNone(chat.check_input("t1",row))
            screen["text"]=screen["text"].replace("›  draft","›  draft\nsecond")
            self.assertTrue(chat.check_input("t1",row))

    def test_limits(self):
        data = chat.pack(chat.message("assistant","a"*100000) for _ in range(60))
        self.assertTrue(data["older"])
        self.assertLess(len(str(data)), 57000)
        rows = [chat.message("user", str(i)) for i in range(100)]
        self.assertEqual(chat.pack(rows)["rows"], rows[-48:])
        self.assertEqual(chat.pack(rows, limit=96)["rows"], rows[-96:])


if __name__ == "__main__":
    unittest.main()
