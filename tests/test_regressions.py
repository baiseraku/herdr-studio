import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0,str(Path('mods/studio').resolve()))
from private_names import private_absolute_path, private_path
import agent_branch
import git_history
import commit_text


class Regression(unittest.TestCase):
    def test_terminal_background_matches_surface(self):
        layout = json.loads(Path('layouts/studio.json').read_text())
        for name in (*layout['theme'].values(), 'nordic-winter', 'nordic-winter-light'):
            with self.subTest(name=name):
                theme = json.loads(Path('themes', name + '.json').read_text())
                self.assertEqual(len(theme['ansi']), 16)
                colors = {**theme['colors'], **layout.get('colors', {})}
                # Herdr reports the RGB channels to Codex via OSC 11 even at zero alpha.
                self.assertEqual(colors['background'], colors['surface'] + '00')
                self.assertEqual(theme['background'], colors['surface'])

    def test_sensitive(self):
        blocked = ['token.json','password.json','secrets.yaml','work/.ssh/a.txt',
                   'work/SECRET/config','work/access_token.txt','work/credentials/a',
                   'auth.toml','auth-backup.json','credentials.js','passwords.md',
                   'access-token.py','env.prod','test.secret.ts','secret/auth.js',
                   'id_dsa','ID_RSA','.netrc','.npmrc','.pypirc','.kube/config',
                   'dir/.custom','dir/.unknown/keys','dir/.env.prod','a.pfx','keys.kdbx',
                   'credentials (1).json','my password.txt','secret2.json','dbPassword.yml',
                   'apiKey.json','serviceAccount.json','id_rsa (1)','authorized_keys',
                   'cert.p8','store.jks','app.keystore','key.ppk','vpn.ovpn']
        for path in blocked:
            self.assertTrue(private_path(path),path)
            with self.assertRaises(git_history.ReviewError, msg=path):
                git_history.check_path(path)
        for path in ['notes.md','auth.js','env.json','token.md','.gitignore','.github/workflows/test.yml',
                     'author.js','environment.py','tokenize.py']:
            self.assertFalse(private_path(path),path)
            git_history.check_path(path)
        for path in ['/Users/a/.config/gh/hosts.yml','/Users/a/.codex/sessions/2026/a.jsonl',
                     '/Users/a/.ssh/config','/Users/a/.aws/config','/Users/a/.hidden/foo',
                     '/Users/a/.secret.studio-ecd3bf6e021c4cf19c2aad13dd0a3b68/notes.md',
                     '/Users/a/.myproj.studio-abc/notes.md']:
            self.assertTrue(private_absolute_path(path),path)
        for path in ['/Users/a/.herdr-studio.studio-ecd3bf6e021c4cf19c2aad13dd0a3b68/notes.md',
                     '/Users/a/.myproj.studio-ecd3bf6e021c4cf19c2aad13dd0a3b68/notes.md',
                     '/Users/a/.cache/tmp/x.txt',
                     '/Users/a/.github/workflows/ci.yml']:
            self.assertFalse(private_absolute_path(path),path)

    def test_same_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'note.md'
            path.write_bytes(b'abc')
            stamp=path.stat().st_mtime_ns
            args=dict(root=folder,relative=path.name,sha256=hashlib.sha256(b'abc').hexdigest())
            def race(fd):
                path.write_bytes(b'xyz')
                os.utime(path,ns=(stamp,stamp))
            with patch.object(os,'fsync',race), self.assertRaises(ValueError):
                commit_text.commit(args,b'replacement')
            self.assertEqual(path.read_bytes(),b'xyz')
            self.assertEqual(list(Path(folder).iterdir()),[path])
            frame=json.dumps({'args':args}).encode()+b'\n'+b'replacement'
            proc=subprocess.run([sys.executable,'mods/studio/commit_text.py'],input=frame,capture_output=True)
            self.assertEqual(proc.returncode,0)
            self.assertIn('未覆盖',json.loads(proc.stdout.decode('utf-8'))['error'])
            # Non-conflict ValueError/OSError returns structured JSON error instead of crashing.
            bad_frame=json.dumps({'args':dict(root=folder,relative='../escape',sha256='0'*64)}).encode()+b'\n'+b'x'
            bad_proc=subprocess.run([sys.executable,'mods/studio/commit_text.py'],input=bad_frame,capture_output=True)
            self.assertEqual(bad_proc.returncode,0)
            self.assertIn('error',json.loads(bad_proc.stdout.decode('utf-8')))
            # Symlinked root must be rejected by O_NOFOLLOW.
            link_root=Path(folder)/'root-link'
            real_sub=Path(folder)/'real-sub'
            real_sub.mkdir()
            (real_sub/'a.md').write_bytes(b'hello')
            link_root.symlink_to(real_sub)
            link_args=dict(root=str(link_root),relative='a.md',sha256=hashlib.sha256(b'hello').hexdigest())
            with self.assertRaises(OSError):
                commit_text.commit(link_args,b'world')
            self.assertEqual((real_sub/'a.md').read_bytes(),b'hello')
            link_frame=json.dumps({'args':link_args}).encode()+b'\n'+b'world'
            link_proc=subprocess.run([sys.executable,'mods/studio/commit_text.py'],input=link_frame,capture_output=True)
            self.assertEqual(link_proc.returncode,0)
            self.assertIn('error',json.loads(link_proc.stdout.decode('utf-8')))

    def test_sheet(self):
        with tempfile.TemporaryDirectory() as folder:
            file=Path(folder)/'data.xlsx'
            with ZipFile(file,'w') as z:
                z.writestr('xl/workbook.xml','<book xmlns:r="urn:r"><sheet state="hidden" r:id="a"/><sheet r:id="b"/></book>')
                z.writestr('xl/_rels/workbook.xml.rels','<rels><r Type="x/worksheet" Id="a" Target="worksheets/sheet1.xml"/><r Type="x/worksheet" Id="b" Target="/xl/worksheets/sheet3.xml"/></rels>')
                z.writestr('xl/sharedStrings.xml','<sst><si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></si></sst>')
                z.writestr('xl/worksheets/sheet3.xml','<sheet><row><c r="A1"><v>42</v></c><c r="B1" t="s"><v>0</v></c></row></sheet>')
            rows=json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',file]))
            self.assertEqual(rows,[['42','東京']])
            # Cells without r attribute still short-circuit at 24 columns.
            wide=Path(folder)/'wide.xlsx'
            with ZipFile(wide,'w') as z:
                z.writestr('xl/workbook.xml','<book xmlns:r="urn:r"><sheet r:id="a"/></book>')
                z.writestr('xl/_rels/workbook.xml.rels','<rels><r Type="x/worksheet" Id="a" Target="worksheets/s1.xml"/></rels>')
                z.writestr('xl/worksheets/s1.xml','<sheet><row>'+''.join(f'<c><v>{i}</v></c>' for i in range(40))+'</row></sheet>')
            wide_rows=json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',wide]))
            self.assertEqual(len(wide_rows[0]),24)
            bad=Path(folder)/'bad.xlsx'
            with ZipFile(bad,'w') as z:
                z.writestr('xl/workbook.xml','<!DOCTYPE x><book/>')
            self.assertNotEqual(subprocess.run([sys.executable,'mods/studio/table.py',bad],capture_output=True).returncode,0)
            gbk=Path(folder)/'gbk.csv'
            gbk.write_bytes('a,b\n\xd6\xd0,1\n'.encode('latin1'))
            self.assertEqual(len(json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',gbk]))),2)
            # CSV field > 128 KiB does not fail csv.field_size_limit.
            big_csv=Path(folder)/'big.csv'
            big_csv.write_text('h1,h2\n'+('x'*140000)+',ok\n',encoding='utf-8')
            big_rows=json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',big_csv]))
            self.assertEqual(len(big_rows),2)
            self.assertEqual(big_rows[1][1],'ok')
            # Large non-row sections (<mergeCells>/<extLst>) are streamed and cleared without corrupting rows.
            noisy=Path(folder)/'noisy.xlsx'
            merges=''.join(f'<mergeCell ref="A{i}:B{i}"/>' for i in range(1,500))
            ext='<extLst>'+''.join(f'<ext uri="u{i}"><data>{i}</data></ext>' for i in range(200))+'</extLst>'
            with ZipFile(noisy,'w') as z:
                z.writestr('xl/workbook.xml','<book xmlns:r="urn:r"><sheet r:id="a"/></book>')
                z.writestr('xl/_rels/workbook.xml.rels','<rels><r Type="x/worksheet" Id="a" Target="worksheets/s1.xml"/></rels>')
                z.writestr('xl/worksheets/s1.xml',
                           f'<worksheet><mergeCells>{merges}</mergeCells><sheetData>'
                           '<row r="1"><c r="A1" t="inlineStr"><is><t>ok</t></is></c><c r="C1"><v>7</v></c></row>'
                           f'</sheetData>{ext}</worksheet>')
            noisy_rows=json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',noisy]))
            self.assertEqual(noisy_rows,[['ok','','7']])

    def test_agent_branch_safe_cleanup(self):
        with tempfile.TemporaryDirectory() as tmp:
            base=Path(tmp).resolve()
            repo=base/'repo'
            repo.mkdir()
            def run_git(*args, cwd=repo):
                return subprocess.check_output(
                    ['git','-c','user.name=T','-c','user.email=t@e.org',*args],
                    cwd=cwd, text=True, stderr=subprocess.PIPE,
                ).strip()
            run_git('init','-b','main')
            (repo/'f.txt').write_text('v1')
            run_git('add','f.txt')
            run_git('commit','-m','init')
            common=agent_branch.repository(repo)
            head=run_git('rev-parse','HEAD')
            git_dir=run_git('rev-parse','--absolute-git-dir')
            req=lambda name, **extra: dict(
                op='prepare', head='refs/heads/main', commit=head, gitDir=git_dir,
                row=dict(name=name, ref='refs/heads/'+name, oid=head, **extra),
            )
            calls=[]
            real_git=agent_branch.git
            def spy_git(folder, *args, **kw):
                calls.append(args)
                return real_git(folder, *args, **kw)
            # 1) Clean post-add failure removes worktree without --force and deletes new branch with -d.
            with patch.object(agent_branch, 'git', spy_git), \
                 patch.object(agent_branch, 'in_use', return_value=False), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=OSError('disk full')):
                with self.assertRaises(OSError):
                    agent_branch.prepare(repo, common, req('new-clean', create=True))
            self.assertEqual(run_git('branch','--list','new-clean'), '')
            self.assertEqual(list(base.iterdir()), [repo])
            self.assertFalse(any('--force' in c or 'prune' in c or '-D' in c for c in calls))
            # 2) Dirty worktree on post-add failure is preserved and reported, never force-deleted.
            calls.clear()
            def dirty_and_fail(marker, record):
                (Path(record['folder'])/'user.txt').write_text('keep')
                raise OSError('disk full')
            with patch.object(agent_branch, 'git', spy_git), \
                 patch.object(agent_branch, 'in_use', return_value=False), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=dirty_and_fail):
                with self.assertRaises(agent_branch.BranchError) as ctx:
                    agent_branch.prepare(repo, common, req('new-dirty', create=True))
            self.assertIn('已保留目录', str(ctx.exception))
            kept=[p for p in base.iterdir() if p != repo]
            self.assertEqual(len(kept), 1)
            self.assertEqual((kept[0]/'user.txt').read_text(), 'keep')
            self.assertEqual(run_git('branch','--list','--format=%(refname:short)','new-dirty'), 'new-dirty')
            self.assertFalse(any('--force' in c or 'prune' in c or '-D' in c for c in calls))
            # 2b) Existing branch on clean post-add failure removes worktree without deleting the branch.
            run_git('branch','existing-branch')
            calls.clear()
            with patch.object(agent_branch, 'git', spy_git), \
                 patch.object(agent_branch, 'in_use', return_value=False), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=OSError('disk full')):
                with self.assertRaises(OSError):
                    agent_branch.prepare(repo, common, req('existing-branch'))
            self.assertEqual(run_git('branch','--list','--format=%(refname:short)','existing-branch'), 'existing-branch')
            self.assertFalse(any('--force' in c or 'prune' in c or '-D' in c or '-d' in c for c in calls))
            # 2c) in_use=True on post-add failure preserves directory and reports it.
            calls.clear()
            with patch.object(agent_branch, 'git', spy_git), \
                 patch.object(agent_branch, 'in_use', return_value=True), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=OSError('disk full')):
                with self.assertRaises(agent_branch.BranchError) as ctx_busy:
                    agent_branch.prepare(repo, common, req('new-busy', create=True))
            self.assertIn('已保留目录', str(ctx_busy.exception))
            self.assertEqual(run_git('branch','--list','--format=%(refname:short)','new-busy'), 'new-busy')
            self.assertFalse(any('--force' in c or 'prune' in c or '-D' in c for c in calls))
            # 3) worktree add failure with empty dir removes empty dir via rmdir; non-empty dir is kept.
            empty_dir=base/'.repo.studio-00000000000000000000000000000001'
            empty_dir.mkdir()
            self.assertFalse(agent_branch.cleanup_new_worktree(repo, common, empty_dir, added=False))
            self.assertFalse(empty_dir.exists())
            nonempty_dir=base/'.repo.studio-00000000000000000000000000000002'
            nonempty_dir.mkdir()
            (nonempty_dir/'partial').write_text('data')
            self.assertTrue(agent_branch.cleanup_new_worktree(repo, common, nonempty_dir, added=False))
            self.assertTrue((nonempty_dir/'partial').exists())
            # 4) worktree add fails (added=False) AFTER creating the branch: verify OID and clean up with -d.
            calls.clear()
            def add_creates_branch_then_fails(folder, *args, **kw):
                calls.append(args)
                if args[:2] == ('worktree', 'add'):
                    run_git('branch', 'partial-add-branch', head)
                    raise agent_branch.BranchError('simulated add failure')
                return real_git(folder, *args, **kw)
            with patch.object(agent_branch, 'git', add_creates_branch_then_fails):
                with self.assertRaises(agent_branch.BranchError) as ctx_partial:
                    agent_branch.prepare(repo, common, req('partial-add-branch', create=True))
            self.assertNotIn('已保留分支', str(ctx_partial.exception))
            self.assertEqual(run_git('branch', '--list', 'partial-add-branch'), '')
            self.assertFalse(any('-D' in c or '--force' in c for c in calls))
            # 5) OID changed before cleanup: preserve branch without calling branch -d and report it.
            calls.clear()
            def mutate_oid_then_fail(marker, record):
                wt = Path(record['folder'])
                (wt / 'moved.txt').write_text('moved')
                run_git('add', 'moved.txt', cwd=wt)
                run_git('commit', '-m', 'moved', cwd=wt)
                raise OSError('disk full')
            with patch.object(agent_branch, 'git', spy_git), \
                 patch.object(agent_branch, 'in_use', return_value=False), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=mutate_oid_then_fail):
                with self.assertRaises(agent_branch.BranchError) as ctx_oid:
                    agent_branch.prepare(repo, common, req('moved-branch', create=True))
            self.assertIn('已保留分支：moved-branch', str(ctx_oid.exception))
            self.assertEqual(run_git('branch', '--list', '--format=%(refname:short)', 'moved-branch'), 'moved-branch')
            self.assertFalse(any(c[:2] == ('branch', '-d') or '-D' in c for c in calls))
            # 6) branch -d failure preserves branch and explicitly reports retained branch name.
            calls.clear()
            def fail_branch_delete(folder, *args, **kw):
                calls.append(args)
                if args[:2] == ('branch', '-d'):
                    raise agent_branch.BranchError('not fully merged')
                return real_git(folder, *args, **kw)
            with patch.object(agent_branch, 'git', fail_branch_delete), \
                 patch.object(agent_branch, 'in_use', return_value=False), \
                 patch.object(agent_branch, 'write_json_atomic', side_effect=OSError('disk full')):
                with self.assertRaises(agent_branch.BranchError) as ctx_del:
                    agent_branch.prepare(repo, common, req('unmerged-branch', create=True))
            self.assertIn('已保留分支：unmerged-branch', str(ctx_del.exception))
            self.assertEqual(run_git('branch', '--list', '--format=%(refname:short)', 'unmerged-branch'), 'unmerged-branch')
            self.assertFalse(any('-D' in c or '--force' in c for c in calls))


if __name__=='__main__':
    unittest.main()
