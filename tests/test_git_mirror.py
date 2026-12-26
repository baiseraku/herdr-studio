"""Exercise the real shell quoting and Git commands through mirror_bridge."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path("mods/studio").resolve()))
sys.path.insert(0, str(Path("tests").resolve()))
import git_mirror
from ferret_fixture import StubBridge


class MirrorGit(unittest.TestCase):
    def setUp(self):
        Path('.cache').mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir='.cache')
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.local = base / 'Mac'
        self.cache = self.local / 'cache'
        self.root = base / "Server's 工作区"
        self.repo = self.root / 'project'
        self.repo.mkdir(parents=True)
        self.cache.mkdir(parents=True)
        (self.local / '.ferret').mkdir(parents=True)
        (self.local / '.ferret/binding.json').touch()
        self.bridge = StubBridge(base, 'ws-git', self.local, self.root, sandbox='full-access')
        for mock in (patch.dict(os.environ, {**self.bridge.env(), 'HOME': str(base)}),):
            mock.start()
            self.addCleanup(mock.stop)
        self.git('init', '-b', 'main')
        (self.repo / 'doc').write_text('base')
        (self.repo / '.gitignore').write_text('ignored\n')
        self.git('add', '.')
        self.git('commit', '-m', 'base')
        self.git('switch', '-c', 'topic')
        (self.repo / 'doc').write_text('topic')
        (self.repo / 'ignored').write_text('tracked')
        self.git('add', '-f', 'doc', 'ignored')
        self.git('commit', '-m', 'topic')
        self.git('switch', 'main')

    def git(self, *args):
        return subprocess.check_output(
            ['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.org', *args],
            cwd=self.repo, text=True, stderr=subprocess.PIPE,
        ).strip()

    def read(self):
        return git_mirror.request(self.local, dict(op='menu', choice='project'))

    def switch(self, info, **row):
        state = {k: info['repo'][k] for k in ('cwd', 'gitDir', 'head', 'commit')}
        return git_mirror.request(
            self.local, dict(op='switch', expected=state, choice='project',
                             binding=info['mirror']['binding'], row=row),
        )

    def topic(self, info):
        return self.switch(info, name='topic', ref='refs/heads/topic', oid=self.git('rev-parse', 'topic'))

    def review(self, **query):
        info = git_mirror.request(self.local, dict(op='review', choice='project', query=query))
        self.assertIn('review', info, info.get('error'))
        return info['review']

    def test_review(self):
        base = self.git('rev-parse', 'HEAD')
        (self.repo / 'doc').write_text('index\n')
        self.git('add', 'doc')
        (self.repo / 'doc').write_text('working\n')
        (self.repo / '新增 文件.md').write_text('# Title\n')
        (self.repo / '.env').write_text('placeholder')
        data = self.review()
        self.assertEqual(data['warnings'], [])
        self.assertEqual(data['commits'][0]['sha'], base)
        self.assertEqual(data['index'][0]['added'], 1)
        self.assertEqual(data['work'][0]['removed'], 1)
        self.assertIn('+working', self.review(file=data['work'][0])['output'])
        self.assertIn('+index', self.review(file=data['index'][0])['output'])
        files = {r['path']: r for r in data['new']}
        self.assertIn('+# Title', self.review(file=files['新增 文件.md'])['output'])
        self.assertIn('敏感', self.review(file=files['.env'])['error'])
        self.assertIn('error', self.review(file=dict(group='new', path='../doc', kind='?')))
        first = self.review(sha=base)['files']
        self.assertEqual({r['kind'] for r in first}, {'A'})
        row = next(f for f in first if f['path'] == 'doc')
        self.assertIn('+base', self.review(sha=base, file=row)['output'])
        self.assertIn('提交编号无效', self.review(sha='--help')['error'])
        self.assertEqual(self.git('rev-parse', 'HEAD'), base)
        self.assertEqual(self.git('show', ':doc'), 'index')

    def test_shallow(self):
        import git_history
        clone = self.root / 'shallow'
        self.git('switch', 'topic')
        self.git('clone', '-q', '--depth', '1', self.repo.as_uri(), str(clone))
        sha = self.git('rev-parse', 'HEAD')
        result = git_history.review(clone, dict(sha=sha), sha)
        self.assertIn('父提交', result['error'])

    def test_large_review(self):
        import git_history
        warnings = []
        rows = [dict(path='中文文档' * 20, kind='?', group='new')] * 5000
        shown = git_history.limit_rows(rows, '未跟踪', warnings)
        self.assertLess(len(shown), len(rows))
        self.assertGreater(len(shown), 0)
        self.assertIn(str(len(shown)), warnings[0])
        with patch.object(git_history, 'changed', return_value=rows):
            result = git_history.review(self.repo, dict(sha='x'), 'x')
        self.assertEqual(result['files'], shown)
        self.assertIn('提交', result['warnings'][0])

    def test_release_truncated_group(self):
        import git_history
        import weakref

        class Rows(list):
            pass

        refs = []
        def large_group(folder, group):
            if refs:
                self.assertIsNone(refs[0](), 'previous full file group still retained')
            rows = Rows([dict(path='x' * 500000)])
            refs.append(weakref.ref(rows))
            return rows

        with patch.object(git_history, 'changed', large_group), \
             patch.object(git_history, 'read_git', return_value=''):
            result = git_history.review(self.repo, {}, '')
        self.assertEqual(len(refs), 2)
        self.assertEqual(len(result['warnings']), 2)

    def test_untracked_budget(self):
        import git_history
        names = ['目录/文件\n' + str(i) for i in range(20000)]
        raw = '\0'.join(names) + '\0'
        with patch.object(git_history, 'changed', return_value=[]), \
             patch.object(git_history, 'read_git', return_value=raw):
            result = git_history.review(self.repo, {}, '')
        shown = result['new']
        self.assertTrue(0 < len(shown) < len(names))
        self.assertEqual([row['path'] for row in shown], names[:len(shown)])
        self.assertEqual(result['warnings'], [f'未跟踪文件过多，仅显示前 {len(shown)} 项'])
        size = len(json.dumps(shown))
        self.assertLessEqual(size, 500000)
        self.assertGreater(size + len(json.dumps(dict(path=names[len(shown)], group='new', kind='?'))) + 2, 500000)
        # Never exhaust an iterator once the warning has been issued.
        def rows():
            yield {'path': 'x' * 500000}
            self.fail('read beyond the budget')
        self.assertEqual(git_history.limit_rows(rows(), '未跟踪', []), [])

    def test_rename_delete_binary(self):
        self.git('mv', 'doc', 'renamed.md')
        (self.repo / 'binary').write_bytes(b'\0bin')
        self.git('add', 'binary')
        (self.repo / '.gitignore').unlink()
        data = self.review()
        rename = next(r for r in data['index'] if r['kind'] == 'R')
        self.assertEqual(rename['old'], 'doc')
        self.assertIn('rename to renamed.md', self.review(file=rename)['output'])
        self.assertEqual(data['work'][0]['kind'], 'D')
        binary = next(r for r in data['index'] if r['path'] == 'binary')
        self.assertIn('Binary files', self.review(file=binary)['output'])

    def test_scope(self):
        (self.root / 'escape').symlink_to(self.local)
        self.assertEqual(git_mirror.request(self.local, dict(op='summary'))['folders'], ['project'])
        info = self.read()
        self.assertFalse(info['repo']['dirty'])
        self.assertEqual(info['repo']['label'], 'main')
        self.assertEqual(info['repo']['common'], str(self.repo / '.git'))
        self.assertIn('refs/heads/topic\t', info['repo']['refs'])
        nested = git_mirror.request(self.cache / 'project', dict(op='summary'))
        self.assertEqual(nested['repo']['cwd'], str(self.repo))
        self.assertNotIn('refs', nested['repo'])
        self.assertIn('超出', git_mirror.request(self.cache / 'escape', dict(op='summary'))['error'])
        self.assertTrue(git_mirror.request(self.root, dict(op='summary'))['local'])

    def test_create_track(self):
        info = self.read()
        self.assertEqual(self.topic(info)['switched'], 'topic')
        self.assertIn('已变化', self.topic(info)['error'])
        name = "fix/中文'$(true)"
        self.assertEqual(self.switch(self.read(), name=name, create=True)['switched'], name)
        self.git('remote', 'add', 'origin', 'https://example.invalid/test.git')
        ref = 'refs/remotes/origin/dev/one'
        self.git('update-ref', ref, 'HEAD')
        result = self.switch(self.read(), name='origin/dev/one', remote=True, ref=ref, oid=self.git('rev-parse', ref))
        self.assertEqual(result['switched'], 'dev/one')
        self.assertEqual(self.git('rev-parse', '--abbrev-ref', '@{u}'), 'origin/dev/one')

    def test_protect(self):
        info = self.read()
        for name in ('--force', '@{-1}', 'bad name'):
            self.assertIn('error', self.switch(info, name=name, create=True))
        for name in ('doc', 'ignored'):
            file = self.repo / name
            file.write_text('mine')
            self.assertIn('overwritten', self.topic(info)['error'])
            self.assertEqual(file.read_text(), 'mine')
            if name == 'doc':
                self.assertTrue(self.read()['repo']['dirty'])
                file.write_text('base')
        self.assertIn('目标分支', self.switch(info, name='topic', ref='refs/heads/topic', oid='0' * 40)['error'])
        self.assertEqual(self.git('branch', '--show-current'), 'main')
        self.bridge.state['sandbox'] = 'workspace-write'
        self.bridge.save()
        self.assertIn('绑定', self.topic(info)['error'])
        self.assertIn('权限', self.read()['error'])
        self.bridge.state['sandbox'] = 'full-access'
        self.bridge.state['timeout'] = True
        self.bridge.save()
        self.assertIn('失败', self.read()['error'])
        self.bridge.state['timeout'] = False
        self.bridge.state['registered'] = False
        self.bridge.save()
        self.assertIn('解绑', self.read()['error'])


if __name__ == '__main__':
    unittest.main()
