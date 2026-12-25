"""Run on the repository host. Only Studio-owned checkouts can be reclaimed."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid


class BranchError(Exception):
    pass


def require(ok, message='仓库或分支已变化，请刷新后重试'):
    if not ok:
        raise BranchError(message)


def git(folder, *args, optional=False):
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_OPTIONAL_LOCKS='0', GIT_TERMINAL_PROMPT='0', LC_ALL='C')
    result = subprocess.run(['git', '--no-pager', '-c', 'core.fsmonitor=false', *args],
                            cwd=folder, env=env, stdin=subprocess.DEVNULL, timeout=90,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if optional and result.returncode == 1:
        return None
    if result.returncode:
        if args[0] == 'check-ref-format':
            raise BranchError('分支名无效')
        if b'already' in result.stderr:
            raise BranchError('分支已存在或正在使用，请刷新后重试')
        raise BranchError('Git 操作失败，请检查目录、权限和分支状态')
    return result.stdout.decode().rstrip('\n')


def oid(folder, ref):
    return git(folder, 'rev-parse', '--verify', '--quiet', ref+'^{commit}', optional=True)


def branch(folder):
    return git(folder, 'symbolic-ref', '--quiet', 'HEAD', optional=True)


def ancestor(folder, a, b):
    # Only exit 1 means "not an ancestor". Other errors must stop collection.
    return git(folder, 'merge-base', '--is-ancestor', a, b, optional=True) is not None


def repository(folder):
    require(folder.is_absolute() and folder.resolve() == folder and '\n' not in str(folder))
    for parent in (folder, *folder.parents):
        require(not any((parent/'.ferret'/name).exists() for name in ('binding.json', 'meta.json')),
                '请在仓库所在机器上启动分支对话')
    require(git(folder, 'rev-parse', '--show-toplevel') == str(folder))
    return Path(git(folder, 'rev-parse', '--path-format=absolute', '--git-common-dir'))


def primary(folder):
    rows = git(folder, 'worktree', 'list', '--porcelain', '-z').split('\0\0')
    require(rows[0].startswith('worktree ') and 'bare' not in rows[0].split('\0'))
    root = Path(rows[0].split('\0')[0][9:])
    require(root != Path('/') and root.is_dir())
    return root


def directory(root, token):
    require(re.fullmatch('[0-9a-f]{32}', token))
    return root.parent / ('.'+root.name+'.studio-'+token)


def metadata(common, folder):
    require(repository(folder) == common)
    admin = Path(git(folder, 'rev-parse', '--absolute-git-dir'))
    require(admin.resolve() == admin and admin.parent == common/'worktrees')
    require((admin/'gitdir').read_text().rstrip('\n') == str(folder/'.git'))
    return admin/'herdr-studio.json'


def prepare(cwd, common, request):
    current = branch(cwd)
    start = oid(cwd, 'HEAD')
    require(start, '请先完成首次提交')
    require((current or start) == request['head'] and start == request['commit'])
    require(git(cwd, 'rev-parse', '--absolute-git-dir') == request['gitDir'])
    row = request['row']
    remote = row.get('remote')
    name = row['name'].partition('/')[2] if remote else row['name']
    require(name and name != 'HEAD' and not name.startswith('-') and '@{' not in name
            and git(cwd, 'check-ref-format', '--branch', name) == name, '分支名无效')
    ref = 'refs/heads/'+name
    require(not (remote and row.get('create')))
    target = start
    if not row.get('create'):
        source = 'refs/remotes/'+row['name'] if remote else ref
        target = oid(cwd, source)
        require(target and source == row['ref'] and target == row['oid']
                and not git(cwd, 'symbolic-ref', '-q', source, optional=True))
    if row.get('create') or remote:
        require(not oid(cwd, ref), '已有同名分支')
    root = primary(cwd)
    require(repository(root) == common)
    if row.get('current') or row.get('occupied'):
        require(not remote and not row.get('create'))
        folder = cwd if row.get('current') else Path(row['checkout'])
        require(repository(folder) == common and branch(folder) == ref and oid(folder, 'HEAD') == target)
        if request.get('job'):
            job = request['job']
            require(job['folder'] == str(folder) and job['branch'] == name)
            return existing(root, common, dict(op='resume', job=job, oid=target))
        # Validate the live Git registration without taking ownership of it.
        if folder != root:
            marker = metadata(common, folder)
            require(not marker.exists() and not (marker.parent/'locked').exists())
        return {'folder': str(folder)}
    require(current != ref and not request.get('job'))
    # Track the integration branch, even when launching from a feature branch.
    base = next((r for r in ('refs/heads/main', 'refs/heads/master') if oid(root, r)), branch(root))
    require(base and base != ref, '请选择一个开发分支')
    token = uuid.uuid4().hex
    folder = directory(root, token)
    args = ['--', str(folder), name]
    if row.get('create') or remote:
        args = ['--track' if remote else '--no-track', '-b', name, '--', str(folder),
                source if remote else start]
    record = dict(id=token, root=str(root), folder=str(folder), branch=name, base=base,
                  before=oid(root, base), lease=uuid.uuid4().hex)
    require(record['before'])
    # Reserve the directory. Never use an existing empty folder or a symlink.
    folder.mkdir(mode=0o700)
    try:
        git(root, 'worktree', 'add', *args)
    except BaseException:
        try:
            folder.rmdir()  # empty only
        except OSError:
            pass
        raise
    marker = metadata(common, folder)
    require(branch(folder) == ref and oid(folder, 'HEAD') == target)
    with marker.open('x') as f:
        json.dump(record, f)
    return {'job': record}


def in_use(folder):
    # Herdr checks its own terminals too. Cover external shells on both hosts.
    if sys.platform == 'darwin':
        result = subprocess.run(['/usr/sbin/lsof', '-nP', '-d', 'cwd', '-F0n'],
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=10)
        if result.returncode:
            return True
        names = [os.fsdecode(x[1:]) for x in result.stdout.split(b'\0') if x.startswith(b'n/')]
    elif Path('/proc').is_dir():
        names = []
        for entry in Path('/proc').glob('[0-9]*/cwd'):
            try:
                names.append(os.readlink(entry))
            except (FileNotFoundError, PermissionError):
                continue
    else:
        return True
    return any(p == str(folder) or p.startswith(str(folder)+'/') for p in names)


def existing(root, common, request):
    job = request['job']
    folder = directory(root, job['id'])
    require(str(folder) == job['folder'] and str(root) == job['root'] and primary(root) == root)
    if request['op'] == 'collect' and not os.path.lexists(folder):
        return {'gone': True}
    marker = metadata(common, folder)
    require(not marker.is_symlink())
    with marker.open('r+') as f:
        fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        require(json.load(f) == job)
        ref = 'refs/heads/'+job['branch']
        require(branch(folder) == ref and not (marker.parent/'locked').exists())
        head = oid(folder, 'HEAD')
        if request['op'] == 'resume':
            require(head and head == request['oid'])
            # Invalidate queued cleanup while allowing other conversations to stay open.
            job['lease'] = uuid.uuid4().hex
            f.seek(0)
            json.dump(job, f)
            f.truncate()
            return {'job': job}
        require(request['op'] == 'collect')
        base = oid(root, job['base'])
        before = job['before']
        if not head or not base or base == before or head == before:
            return {}
        if not ancestor(root, before, base) or not ancestor(root, head, base) or ancestor(root, head, before):
            return {}
        if any((marker.parent/name).exists() for name in (
                'index.lock', 'rebase-apply', 'rebase-merge', 'MERGE_HEAD', 'CHERRY_PICK_HEAD',
                'REVERT_HEAD', 'BISECT_LOG', 'sequencer', 'config.worktree')):
            return {}
        # Git status can hide local changes to assume-unchanged or sparse files.
        flags = git(folder, 'ls-files', '-v', '-z')
        if any(item and not item.startswith('H ') for item in flags.split('\0')):
            return {}
        if in_use(folder) or git(folder, 'status', '--porcelain=v1', '-z', '--ignored',
                                 '--untracked-files=all', '--ignore-submodules=none'):
            return {}
        require(branch(folder) == ref and oid(folder, 'HEAD') == head and oid(root, job['base']) == base)
        # No --force and no branch deletion. Git rechecks locks and dirtiness.
        git(root, 'worktree', 'remove', '--', str(folder))
        return {'gone': True}


def execute(data):
    cwd = Path.cwd()
    common = repository(cwd)
    if data['op'] == 'prepare':
        return prepare(cwd, common, data)
    return existing(cwd, common, data)


if __name__ == '__main__':
    try:
        reply = execute(json.loads(sys.argv[1]))
    except BranchError as error:
        reply = {'error': str(error)}
    except (KeyError, TypeError, ValueError, OSError, subprocess.SubprocessError):
        reply = {'error': '无法确认分支目录状态，请刷新后重试'}
    print(json.dumps(reply))
