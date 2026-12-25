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
        # get/list/refresh must not trigger an extra detect subprocess.
        detect_calls = []
        real_call_json = m.ferret_bridge.call_json
        def spy_call_json(op, *args, **kwargs):
            if op == 'detect':
                detect_calls.append(op)
            return real_call_json(op, *args, **kwargs)
        with patch.object(m.ferret_bridge, 'call_json', spy_call_json):
            first_snap = Path(call('get')['file'])
            assert first_snap.read_text() == '新的内容'
            st_before = first_snap.stat()
            second_snap = Path(call('get')['file'])
            st_after = second_snap.stat()
            assert second_snap == first_snap
            assert st_after.st_mtime_ns == st_before.st_mtime_ns
            assert st_after.st_ctime_ns == st_before.st_ctime_ns
            assert m._seen_marker(first_snap).is_file()
            assert Path(call('refresh')['file']).read_text() == '新的内容'
            assert 'f测试.md' in call('list', file=root)['entries']
            assert detect_calls == [], f'unexpected detect calls: {detect_calls}'
        # Cleanup uses max(file.mtime, seen.mtime) and removes expired snapshot + .seen pair.
        old_time = first_snap.stat().st_mtime - 90000
        kept_dir = m.CACHE / 'kept-key'
        kept_dir.mkdir()
        kept_file = kept_dir / 'v1.md'
        kept_file.write_text('keep')
        os.utime(kept_file, (old_time, old_time))
        m._seen_marker(kept_file).touch()
        exp_dir = m.CACHE / 'exp-key'
        exp_dir.mkdir()
        exp_file = exp_dir / 'v1.md'
        exp_file.write_text('old')
        exp_seen = m._seen_marker(exp_file)
        exp_seen.touch()
        os.utime(exp_file, (old_time, old_time))
        os.utime(exp_seen, (old_time, old_time))
        (m.CACHE / '.cleanup').unlink(missing_ok=True)
        m._maybe_cleanup_cache(first_snap.parent, first_snap)
        assert kept_file.exists() and m._seen_marker(kept_file).exists()
        assert not exp_file.exists() and not exp_seen.exists() and not exp_dir.exists()
        # check_path policy for .github/.cache, worktree dirs, and hidden ancestors.
        for ok_rel in ('.github/workflows/ci.yml', '.cache/tmp/data.md'):
            m.check_path(str(root / ok_rel), str(root))
            m.check_path(str(root / ok_rel))
        m.check_path('/Users/a/.myproj.studio-ecd3bf6e021c4cf19c2aad13dd0a3b68/notes.md')
        for bad_path in (
            str(root / '.config/gh/hosts.yml'),
            str(root / '.codex/sessions/2026/a.jsonl'),
            str(root / '.hidden/foo.md'),
            str(root / '.github'),
            '/Users/a/.secret.studio-ecd3bf6e021c4cf19c2aad13dd0a3b68/notes.md',
        ):
            args_list = ((bad_path, str(root)), (bad_path,)) if bad_path.startswith(str(root)) else ((bad_path,),)
            for arg in args_list:
                try:
                    m.check_path(*arg)
                except m.PreviewError:
                    pass
                else:
                    raise AssertionError(arg)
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
