"""Run file transfer endpoints against temporary folders, without a remote host."""
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path('mods/studio').resolve()))
import transfer as tx
import transfer_io as endpoint

import ferret_fixture
ferret_fixture.setup()
import mirror
from remote_mcp import remote_helper


class Transfers(unittest.TestCase):
    def setUp(self):
        Path('.cache').mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=Path('.cache').resolve())
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.local = self.root/'测试 file.bin'
        self.data = bytes(range(256))*100
        self.local.write_bytes(self.data)
        self.host = self.root/'host'
        self.host.mkdir()
        self.target = self.host/self.local.name
        self.output = self.root/'另存.dat'

    def run_op(self, op, context):
        src, dst = (self.target,self.output) if op=='download' else (self.local,self.target)
        tx.transfer(op,str(src),str(dst),context)

    def test_copy(self):
        self.run_op('copy',{})
        self.assertEqual(self.data,self.target.read_bytes())
        self.local.write_bytes(b'changed')
        with self.assertRaises(FileExistsError):
            self.run_op('copy',{})
        self.assertEqual(self.data,self.target.read_bytes())
        self.assertEqual([self.target], list(self.host.iterdir()))
        self.local.unlink()
        self.local.symlink_to(self.target)
        with self.assertRaises(tx.TransferError):
            self.run_op('copy',{})
        with self.assertRaises(tx.TransferError):
            tx.transfer('copy',str(self.host),str(self.output),{})

    def test_racing_write(self):
        def blocks():
            yield b'incomplete'
            self.target.write_bytes(b'other')
        with self.assertRaises(FileExistsError):
            endpoint.publish(self.host,self.target.name,blocks())
        self.assertEqual(self.target.read_bytes(),b'other')
        self.assertEqual([self.target], list(self.host.iterdir()))
        with self.assertRaises(tx.TransferError):
            endpoint.publish(self.host,"../escape",[b'no'])
        link=self.host/'alias'
        link.symlink_to(self.root)
        with self.assertRaises(OSError):
            endpoint.publish(self.host,"alias/escape",[b'no'])
        self.assertFalse((self.root/'escape').exists())

    def test_truncated(self):
        args=dict(root=str(self.host),relative=self.target.name,digest=tx.digest(self.data))
        self.assertIn("error",endpoint.receive(args,self.data[:-1]))
        self.assertFalse(self.target.exists())
        with self.assertRaises(tx.TransferError):
            tx.upload_data(self.local,1)
        bad=self.root/'credentials.json'
        bad.write_bytes(b'test')
        with self.assertRaises(tx.TransferError):
            tx.upload_data(bad,100)

    def test_upload_names(self):
        for name in ('id_dsa','.netrc','.npmrc','.pypirc','.hidden','key.pem'):
            source=self.root/name
            source.write_bytes(b'data')
            with self.assertRaises(tx.TransferError, msg=name):
                tx.upload_data(source,100)
        for name in ('auth.js','env.json','token.md'):
            source=self.root/name
            source.write_bytes(b'data')
            self.assertEqual(tx.upload_data(source,100),b'data')

    def test_native(self):
        run=subprocess.run
        def local(argv,**kw):
            self.assertEqual(argv[1:4],['exec','--on','test-machine'])
            return run(argv[argv.index('--')+1:],**kw)
        with patch.object(tx.subprocess,'run',local):
            for op in ['upload','download']:
                self.run_op(op,{'on':'test-machine'})
            self.assertEqual(self.data,self.output.read_bytes())
            with self.assertRaises(tx.TransferError):
                self.run_op('upload',{'on':'test-machine'})
        self.output.unlink()
        with patch.object(tx.subprocess,'run',return_value=SimpleNamespace(returncode=0,stdout=b'bad')):
            with self.assertRaises(tx.TransferError):
                self.run_op('download',{'on':'test-machine'})
        self.assertFalse(self.output.exists())
        with self.assertRaises(tx.TransferError):
            tx.transfer('download',str(self.host/'credentials.json'),str(self.output),{'on':'test-machine'})
        with self.assertRaises(tx.TransferError):
            tx.transfer('upload',str(self.local),str(self.host/'.env'),{'on':'test-machine'})
        with self.assertRaises(tx.TransferError):
            self.run_op('download',{'on':'--bad'})
        # Remote endpoint rejects oversized stdin stream before calling receive().
        args=json.dumps(dict(root=str(self.host),relative='big.bin',digest='x',limit=8))
        proc=subprocess.run([sys.executable,'mods/studio/transfer_io.py',args],input=b'123456789',capture_output=True)
        self.assertIn('超过传输上限',json.loads(proc.stdout.decode('utf-8'))['error'])
        # Symlink parent directory (like macOS /tmp -> /private/tmp) succeeds on copy.
        link_parent=self.root/'link-parent'
        link_parent.symlink_to(self.host)
        tx.transfer('copy',str(self.local),str(link_parent/'via-link.bin'),{})
        self.assertTrue((self.host/'via-link.bin').is_file())

    def test_mirror(self):
        (self.root/'.ferret').mkdir()
        ws=SimpleNamespace(id='test',probe_host='test-only',remote_path=str(self.host),
                           sandbox='workspace-write',mirror_dir=self.root)
        def context():
            return dict(id=ws.id,localRoot=str(self.root),binding=mirror.remote_save.identity(ws))
        def send(host,program,action,args,stdin_bytes,timeout,retryable):
            self.assertEqual(host,'test-only')
            self.assertFalse(retryable)
            frame=json.dumps(dict(action=action,args=args)).encode()+b'\n'
            return subprocess.check_output([sys.executable,'-I','-B','-c',program],input=frame+stdin_bytes)
        def transport(host,program,action,args,**kw):
            self.assertEqual(host,'test-only')
            return remote_helper.handle(action,args,io.BytesIO())
        with patch.object(mirror,'registered',return_value=ws), \
             patch.object(mirror.remote_ops,'_request',transport), \
             patch.object(mirror.remote_ops.ssh_pool,'run_remote_python',send):
            self.run_op('upload',context())
            self.assertEqual(self.data,self.target.read_bytes())
            with self.assertRaises(tx.TransferError):
                self.run_op('upload',context())
            with self.assertRaises(mirror.PreviewError):
                tx.transfer('upload',str(self.local),str(self.root/'escape'),context())
            stale=context()
            ws.sandbox='read-only'
            with self.assertRaises(tx.TransferError):
                self.run_op('download',stale)
            with self.assertRaises(PermissionError):
                self.run_op('upload',context())
            self.run_op('download',context())
            self.assertEqual(self.data,self.output.read_bytes())
            with self.assertRaises(FileExistsError):
                self.run_op('download',context())
            self.assertIn('studio_upload',(self.root/'.ferret/audit.log').read_text())


if __name__=='__main__':
    unittest.main()
