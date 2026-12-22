import sys,tempfile,os,io,json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0,str(Path('mods/studio').resolve()))
import mirror as m
from remote_mcp import remote_helper as helper
import commit_text
def run(host,program,action,args,stdin_bytes,timeout,retryable):
    assert host=='local-test-only' and not retryable
    if race:
        stamp=path.stat().st_mtime_ns
        path.write_bytes(b'abc')
        os.utime(path,ns=(stamp,stamp))
    return json.dumps(commit_text.commit(args,stdin_bytes))
def transport(host,program,action,args,**kw):
    assert host=='local-test-only'
    return helper.handle(action,args,io.BytesIO(kw.get('data',b'')))
Path('.cache').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=Path('.cache').resolve()) as work:
    root=Path(work)/'sandbox'
    root.mkdir()
    m.CACHE=Path(work)/'cache'
    path=root/'测试.md'
    ws=SimpleNamespace(id='test',probe_host='local-test-only',remote_path=str(root),sandbox='workspace-write',mirror_dir=Path(work))
    (Path(work)/'.ferret').mkdir()
    path.write_bytes(b'old')
    path.chmod(0o640)
    race=False
    with patch.object(m,'registered',return_value=ws),patch.object(m.remote_ops,'_request',transport), patch.object(m.remote_ops.ssh_pool,'run_remote_python',run):
        def call(op,d='',file=path):
            return m.request(op,work,str(file),ws.id,m.remote_save.identity(ws),str(d))
        def save(before,after):
            d=Path(call('stage')['directory'])
            (d/'original').write_bytes(before)
            (d/'modified').write_bytes(after)
            try: return call('save',d)
            finally: assert not d.exists()
        def confirm(when):
            records=json.dumps([[when,path.name,[105,0]],[when,'token.json',[120,1]]])
            return m.request('confirm',work,records,ws.id,m.remote_save.identity(ws))['confirmed']
        # Hidden temporary directories are normally excluded by the follow filter.
        with patch.object(m,'safe_name',lambda p:p.name==path.name):
            assert confirm(0)[0][1]==str(path)
            assert not confirm(path.stat().st_mtime_ns//1000000+1000)
        assert save(b'old','新的内容'.encode())['saved']
        assert path.read_text()=='新的内容' and path.stat().st_mode&0o777==0o640
        assert Path(call('get')['file']).read_text()=='新的内容'
        path.write_bytes(b'xyz')
        assert 'error' in save(b'old',b'overwrite') and path.read_bytes()==b'xyz'
        race=True
        try: save(b'xyz',b'overwrite')
        except ValueError: pass
        else: raise AssertionError
        assert path.read_bytes()==b'abc'
        for target in [root/'.hidden',root.parent/'any']:
            try: call('stage',file=target)
            except m.PreviewError: pass
            else: raise AssertionError
        ws.sandbox='read-only'
        try: call('stage')
        except m.PreviewError: pass
        else: raise AssertionError
        print('Ferret helper write/read, mode, stale content, racing write, scope, read-only and cleanup passed')
