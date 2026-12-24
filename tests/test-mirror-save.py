import os
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path('mods/studio').resolve()))
sys.path.insert(0, str(Path('tests').resolve()))
import mirror as m
from ferret_fixture import StubBridge

Path('.cache').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir=Path('.cache').resolve()) as work:
    root = Path(work) / 'sandbox'
    root.mkdir()
    m.CACHE = Path(work) / 'cache'
    path = root / '测试.md'
    (Path(work) / '.ferret').mkdir()
    path.write_bytes(b'old')
    path.chmod(0o640)
    bridge = StubBridge(work, 'test', work, root, sandbox='workspace-write')
    with patch.dict(os.environ, bridge.env()):
        def call(op, d='', file=path):
            return m.request(op, work, str(file), 'test', bridge.binding, str(d))

        def save(before, after):
            d = Path(call('stage')['directory'])
            (d / 'original').write_bytes(before)
            (d / 'modified').write_bytes(after)
            try:
                return call('save', d)
            finally:
                assert not d.exists()

        for name in ('token.json', '.netrc', 'id_dsa'):
            try:
                call('stage', file=root / name)
            except m.PreviewError:
                pass
            else:
                raise AssertionError(name)
        assert save(b'old', '新的内容'.encode())['saved']
        assert path.read_text() == '新的内容' and path.stat().st_mode & 0o777 == 0o640
        assert Path(call('get')['file']).read_text() == '新的内容'
        path.write_bytes(b'xyz')
        assert 'error' in save(b'old', b'overwrite') and path.read_bytes() == b'xyz'
        bridge.state['race'] = True
        bridge.save()
        assert 'error' in save(b'xyz', b'overwrite')
        assert path.read_bytes() == b'abc'
        bridge.state['race'] = False
        bridge.save()
        for target in [root / '.hidden', root.parent / 'any']:
            try:
                call('stage', file=target)
            except m.PreviewError:
                pass
            else:
                raise AssertionError
        bridge.state['sandbox'] = 'read-only'
        bridge.save()
        try:
            call('stage')
        except m.PreviewError:
            pass
        else:
            raise AssertionError
        # Missing bridge degrades detect cleanly without crashing.
        with patch.dict(os.environ, {'FERRET_MIRROR_BRIDGE': str(Path(work) / 'missing.py')}):
            assert m.request('detect', work) == {}
        print('Mirror bridge write/read, mode, stale content, racing write, scope, read-only and missing bridge passed')
