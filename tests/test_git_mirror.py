"""Exercise the real shell quoting and Git commands without contacting a server."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path("mods/studio").resolve()))
import git_mirror


class MirrorGit(unittest.TestCase):
    def setUp(self):
        Path('.cache').mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(dir='.cache')
        self.addCleanup(temp.cleanup)
        base = Path(temp.name).resolve()
        self.local = base/'Mac'
        self.root = base/"Server's 工作区"
        self.repo = self.root/'project'
        self.repo.mkdir(parents=True)
        (self.local/'.ferret').mkdir(parents=True)
        (self.local/'.ferret/binding.json').touch()
        (base/'remote_mcp').mkdir()
        self.ws = SimpleNamespace(remote_path=str(self.root), cache_dir=self.local/'cache',
                                  sandbox='full-access', key='first')
        self.adapter = SimpleNamespace(registered=lambda path:self.ws,
            remote_save=SimpleNamespace(identity=lambda ws:ws.key),
            remote_ops=SimpleNamespace(remote_exec=self.execute))
        for mock in (patch.dict(sys.modules, mirror=self.adapter),patch.object(git_mirror,'RESOURCES',base),
                     patch.dict(os.environ, HOME=str(base))):
            mock.start()
            self.addCleanup(mock.stop)
        self.git('init','-b','main')
        (self.repo/'doc').write_text('base')
        (self.repo/'.gitignore').write_text('ignored\n')
        self.git('add','.')
        self.git('commit','-m','base')
        self.git('switch','-c','topic')
        (self.repo/'doc').write_text('topic')
        (self.repo/'ignored').write_text('tracked')
        self.git('add','-f','doc','ignored')
        self.git('commit','-m','topic')
        self.git('switch','main')

    def git(self,*args):
        return subprocess.check_output(['git','-c','user.name=Test','-c','user.email=test@example.org',
                                        *args],cwd=self.repo,text=True,stderr=subprocess.PIPE).strip()

    def execute(self,ws,command,timeout,max_output):
        self.assertIs(ws,self.ws)
        run = subprocess.run(['/bin/sh','-c',command],cwd=self.root,capture_output=True,
                             text=True,timeout=timeout)
        self.assertEqual(run.returncode,0,run.stderr)
        return dict(timedOut=False,truncated=False,exitCode=run.returncode,stdout=run.stdout)

    def read(self):
        return git_mirror.request(self.local,dict(op='menu',choice='project'))

    def switch(self,info,**row):
        state = {k:info['repo'][k] for k in ('cwd','gitDir','head','commit')}
        return git_mirror.request(self.local,dict(op='switch',expected=state,choice='project',
                                  binding=info['mirror']['binding'],row=row))

    def topic(self,info):
        return self.switch(info,name='topic',ref='refs/heads/topic',oid=self.git('rev-parse','topic'))

    def test_scope(self):
        (self.root/'escape').symlink_to(self.local)
        self.assertEqual(git_mirror.request(self.local,dict(op='summary'))['folders'],['project'])
        info = self.read()
        self.assertFalse(info['repo']['dirty'])
        self.assertEqual(info['repo']['label'],'main')
        self.assertIn('refs/heads/topic\t',info['repo']['refs'])
        nested = git_mirror.request(self.ws.cache_dir/'project',dict(op='summary'))
        self.assertEqual(nested['repo']['cwd'],str(self.repo))
        self.assertNotIn('refs',nested['repo'])
        self.assertIn('超出',git_mirror.request(self.ws.cache_dir/'escape',dict(op='summary'))['error'])
        self.assertTrue(git_mirror.request(self.root,dict(op='summary'))['local'])

    def test_create_track(self):
        info = self.read()
        self.assertEqual(self.topic(info)['switched'],'topic')
        self.assertIn('已变化',self.topic(info)['error'])
        name = "fix/中文'$(true)"
        self.assertEqual(self.switch(self.read(),name=name,create=True)['switched'],name)
        self.git('remote','add','origin','https://example.invalid/test.git')
        ref = 'refs/remotes/origin/dev/one'
        self.git('update-ref',ref,'HEAD')
        result = self.switch(self.read(),name='origin/dev/one',remote=True,ref=ref,oid=self.git('rev-parse',ref))
        self.assertEqual(result['switched'],'dev/one')
        self.assertEqual(self.git('rev-parse','--abbrev-ref','@{u}'),'origin/dev/one')

    def test_protect(self):
        info = self.read()
        for name in ('--force','@{-1}','bad name'):
            self.assertIn('error',self.switch(info,name=name,create=True))
        for name in ('doc','ignored'):
            file = self.repo/name
            file.write_text('mine')
            self.assertIn('overwritten',self.topic(info)['error'])
            self.assertEqual(file.read_text(),'mine')
            if name=='doc':
                self.assertTrue(self.read()['repo']['dirty'])
                file.write_text('base')
        self.assertIn('目标分支',self.switch(info,name='topic',ref='refs/heads/topic',oid='0'*40)['error'])
        self.assertEqual(self.git('branch','--show-current'),'main')
        self.ws.key='second'
        self.assertIn('绑定',self.topic(info)['error'])
        self.ws.sandbox='workspace-write'
        self.assertIn('权限',self.read()['error'])
        self.ws.sandbox='full-access'
        self.adapter.remote_ops.remote_exec=lambda *a,**kw:dict(timedOut=True)
        self.assertIn('失败',self.read()['error'])
        self.adapter.registered=lambda path:None
        self.assertIn('解绑',self.read()['error'])


if __name__ == '__main__':
    unittest.main()
