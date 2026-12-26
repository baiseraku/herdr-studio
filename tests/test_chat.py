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
        data = dict(msg_content="answer", thinking_content="hidden",
                    tool_calls=[dict(tool_name='read', tool_call_args="hidden")])
        db.execute("INSERT INTO local_runtime_message_rows VALUES (1,'assistant',?,?)", (sid, json.dumps(data)))
        db.commit()
        db.close()
        row = dict(sessionId=sid, runtime=str(self.root), cwd="/example")
        result = chat.mcode(row)
        self.assertEqual(result["rows"][1]["items"][0]["text"], "read")
        self.assertNotIn("hidden", str(result))
        self.assertEqual(chat.mcode(dict(row, cwd="/different"))["rows"], [])

    def test_identity(self):
        term = dict(address="t1", created_ms=10, state="live", reported=True, turn=1, cwd="/example",
                    status=dict(app="mcode", state="idle"), foreground=dict(pid=200))
        row = dict(instanceId="id", agent="mcode", state="running", generation=1, childPid=200,
                   cwd="/example", herdrAddress="t1", sessionId=None)
        with patch.object(chat.store, 'hc_get', return_value=term), patch.object(chat.dormancy, 'records', return_value=[row]), patch.object(chat.dormancy, 'empty_prompt') as prompt:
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
                with self.assertRaises(ValueError):
                    chat.binding("t1", 10, "antigravity")
            term["status"]["app"] = "mcode"
            row["agent"] = "mcode"
            term["foreground"]["pid"] = 201
            with self.assertRaises(ValueError):
                chat.snapshot("t1", 10, "mcode")

    def test_limits(self):
        data = chat.pack(chat.message("assistant","a"*100000) for _ in range(60))
        self.assertTrue(data["older"])
        self.assertLess(len(str(data)), 57000)


if __name__ == "__main__":
    unittest.main()
