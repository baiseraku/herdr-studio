"""Exercise exact-session title requests using only synthetic histories and a loopback API."""
from contextlib import redirect_stdout
from http.server import BaseHTTPRequestHandler, HTTPServer
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mods/studio'))
from runtime import titles, title_history, store


def event(kind, **kwargs):
    return dict(type='event_msg', payload=dict(type=kind, **kwargs))


def encoded(records):
    return ''.join(json.dumps(r) + '\n' for r in records)


class TitleTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir='/private/tmp' if sys.platform == 'darwin' else None)
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name).resolve()
        env = patch.dict(os.environ, dict(HOME=str(self.home), CODEX_HOME=str(self.home),
                                         STUDIO_RUNTIME_DIR=str(self.home / 'data')))
        env.start()
        self.addCleanup(env.stop)
        self.sid = str(uuid.uuid4())
        self.row = dict(state='running', instanceId='s', agent='codex', sessionId=self.sid,
                        herdrAddress='t1', codexHome=str(self.home), childPid=25, generation=2)
        self.session = titles.dormancy.session_tag(self.row)
        self.term = dict(address='t1', created_ms=123, state='live', foreground=dict(pid=25),
                         reported=True, status=dict(app='codex', state='idle'), turn=4)
        self.path = self.home / 'sessions/2026/01/01' / ('rollout-' + self.sid + '.jsonl')
        self.path.parent.mkdir(parents=True)
        self.settings = dict(endpoint='https://api.example.invalid/chat/completions',
                             apiKey='secret-fixture', model='titles')

    def test_config_is_private_and_diagnostics_omit_secrets(self):
        output = io.StringIO()
        with redirect_stdout(output):
            titles.main(['check'])
        self.assertEqual(json.loads(output.getvalue()), {'state': 'config'})
        with patch('builtins.input', side_effect=[self.settings['endpoint'], 'titles', '', '']), \
                patch.object(titles, 'getpass', return_value='secret-fixture'), redirect_stdout(io.StringIO()):
            titles.configure()
        path = titles.config_path()
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertEqual(titles.load_config(), dict(self.settings, rounds=3, maxChars=16, protocol='auto'))
        with redirect_stdout(output := io.StringIO()):
            titles.main(['check'])
        self.assertEqual(json.loads(output.getvalue()),
                         dict(state='ready', version=titles.version(path), rounds=3, maxChars=16))
        path.chmod(0o644)
        with self.assertRaises(store.StoreError):
            titles.load_config()
        for extra in (dict(protocol='bad'), dict(rounds=0), dict(rounds=True), dict(maxChars=49), dict(maxChars=0),
                      dict(endpoint='http://example.org/api'), dict(endpoint='https://a:b@host/x'),
                      dict(apiKey='a\nb')):
            with self.assertRaises(ValueError):
                titles.validated(dict(self.settings, **extra))

    def test_form_private_roundtrip_stale_update_and_secret_retention(self):
        def submit(form, **edits):
            data = dict(form, **edits)
            Path(form["path"]).write_text(json.dumps(data))
            with redirect_stdout(out := io.StringIO()):
                titles.main(["save", form["token"]])
            self.assertNotIn("secret-fixture", out.getvalue())
            self.assertFalse(Path(form["path"]).exists())
            return json.loads(out.getvalue())["state"]

        form = titles.form_settings()
        self.assertFalse(form["hasKey"])
        self.assertEqual(Path(form["path"]).parent.stat().st_mode & 0o777, 0o700)
        self.assertEqual(submit(form, **self.settings), "saved")
        self.assertEqual(titles.config_path().stat().st_mode & 0o777, 0o600)
        with redirect_stdout(out := io.StringIO()):
            titles.main(["form"])
        self.assertNotIn("secret-fixture", out.getvalue())
        current = json.loads(out.getvalue())
        self.assertTrue(current["hasKey"])
        self.assertEqual(submit(current, rounds=0), "invalid")
        self.assertEqual(submit(current, endpoint="https://other.invalid/v1"), "key")
        self.assertEqual(submit(current, rounds=4, maxChars=12), "saved")
        self.assertEqual(titles.load_config(), dict(self.settings, rounds=4, maxChars=12, protocol='auto'))
        self.assertEqual(submit(form, **self.settings), "conflict")
        self.assertEqual(submit(titles.form_settings(), clearKey=True), "saved")
        self.assertFalse(titles.load_config()["apiKey"])
        self.assertEqual(titles.save_form("../titles")["state"], "invalid")

    def test_codex_formats_boundaries_and_exclusions(self):
        def item(kind, text, **kwargs):
            data = dict(type=kind, content=[dict(type='text', text=text), dict(type='image', url='private')])
            return event('item_completed', thread_id=self.sid, turn_id='T', item=dict(data, **kwargs))
        sample = [
            event('user_message', message='太旧'), event('task_complete', last_agent_message='旧'),
            event('user_message', message='讨论主题'), event('task_complete', last_agent_message='答复'),
            event('task_started', turn_id='T'),
            dict(type='response_item', payload=dict(role='user', content='private')),
            item('UserMessage', '调整侧栏 token=private ```private```'),
            item('CommandExecution', 'private'), item('Reasoning', 'private'),
            item('AgentMessage', 'private', phase='commentary'),
            item('AgentMessage', '完成', phase='final_answer'),
            event('task_complete', turn_id='T'),
            event('user_message', message='没有完成'), event('turn_aborted'),
            event('user_message', message='未刷新到磁盘'),
        ]
        self.path.write_text('bad\n' + encoded(sample) + '{"incomplete":')
        self.assertIsNone(title_history.recent(self.row, 2))
        self.path.write_text('bad\n' + encoded(sample[:-1]))
        pairs = title_history.recent(self.row, 2)
        self.assertEqual(pairs, [dict(user='讨论主题', assistant='答复'),
                                 dict(user='调整侧栏 [已隐藏]', assistant='完成')])
        self.assertEqual(len(title_history.excerpt('字' * 1000)), 480)
        self.assertEqual(titles.clean_title('标题： “🧭测试很长”\n解释', 3), '🧭测试')
        self.assertEqual(titles.clean_title('**图\u202e表**', 8), '图表')
        self.assertEqual(titles.clean_title('  ', 8), '')
        original = self.path.read_bytes()
        self.path.unlink()
        target = self.home / 'other'
        target.write_bytes(original)
        self.path.symlink_to(target)
        self.assertEqual(title_history.recent(self.row, 2), [])

    def test_mcode_uses_exact_manifest_and_user_range(self):
        sid = 'mvs_' + uuid.uuid4().hex
        row = dict(agent='mcode', runtime=str(self.home), sessionId=sid, cwd='/work')
        root = self.home / 'v2'
        folder = root / 'sessions/one'
        folder.mkdir(parents=True)
        (root / 'sqlite').mkdir()
        conn = sqlite3.connect(root / 'sqlite/runtime-state.sqlite')
        conn.execute('CREATE TABLE local_runtime_sessions(session_id,workspace_dir,archived,status,history_relative_dir)')
        conn.execute("INSERT INTO local_runtime_sessions VALUES(?, '/work', 0, 'idle', 'one')", (sid,))
        conn.commit()
        conn.close()
        manifest = folder / 'manifest.json'
        manifest.write_text(json.dumps(dict(sessionId=sid)))
        records = [
            dict(role='user', content=[dict(type='text', text='private🧭主题')],
                 canonicalTextRange=dict(startOffset=7, endOffset=11)),
            dict(role='assistant', content=[dict(type='text', text='private')], stopReason='toolUse'),
            dict(role='toolResult', content='private'),
            dict(role='assistant', stopReason='stop', content=[
                dict(type='thinking', thinking='private'), dict(type='text', text='已完成')]),
        ]
        (folder / 'messages.jsonl').write_text(encoded(dict(turn_id='turn', message=m) for m in records))
        self.assertEqual(title_history.recent(row, 3), [dict(user='🧭主题', assistant='已完成')])
        with (folder / 'messages.jsonl').open('a') as log:
            log.write(encoded([dict(turn_id='next', message=records[0])]))
        self.assertIsNone(title_history.recent(row, 3))
        manifest.write_text('{"sessionId":"different"}')
        self.assertEqual(title_history.recent(row, 3), [])

    def test_stop_before_or_during_request(self):
        self.path.write_text(encoded([event('user_message', message='问题'), event('task_complete')]))
        cfg = titles.validated(self.settings)
        with patch.object(titles.dormancy, 'records', return_value=[self.row]), \
                patch.object(titles.dormancy, 'listing', return_value=[self.term]), \
                patch.object(titles, 'request_title') as call:
            for created, turn in [(124, 4), (123, 5)]:
                self.assertEqual(titles.generate(cfg, 't1', created, turn, self.session, 'new')['state'], 'skip')
            for field in [dict(parent='t9'), dict(state='finished'), dict(foreground=dict(pid=9)),
                          dict(status=dict(app='codex', state='working'))]:
                with patch.dict(self.term, field):
                    self.assertEqual(titles.generate(cfg, 't1', 123, 4, self.session, 'new')['state'], 'skip')
            call.assert_not_called()
            with patch.object(titles, 'current', side_effect=[self.row, self.row, dict(self.row, generation=3)]):
                call.return_value = '旧对话'
                self.assertEqual(titles.generate(cfg, 't1', 123, 4, self.session, 'new'), dict(state='skip'))

    def test_helpers_require_explicit_manual_request(self):
        cfg = titles.validated(self.settings)
        store.write_file(titles.config_path(), cfg)
        stamp = titles.version(titles.config_path())
        args = (cfg, 't1', 123, 4, self.session, stamp)
        with patch.object(titles.dormancy, 'records', return_value=[self.row]), \
                patch.object(titles.dormancy, 'listing', return_value=[self.term]), \
                patch.object(title_history, 'recent', return_value=[{'user': 'test'}]) as read, \
                patch.object(titles, 'request_title', return_value='短标题') as send:
            for term, row in [({'parent': 't2'}, {}), ({'template': 'codex'}, {}), ({}, {'helperOptions': {}})]:
                with patch.dict(self.term, term), patch.dict(self.row, row):
                    scan = titles.dormancy.main(['scan-titles'])
                    self.assertEqual(scan['sessions'], {})
                    self.assertEqual(scan['helpers']['t1']['session'], self.session)
                    self.assertEqual('t1' in scan['items'], 'parent' not in term)
                    self.assertEqual(titles.generate(*args)['state'], 'skip')
                    read.assert_not_called()
                    send.assert_not_called()
            with patch.dict(self.term, parent='t2'), redirect_stdout(out := io.StringIO()):
                titles.main(['manual', 't1', '123', '4', self.session, stamp])
            self.assertEqual(json.loads(out.getvalue()), dict(state='ok', title='短标题'))
            send.assert_called_once()

    def test_session_change_delayed_history_and_config_replacement(self):
        cfg = titles.validated(self.settings)
        path = titles.config_path()
        store.write_file(path, cfg)
        stamp = titles.version(path)
        records = [event('user_message', message='old'), event('task_complete'),
                   event('task_started', turn_id='next'), event('user_message', message='latest')]
        self.path.write_text(encoded(records))
        with patch.object(titles.dormancy, 'records', return_value=[self.row]), \
                patch.object(titles.dormancy, 'listing', return_value=[self.term]), \
                patch.object(titles, 'request_title', return_value='new') as call:
            data = titles.dormancy.main(['scan-titles'])
            self.assertEqual(data['sessions'], {'t1': self.session})
            self.assertNotIn(self.sid, json.dumps(data))
            self.assertNotIn(self.session, json.dumps(data['items']))
            args = (cfg, 't1', 123, 4, self.session, stamp)
            with patch.dict(self.row, sessionId=str(uuid.uuid4())):
                self.assertEqual(titles.generate(*args)['state'], 'skip')
            self.assertEqual(titles.generate(*args)['state'], 'pending')
            call.assert_not_called()
            self.path.write_text(encoded(records + [event('task_complete', turn_id='next')]))
            self.assertEqual(titles.generate(*args)['state'], 'ok')
            self.assertEqual(call.call_args.args[1][-1]['user'], 'latest')
            store.write_file(path, dict(cfg, endpoint='https://changed.invalid/api'))
            self.assertEqual(titles.generate(*args)['state'], 'conflict')
            with redirect_stdout(out := io.StringIO()):
                titles.main(['generate', 't1', '123', '4', self.session, stamp])
            self.assertEqual(json.loads(out.getvalue())['state'], 'conflict')
            call.assert_called_once()

    def test_credential_echo_before_length_limit(self):
        cfg = titles.validated(dict(self.settings, apiKey='mock-private-token-longer-than-limit'))
        with patch.object(titles.http.client, 'HTTPSConnection') as client:
            response = client.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps(
                dict(choices=[dict(message=dict(content=cfg['apiKey']))])).encode()
            self.assertEqual(titles.request_title(cfg, []), '')

    def test_responses_protocol_and_output(self):
        cfg = titles.validated(dict(self.settings, endpoint='https://example.invalid/v1/responses/?v=1'))
        self.assertEqual(titles.protocol_for(cfg), 'responses')
        self.assertEqual(titles.protocol_for(dict(cfg, protocol='chat')), 'chat')
        self.assertEqual(titles.protocol_for(dict(cfg, endpoint='https://example.invalid/x?q=/responses')), 'chat')
        self.assertEqual(titles.response_text(dict(output_text='兼容网关')), '兼容网关')
        message = dict(type='message', role='assistant', content=[dict(type='output_text', text='标题')])
        for output in ([dict(type='reasoning')], [dict(message, role='user')],
                       [dict(message, phase='commentary')], [dict(message, status='incomplete')],
                       [dict(message, content=[dict(type='refusal', refusal='no')])]):
            self.assertEqual(titles.response_text(dict(output=output, output_text='ignored')), '')
        self.assertEqual(titles.response_text(dict(status='incomplete', output=[message])), '')
        with patch.object(titles.http.client, 'HTTPSConnection') as client:
            response = client.return_value.getresponse.return_value
            response.status = 200
            parts = [dict(type='output_text', text=t) for t in ['secret-', 'fixture']]
            response.read.return_value = json.dumps(dict(output=[dict(message, content=parts)])).encode()
            self.assertEqual(titles.request_title(dict(cfg, maxChars=4), []), '')

    def test_private_test_request(self):
        store.write_file(titles.config_path(), self.settings)  # old file without protocol
        form = titles.form_settings()
        self.assertEqual(form['protocol'], 'auto')
        def submit(**changes):
            Path(form['path']).write_text(json.dumps(dict(form, **changes)))
            with redirect_stdout(out := io.StringIO()):
                titles.main(['test', form['token']])
            self.assertFalse(Path(form['path']).exists())
            self.assertNotIn('secret-fixture', out.getvalue())
            return json.loads(out.getvalue())
        with patch.object(titles, 'request_title') as request, patch.object(title_history, 'recent') as recent:
            self.assertEqual(submit(endpoint='https://other.invalid/test')['state'], 'key')
            self.assertEqual(submit(version='old')['state'], 'conflict')
            request.assert_not_called()
            request.return_value = '示例'
            self.assertEqual(submit(protocol='responses')['state'], 'tested')
            self.assertEqual(request.call_args.args[0]['apiKey'], self.settings['apiKey'])
            request.side_effect = TimeoutError()
            self.assertEqual(submit()['state'], 'timeout')
            recent.assert_not_called()
        self.assertEqual(titles.version(titles.config_path()), form['version'])

    def test_loopback(self):
        requests = []
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                payload = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                requests.append((self.path, self.headers['Authorization'], payload))
                if self.path == '/redirect':
                    self.send_response(307)
                    self.send_header('Location', '/other')
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                data = dict(choices=[dict(message=dict(content='“修复侧栏自动标题”\n多余文本'))])
                self.wfile.write(json.dumps(data).encode())

            def log_message(self, *args):
                pass

        server = HTTPServer(('127.0.0.1', 0), Handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        base = 'http://127.0.0.1:' + str(server.server_port)
        cfg = titles.validated(dict(self.settings, endpoint=base + '/v1/chat/completions', maxChars=4))
        store.write_file(titles.config_path(), cfg)
        self.path.write_text(encoded([event('user_message', message='改进标题'),
                                      event('task_complete', last_agent_message='已完成')]))
        before = set(self.home.rglob('*'))
        with patch.object(titles.dormancy, 'listing', return_value=[self.term]), \
                patch.object(titles.dormancy, 'records', return_value=[self.row]), redirect_stdout(out := io.StringIO()):
            titles.main(['generate', 't1', '123', '4', self.session, titles.version(titles.config_path())])
        self.assertEqual(json.loads(out.getvalue()), dict(state='ok', title='修复侧栏'))
        self.assertEqual(before, set(self.home.rglob('*')))
        path, auth, body = requests[0]
        self.assertEqual((path, auth, body['model']), ('/v1/chat/completions', 'Bearer secret-fixture', 'titles'))
        self.assertEqual(json.loads(body['messages'][1]['content']), [dict(user='改进标题', assistant='已完成')])
        self.assertEqual(titles.test_connection(dict(cfg, endpoint=base + '/redirect')),
                         dict(state='http', status=307))
        self.assertEqual(len(requests), 2)


if __name__ == '__main__':
    unittest.main()
