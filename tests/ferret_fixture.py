"""Local-only Ferret adapter for CI. Installed builds are also tested when present."""
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace

def sandbox(level, action, name, root):
    if action == 'write' and level == 'read-only':
        raise PermissionError(name)


def audit(root, action, record):
    with (root/'.ferret/audit.log').open('a') as log:
        log.write(json.dumps(dict(tool=action, **record))+'\n')


def stat_many(ws, paths, *, regular_only):
    assert regular_only
    result = {}
    for rel in paths:
        file = Path(ws.remote_path)/rel
        info = file.stat()
        result[rel] = dict(type='file', size=info.st_size, mtimeNs=info.st_mtime_ns)
    return result


def fetch(ws, rel, limit, *, expected, regular_only):
    assert stat_many(ws, [rel], regular_only=regular_only)[rel] == expected
    data = (Path(ws.remote_path)/rel).read_bytes()
    assert len(data) <= limit
    return data


def unexpected(*args, **kwargs):
    raise AssertionError('Unexpected Ferret call in isolated test')


def setup():
    installed = Path('/Applications/Ferret.app/Contents/Resources/remote_mcp').is_dir()
    if installed and not os.environ.get('STUDIO_STUB'):
        return
    binding = SimpleNamespace(check_sandbox=sandbox, append_audit=audit,
                              normalize_remote_path=lambda name: name)
    ops = SimpleNamespace(stat_many=stat_many, fetch_blob=fetch, _request=unexpected,
                          ssh_pool=SimpleNamespace(run_remote_python=unexpected))
    sys.modules['remote_mcp'] = SimpleNamespace(binding=binding, remote_ops=ops,
                                                remote_helper=SimpleNamespace(handle=unexpected))
    sys.modules['preview_mcp.safety'] = SimpleNamespace(check_sensitive=lambda p: None,
                                                       max_file_bytes=lambda p: 1048576)
