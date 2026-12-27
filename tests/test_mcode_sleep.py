"""Screen, identity and process guards for Studio-managed MiniMax Code."""
from contextlib import nullcontext
from pathlib import Path
import sqlite3
import tempfile
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'mods/studio'))
from runtime import dormancy, history, launcher_ops, store
from types import SimpleNamespace


PROMPT = '────\n›  Ask Mcode to do anything\n────\n'
WELCOME = '███╗   ███╗ ██████╗\n╭─ MCode ─╮\n╰────╯\n' + PROMPT + '/work │ Auto │ ✦ model'


class MCodeChecks(unittest.TestCase):
    def test_mcode_nonlogin_nvm(self):
        tmp = tempfile.TemporaryDirectory(dir=".cache")
        self.addCleanup(tmp.cleanup)
        nvm = Path(tmp.name).resolve() / "nvm"
        (nvm / "alias").mkdir(parents=True)
        (nvm / "alias/default").write_text("24\n")
        for version in ("v24.1.1", "v24.10.3", "v25.0.0"):
            folder = nvm / "versions/node" / version / "bin"
            folder.mkdir(parents=True)
            for name in ("mcode", "node"):
                (folder / name).touch(mode=0o700)
        env = {"NVM_DIR": str(nvm), "PATH": "/test/missing"}
        launcher_ops.mcode_path(env)
        self.assertEqual(env["PATH"], str(nvm / "versions/node/v24.10.3/bin") + ":/test/missing")
        env["PATH"] = str(folder)
        launcher_ops.mcode_path(env)
        self.assertEqual(env["PATH"], str(folder))

    def test_new_screen(self):
        self.assertTrue(history.empty_prompt('mcode', WELCOME, blank=True))
        for bad in (WELCOME.replace('  Ask', ' draft Ask'), WELCOME.replace('/work', '◇ title'),
                    WELCOME.replace('███╗', 'text'), PROMPT + '/work │ Auto │ ✦ model',
                    WELCOME + '\n────\n› draft\n────\nfooter', WELCOME.replace('╰────╯', '')):
            self.assertFalse(history.empty_prompt('mcode', bad, blank=True))
        self.assertFalse(history.empty_prompt('mcode', WELCOME))
        self.assertEqual(history.resume_args('mcode', [], None), [])
        self.assertIsNone(history.resume_args('mcode', ['--session', 'old'], None))
        self.assertIsNone(history.resume_args('mcode', ['do something'], None))

    def test_saved_title(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE local_runtime_sessions(session_id,title,archived,workspace_dir)')
        db.execute("INSERT INTO local_runtime_sessions VALUES('one','Example',0,'/work')")
        row = dict(sessionId='one', cwd='/work')
        screen = PROMPT + '◇ Exam… │ ⎇ main │ Auto │ ✦ model'
        def matches(text):
            with patch.object(history, 'mcode_database', return_value=nullcontext(db)):
                return history.empty_prompt('mcode', text, 'Example', row=row)
        self.assertTrue(matches(screen))
        for bad in (screen.replace('Exam', 'Other'), screen.replace('Exam', ''),
                    screen.replace('  Ask', ' draft Ask'), screen.replace('◇ ', '')):
            self.assertFalse(matches(bad))
        db.execute("INSERT INTO local_runtime_sessions VALUES('other','Exam2',0,'/work')")
        self.assertFalse(matches(screen))
        self.assertTrue(matches(screen.replace('Exam…', 'Example')))

    def test_known_tools_only(self):
        runtime = str(Path.home() / '.minimax')
        browser = runtime + '/v2/plugin-cache/official/sha256-tree-v1-' + 'a'*64 + '/server/mcode-browser.mjs'
        lite = str(Path.home() / '.local/share/herdr-mcp-lite/server.js')
        ferret = ('/Library/Developer/CommandLineTools/Library/Frameworks/Python3.framework/Versions/'
                  '3.9/Resources/Python.app/Contents/MacOS/Python -u '
                  '/Applications/Ferret.app/Contents/Resources/manage_mcp/server.py')
        def check(command, **kwargs):
            data = '21 10 mcode\n22 21 ' + command
            with patch.object(dormancy.subprocess, 'check_output', return_value=data):
                dormancy.tools_only(21, **kwargs)
        for good in ('node ' + browser, 'node ' + lite, ferret):
            check(good, mcode_runtime=runtime)
        for bad in ('node /other/mcode-browser.mjs', 'node ' + browser.replace('official', 'custom'),
                    'node ' + browser + ' extra', 'node -e ' + browser, 'node /other/herdr-mcp-lite/server.js',
                    'node ' + browser + '\n23 22 worker', 'sh ' + browser, 'node ' + browser.replace('a'*64, 'bad')):
            with self.assertRaises(dormancy.Refused):
                check(bad, mcode_runtime=runtime)
        with self.assertRaises(dormancy.Refused):
            check('node ' + browser)

    def test_blank_requires_explicit_controller_and_unchanged_session(self):
        launcher = SimpleNamespace(agent='mcode', cwd=str(Path.cwd()), args=[], paused=False)
        row = dict(agent='mcode', sessionId=None, cwd=launcher.cwd, state='running')
        self.assertTrue(launcher_ops.can_sleep_blank(launcher, row))
        self.assertEqual(launcher_ops.hibernate(launcher, row, {'blankMcode': True}), 'expectation_mismatch')
        updated = dict(row, sessionId='already-started')
        self.assertFalse(launcher_ops.can_sleep_blank(launcher, updated))
        self.assertEqual(launcher_ops.hibernate(launcher, updated, {'blankMcode': True, 'expectedSessionId': None}),
                         'expectation_mismatch')
        launcher.args = ['--session=prior']
        self.assertFalse(launcher_ops.can_sleep_blank(launcher, row))

    def test_blank_marker_is_explicit(self):
        row = dict(state='paused', childPid=0, sessionId=None, launcherPid=12, herdrAddress='t2',
                   agent='mcode', studioSleep=dict(created=9, launcher=12, address='t2', session=None))
        self.assertFalse(store.sleeping(row))
        row['studioSleep']['blankMcode'] = True
        self.assertTrue(store.sleeping(row))
        self.assertFalse(store.sleeping(dict(row, agent='codex')))
        self.assertFalse(store.sleeping(dict(row, sessionId='changed')))


if __name__ == '__main__':
    unittest.main()
