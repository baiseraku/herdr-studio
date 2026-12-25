"""Run on the repository host. Only Studio-owned checkouts can be reclaimed."""
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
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


@contextmanager
def marker_lock(marker, wait=0.0):
    lock_path = marker.parent / 'herdr-studio.lock'
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    deadline = time.monotonic() + wait
    try:
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if wait <= 0 or time.monotonic() >= deadline:
                    raise
                time.sleep(0.05)
        yield
    finally:
        try:
            fcntl.flock(fd, fcntl.LOCK_UN)
        except OSError:
            pass
        os.close(fd)


def write_json_atomic(path, payload):
    data = json.dumps(payload).encode('utf-8')
    tmp = path.parent / ('.herdr-studio-' + uuid.uuid4().hex + '.tmp')
    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _folder_empty(folder):
    if not os.path.lexists(folder) or os.path.islink(folder) or not os.path.isdir(folder):
        return False
    try:
        with os.scandir(folder) as entries:
            return next(entries, None) is None
    except OSError:
        return False


def _safe_to_remove_new_worktree(common, folder):
    if not os.path.lexists(folder) or os.path.islink(folder) or not os.path.isdir(folder):
        return False
    try:
        marker = metadata(common, folder)
        return not (marker.parent/'locked').exists() and is_clean_worktree(marker, folder)
    except BaseException:
        return False


def _branch_checked_out(root, ref):
    rows = git(root, 'worktree', 'list', '--porcelain', '-z').split('\0\0')
    return any(f'branch {ref}' in row.split('\0') for row in rows if row)


def _cleanup_new_branch(root, branch_name, target_oid):
    """Verify ownership/target OID before deleting a newly created branch.
    Returns True if the branch still exists and was retained.
    """
    ref = 'refs/heads/' + branch_name
    try:
        current_oid = oid(root, ref)
    except BaseException:
        return True
    if not current_oid:
        return False
    if not target_oid or current_oid != target_oid:
        return True
    try:
        if _branch_checked_out(root, ref):
            return True
        git(root, 'branch', '-d', '--', branch_name)
    except BaseException:
        return True
    try:
        return bool(oid(root, ref))
    except BaseException:
        return True


def cleanup_new_worktree(root, common, folder, *, added=False, branch_name=None, target_oid=None):
    """Safely clean up a freshly created worktree and/or branch on setup failure.
    Returns a dict of retained resources ({'folder': ..., 'branch': ...}); empty dict is falsy.
    """
    retained = {}
    if os.path.lexists(folder):
        if not added:
            if _folder_empty(folder):
                try:
                    folder.rmdir()
                except OSError:
                    retained['folder'] = str(folder)
            else:
                retained['folder'] = str(folder)
        elif not _safe_to_remove_new_worktree(common, folder):
            retained['folder'] = str(folder)
        else:
            try:
                git(root, 'worktree', 'remove', '--', str(folder))
            except BaseException:
                retained['folder'] = str(folder)
            else:
                if os.path.lexists(folder):
                    retained['folder'] = str(folder)
    if branch_name and _cleanup_new_branch(root, branch_name, target_oid):
        retained['branch'] = branch_name
    return retained


def valid_marker(saved, root, folder, branch_name):
    if not isinstance(saved, dict):
        return False
    token = saved.get('id')
    if not isinstance(token, str) or not re.fullmatch('[0-9a-f]{32}', token):
        return False
    if directory(root, token) != folder:
        return False
    if saved.get('root') != str(root) or saved.get('folder') != str(folder):
        return False
    if saved.get('branch') != branch_name:
        return False
    lease = saved.get('lease')
    if not isinstance(lease, str) or not lease:
        return False
    base, before = saved.get('base'), saved.get('before')
    if base is not None and not isinstance(base, str):
        return False
    if before is not None and not isinstance(before, str):
        return False
    return True


def is_clean_worktree(marker, folder):
    if any((marker.parent/name).exists() for name in (
            'index.lock', 'rebase-apply', 'rebase-merge', 'MERGE_HEAD', 'CHERRY_PICK_HEAD',
            'REVERT_HEAD', 'BISECT_LOG', 'sequencer', 'config.worktree')):
        return False
    # Git status can hide local changes to assume-unchanged or sparse files.
    flags = git(folder, 'ls-files', '-v', '-z')
    if any(item and not item.startswith('H ') for item in flags.split('\0')):
        return False
    if in_use(folder) or git(folder, 'status', '--porcelain=v1', '-z', '--ignored=matching',
                             '--untracked-files=normal', '--ignore-submodules=none'):
        return False
    return True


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
        # Validate the live Git registration; re-adopt if a valid Studio marker exists.
        if folder != root:
            marker = metadata(common, folder)
            require(not (marker.parent/'locked').exists())
            if os.path.lexists(marker):
                require(not marker.is_symlink())
                return existing(root, common, dict(
                    op='resume', adopt=dict(folder=str(folder), branch=name), oid=target))
        return {'folder': str(folder)}
    require(current != ref and not request.get('job'))
    # Track the integration branch, even when launching from a feature branch.
    # Allow starting main/master when another branch is checked out in root.
    base = next((r for r in ('refs/heads/main', 'refs/heads/master') if oid(root, r)), branch(root))
    if not base or base == ref:
        base = None
    before = oid(root, base) if base else None
    if base and not before:
        base = None
    token = uuid.uuid4().hex
    folder = directory(root, token)
    args = ['--', str(folder), name]
    if row.get('create') or remote:
        args = ['--track' if remote else '--no-track', '-b', name, '--', str(folder),
                source if remote else start]
    record = dict(id=token, root=str(root), folder=str(folder), branch=name, base=base,
                  before=before, lease=uuid.uuid4().hex)
    created_branch = bool(row.get('create') or remote)
    # Reserve the directory. Never use an existing empty folder or a symlink.
    folder.mkdir(mode=0o700)
    added = False
    try:
        git(root, 'worktree', 'add', *args)
        added = True
        marker = metadata(common, folder)
        require(branch(folder) == ref and oid(folder, 'HEAD') == target)
        write_json_atomic(marker, record)
    except BaseException as exc:
        retained = cleanup_new_worktree(
            root, common, folder,
            added=added,
            branch_name=name if created_branch else None,
            target_oid=target if created_branch else None,
        )
        if retained and isinstance(exc, Exception):
            notes = []
            if 'folder' in retained:
                notes.append(f"已保留目录：{retained['folder']}")
            if 'branch' in retained:
                notes.append(f"已保留分支：{retained['branch']}")
            detail = '，'.join(notes)
            if isinstance(exc, BranchError):
                raise BranchError(f'{exc}（{detail}）') from exc
            raise BranchError(f'初始化分支目录失败，{detail}') from exc
        raise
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
    op = request['op']
    adopt = request.get('adopt')
    if adopt:
        require(op == 'resume' and primary(root) == root)
        folder = Path(adopt['folder'])
    else:
        job = request['job']
        folder = directory(root, job['id'])
        require(str(folder) == job['folder'] and str(root) == job['root'] and primary(root) == root)
    if op in ('collect', 'abandon') and not os.path.lexists(folder):
        return {'gone': True}
    marker = metadata(common, folder)
    require(not marker.is_symlink())
    wait = 2.0 if op in ('resume', 'abandon') else 0.0
    with marker_lock(marker, wait=wait):
        require(marker.is_file() and not marker.is_symlink())
        saved = json.loads(marker.read_text(encoding='utf-8'))
        if adopt:
            require(valid_marker(saved, root, folder, adopt['branch']))
            job = saved
        else:
            require(saved == job)
        ref = 'refs/heads/'+job['branch']
        require(branch(folder) == ref and not (marker.parent/'locked').exists())
        head = oid(folder, 'HEAD')
        if op == 'resume':
            require(head and head == request['oid'])
            # Invalidate queued cleanup while allowing other conversations to stay open.
            updated = dict(job, lease=uuid.uuid4().hex)
            write_json_atomic(marker, updated)
            return {'job': updated}
        if op == 'abandon':
            if not is_clean_worktree(marker, folder):
                return {}
            require(branch(folder) == ref and oid(folder, 'HEAD') == head)
            git(root, 'worktree', 'remove', '--', str(folder))
            return {'gone': True}
        require(op == 'collect')
        if not job.get('base') or not job.get('before'):
            return {'head': head, 'base': None}
        base = oid(root, job['base'])
        before = job['before']
        if not head or not base or base == before or head == before:
            return {'head': head, 'base': base}
        if not ancestor(root, before, base) or not ancestor(root, head, base) or ancestor(root, head, before):
            return {'head': head, 'base': base}
        if not is_clean_worktree(marker, folder):
            return {'head': head, 'base': base}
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
