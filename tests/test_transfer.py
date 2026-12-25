"""Run file transfer endpoints against temporary folders, without a remote host."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path('mods/studio').resolve()))
sys.path.insert(0, str(Path('tests').resolve()))
import transfer as tx
import transfer_io as endpoint
from ferret_fixture import StubBridge


class Transfers(unittest.TestCase):
    def setUp(self):
        Path('.cache').mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=Path('.cache').resolve())
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.local = self.root / '测试 file.bin'
        self.data = bytes(range(256)) * 100
        self.local.write_bytes(self.data)
        self.host = self.root / 'host'
        self.host.mkdir()
        self.target = self.host / self.local.name
        self.output = self.root / '另存.dat'

    def run_op(self, op, context):
        src, dst = (self.target, self.output) if op == 'download' else (self.local, self.target)
        tx.transfer(op, str(src), str(dst), context)

    def test_copy(self):
        self.run_op('copy', {})
        self.assertEqual(self.data, self.target.read_bytes())
        self.local.write_bytes(b'changed')
        with self.assertRaises(FileExistsError):
            self.run_op('copy', {})
        self.assertEqual(self.data, self.target.read_bytes())
        self.assertEqual([self.target], list(self.host.iterdir()))
        self.local.unlink()
        self.local.symlink_to(self.target)
        with self.assertRaises(tx.TransferError):
            self.run_op('copy', {})
        with self.assertRaises(tx.TransferError):
            tx.transfer('copy', str(self.host), str(self.output), {})

    def test_racing_write(self):
        def blocks():
            yield b'incomplete'
            self.target.write_bytes(b'other')
        with self.assertRaises(FileExistsError):
            endpoint.publish(self.host, self.target.name, blocks())
        self.assertEqual(self.target.read_bytes(), b'other')
        self.assertEqual([self.target], list(self.host.iterdir()))
        with self.assertRaises(tx.TransferError):
            endpoint.publish(self.host, "../escape", [b'no'])
        link = self.host / 'alias'
        link.symlink_to(self.root)
        with self.assertRaises(OSError):
            endpoint.publish(self.host, "alias/escape", [b'no'])
        self.assertFalse((self.root / 'escape').exists())

    def test_truncated(self):
        args = dict(root=str(self.host), relative=self.target.name, digest=tx.digest(self.data))
        self.assertIn("error", endpoint.receive(args, self.data[:-1]))
        self.assertFalse(self.target.exists())
        with self.assertRaises(tx.TransferError):
            tx.upload_data(self.local, 1)
        bad = self.root / 'credentials.json'
        bad.write_bytes(b'test')
        with self.assertRaises(tx.TransferError):
            tx.upload_data(bad, 100)

    def test_upload_names(self):
        for name in ('id_dsa', '.netrc', '.npmrc', '.pypirc', '.hidden', 'key.pem'):
            source = self.root / name
            source.write_bytes(b'data')
            with self.assertRaises(tx.TransferError, msg=name):
                tx.upload_data(source, 100)
        for name in ('auth.js', 'env.json', 'token.md'):
            source = self.root / name
            source.write_bytes(b'data')
            self.assertEqual(tx.upload_data(source, 100), b'data')
        token = 'ecd3bf6e021c4cf19c2aad13dd0a3b68'
        for blocked in (
            '/Users/alice/.config/gh/hosts.yml',
            '/Users/alice/.codex/sessions/2026/a.jsonl',
            '/Users/alice/.ssh/config',
            '/Users/alice/.aws/config',
            '/Users/alice/.hidden/foo.txt',
            f'/Users/alice/.herdr-studio.studio-{token}',
            f'/Users/alice/.secret.studio-{token}/notes.md',
            '/Users/alice/.myproj.studio-abc/notes.md',
        ):
            self.assertTrue(tx.private_absolute_path(blocked), blocked)
        for allowed in (
            f'/Users/alice/work/.herdr-studio.studio-{token}/notes.md',
            f'/Users/alice/work/.myproj.studio-{token}/notes.md',
            f'/Users/alice/work/.myproj.studio-{token}/.cache/tmp/data.bin',
            f'/Users/alice/work/.myproj.studio-{token}/.github/workflows/ci.yml',
        ):
            self.assertFalse(tx.private_absolute_path(allowed), allowed)
        for rel in ('.config/gh/hosts.yml', '.codex/sessions/2026/a.jsonl', '.hidden-dir/foo.txt'):
            secret_file = self.root / rel
            secret_file.parent.mkdir(parents=True, exist_ok=True)
            secret_file.write_bytes(b'data')
            with self.assertRaises(tx.TransferError, msg=rel):
                tx.upload_data(secret_file, 100)
        wt_file = self.root / f'.myproj.studio-{token}' / 'ok.txt'
        wt_file.parent.mkdir(parents=True, exist_ok=True)
        wt_file.write_bytes(b'ok')
        self.assertEqual(tx.upload_data(wt_file, 100), b'ok')

    def test_native(self):
        run = subprocess.run
        def local(argv, **kw):
            self.assertEqual(argv[1:4], ['exec', '--on', 'test-machine'])
            return run(argv[argv.index('--') + 1:], **kw)
        with patch.object(tx.subprocess, 'run', local):
            for op in ['upload', 'download']:
                self.run_op(op, {'on': 'test-machine'})
            self.assertEqual(self.data, self.output.read_bytes())
            with self.assertRaises(tx.TransferError):
                self.run_op('upload', {'on': 'test-machine'})
        self.output.unlink()
        with patch.object(tx.subprocess, 'run', return_value=SimpleNamespace(returncode=0, stdout=b'bad')):
            with self.assertRaises(tx.TransferError):
                self.run_op('download', {'on': 'test-machine'})
        self.assertFalse(self.output.exists())
        with self.assertRaises(tx.TransferError):
            tx.transfer('download', str(self.host / 'credentials.json'), str(self.output), {'on': 'test-machine'})
        with self.assertRaises(tx.TransferError):
            tx.transfer('upload', str(self.local), str(self.host / '.env'), {'on': 'test-machine'})
        with self.assertRaises(tx.TransferError):
            self.run_op('download', {'on': '--bad'})
        args = json.dumps(dict(root=str(self.host), relative='big.bin', digest='x', limit=8))
        proc = subprocess.run([sys.executable, 'mods/studio/transfer_io.py', args], input=b'123456789', capture_output=True)
        self.assertIn('超过传输上限', json.loads(proc.stdout.decode('utf-8'))['error'])
        link_parent = self.root / 'link-parent'
        link_parent.symlink_to(self.host)
        tx.transfer('copy', str(self.local), str(link_parent / 'via-link.bin'), {})
        self.assertTrue((self.host / 'via-link.bin').is_file())
        # Symlinked root must be rejected by destination() / receive().
        args_link = dict(root=str(link_parent), relative='via-root-link.bin', digest=tx.digest(b'ok'))
        self.assertIn('error', endpoint.receive(args_link, b'ok'))
        self.assertFalse((self.host / 'via-root-link.bin').exists())
        with self.assertRaises(OSError):
            endpoint.publish(link_parent, 'via-root-link.bin', [b'ok'])
        # receive() catches TransferError (invalid relative path or unsupported hard link).
        bad_rel = dict(root=str(self.host), relative='../escape', digest=tx.digest(b'no'))
        self.assertIn('error', endpoint.receive(bad_rel, b'no'))
        with patch.object(endpoint.os, 'link', side_effect=OSError(endpoint.errno.ENOTSUP, 'unsupported')):
            res = endpoint.receive(dict(root=str(self.host), relative='nolink.bin', digest=tx.digest(b'x')), b'x')
            self.assertIn('硬链接', res['error'])
        with self.assertRaises(tx.TransferError):
            tx.transfer('download', '/Users/alice/.ssh/config', str(self.output), {'on': 'test-machine'})

    def test_mirror(self):
        (self.root / '.ferret').mkdir()
        bridge = StubBridge(self.root, 'test', self.root, self.host, sandbox='workspace-write')
        def context():
            return dict(id='test', localRoot=str(self.root), binding=bridge.binding)
        with patch.dict(os.environ, bridge.env()):
            self.run_op('upload', context())
            self.assertEqual(self.data, self.target.read_bytes())
            with self.assertRaises(tx.TransferError):
                self.run_op('upload', context())
            with self.assertRaises(tx.TransferError):
                tx.transfer('upload', str(self.local), str(self.root / 'escape'), context())
            stale = context()
            bridge.state['sandbox'] = 'read-only'
            bridge.save()
            with self.assertRaises(tx.TransferError):
                self.run_op('download', stale)
            with self.assertRaises(tx.TransferError):
                self.run_op('upload', context())
            self.run_op('download', context())
            self.assertEqual(self.data, self.output.read_bytes())
            with self.assertRaises(FileExistsError):
                self.run_op('download', context())
            self.assertIn('studio_upload', (self.root / '.ferret/audit.log').read_text())


if __name__ == '__main__':
    unittest.main()
