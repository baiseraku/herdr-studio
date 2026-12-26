"""Read-only Git queries for Studio. Runs on the machine that owns the tree."""
import json
import os
from pathlib import Path
import re
import selectors
import stat
import subprocess
import sys
import time

# Studio prepends private_names.py when running this file on another host.
if 'private_path' not in globals():
    from private_names import private_path


class ReviewError(Exception):
    pass


def read_git(folder, args, timeout=8, allow_one=False, limit=4_000_000, errors='strict'):
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_TERMINAL_PROMPT='0', GIT_OPTIONAL_LOCKS='0', LC_ALL='C')
    cmd = ['git', '--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false',
           '-c', 'core.quotePath=false', '-c', 'diff.autoRefreshIndex=false',
           '-c', 'diff.suppressBlankEmpty=false', '-c', 'diff.submodule=short',
           '-c', 'log.showSignature=false', *args]
    # Stream stdout and abort immediately on overflow rather than filling /tmp.
    proc = subprocess.Popen(cmd, cwd=folder, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    sel = selectors.DefaultSelector()
    deadline = time.monotonic() + timeout
    out = bytearray()
    err = bytearray()
    try:
        os.set_blocking(proc.stdout.fileno(), False)
        os.set_blocking(proc.stderr.fileno(), False)
        sel.register(proc.stdout, selectors.EVENT_READ, out)
        sel.register(proc.stderr, selectors.EVENT_READ, err)
        while sel.get_map():
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                proc.kill()
                proc.wait()
                raise subprocess.TimeoutExpired(cmd, timeout)
            for key, _ in sel.select(remaining):
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    sel.unregister(key.fileobj)
                    continue
                buf = key.data
                if buf is out:
                    buf.extend(chunk)
                    if len(buf) > limit:
                        proc.kill()
                        proc.wait()
                        raise ReviewError('Git 输出过大，请在终端查看')
                elif len(buf) < 65536:
                    buf.extend(chunk[:65536 - len(buf)])
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            proc.kill()
            proc.wait()
            raise subprocess.TimeoutExpired(cmd, timeout)
        returncode = proc.wait(timeout=remaining)
    except BaseException:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        raise
    finally:
        sel.close()
        proc.stdout.close()
        proc.stderr.close()
    if returncode and not (allow_one and returncode == 1):
        raise ReviewError('Git 读取失败，文件或版本可能已变化')
    return bytes(out).decode('utf-8', errors)


def comparison(folder, group, sha):
    if group == 'work':
        args = ['diff']
    elif group == 'index':
        args = ['diff', '--cached']
    elif group == 'commit':
        if not re.fullmatch(r'[a-f0-9]{40}|[a-f0-9]{64}', sha):
            raise ReviewError('提交编号无效')
        parents = read_git(folder, ['rev-list', '--parents', '-n1', sha, '--']).split()
        if not parents or parents[0] != sha:
            raise ReviewError('找不到该提交')
        if len(parents) == 1:
            # rev-list drops parents at a shallow boundary. The original
            # commit header still distinguishes it from a true root.
            raw = read_git(folder, ['cat-file', 'commit', sha], errors='replace')
            if any(line.startswith('parent ') for line in raw.partition('\n\n')[0].splitlines()):
                raise ReviewError('浅克隆缺少父提交，无法比较此版本')
        # Merge commits use the first parent. A root commit has no parent.
        args = (['diff', parents[1], sha] if len(parents) > 1 else
                ['diff-tree', '--root', '-r', '--no-commit-id', sha])
    elif group == 'new':
        args = ['diff', '--no-index']
    else:
        raise ReviewError('未知比较范围')
    return args + ['--no-ext-diff', '--no-textconv', '--no-color', '--numstat', '-z']


def changed(folder, group, sha=''):
    args = comparison(folder, group, sha)
    fields = read_git(folder, args + ['--raw', '--find-renames', '--'], errors='replace').split('\0')
    files = {}
    i = 0
    while i < len(fields) and fields[i].startswith(':'):
        kind = fields[i].split()[-1][0]
        path = fields[i+1]
        i += 2
        old = None
        if kind in ('R','C'):
            old, path = path, fields[i]
            i += 1
        if files.get(path, {}).get('kind') != 'U':
            files[path] = dict(path=path, old=old, kind=kind, group=group)
    while i < len(fields) and fields[i]:
        plus, minus, path = fields[i].split('\t', 2)
        i += 1
        if not path:
            path = fields[i+1]
            i += 2
        if path in files and plus != '-' and files[path]['kind'] != 'U':
            files[path].update(added=int(plus), removed=int(minus))
    return list(files.values())


def check_path(name):
    parts = name.split('/')
    if any(part in ('', '.', '..', '.git') for part in parts):
        raise ReviewError('路径无效')
    if private_path(name):
        raise ReviewError('敏感文件不提供差异预览')


def safe_regular_file(folder, rel_path):
    cur = folder
    for part in rel_path.split('/'):
        cur = cur / part
        if cur.is_symlink():
            return None
    try:
        st = os.lstat(cur)
        if not stat.S_ISREG(st.st_mode):
            return None
        resolved = cur.resolve(strict=True)
        resolved.relative_to(folder.resolve())
    except (OSError, ValueError):
        return None
    return st


def patch(folder, query):
    row = query['file']
    group, path = row['group'], row['path']
    check_path(path)
    if row['kind'] == 'U':
        return dict(notice='有未解决的合并冲突，请在工作区处理')
    args = comparison(folder, group, query.get('sha', ''))
    args += ['--patch', '--unified=3']
    if group == 'new':
        st = safe_regular_file(folder, path)
        if st is None:
            raise ReviewError('此路径无法安全预览')
        if st.st_size > 2_000_000:
            raise ReviewError('新文件过大，请单独打开')
        listed = read_git(folder, ['ls-files', '--others', '--exclude-standard', '-z', '--', path], errors='replace')
        if listed != path+'\0':
            raise ReviewError('文件状态已变化，请刷新')
        args += ['--', '/dev/null', './'+path]
    elif row.get('old'):
        check_path(row['old'])
        args += ['--find-renames', '--', row['old'], path]
    else:
        args += ['--no-renames', '--', path]
    raw = read_git(folder, args, allow_one=group == 'new', limit=900_000, errors='replace')
    if len(json.dumps(raw, ensure_ascii=True)) > 1_800_000:
        raise ReviewError('Git 输出过大，请在终端查看')
    return dict(output=raw) if raw.strip('\0') else dict(notice='文件状态已变化，请返回后刷新')


def history(folder, head, offset):
    if not head:
        return dict(commits=[], more=False)
    args = ['log', '-z', '--no-decorate', '--no-color', '--format=%H%x00%an%x00%at%x00%s',
            '--skip='+str(offset), '-n31', head, '--']
    fields = read_git(folder, args, errors='replace').split('\0')
    rows = [dict(sha=h, author=a, time=int(t), title=s or '无提交说明')
            for h,a,t,s in zip(*[iter(fields)]*4)]
    return dict(commits=rows[:30], more=len(rows)>30)


def limit_rows(rows, title, warnings):
    # Leave space in the Ferret response for the other groups and history.
    # Budget the escaped JSON, since non-ASCII paths cost more on the wire.
    budget = 500_000
    shown = []
    for i, row in enumerate(rows):
        budget -= len(json.dumps(row)) + 2
        if budget < 0:
            warnings.append(f'{title}文件过多，仅显示前 {i} 项')
            break
        shown.append(row)
    return shown


def review(folder, query, head):
    try:
        if query.get('file'):
            return patch(folder, query)
        if query.get('sha'):
            warnings = []
            files = limit_rows(changed(folder, 'commit', query['sha']), '提交', warnings)
            return dict(files=files, warnings=warnings)
        offset = int(query.get('offset', 0))
        if offset < 0:
            raise ReviewError('偏移无效')
        data = history(folder, head, offset)
        if offset:
            return data
        warnings = []
        for group, title in [('work','未暂存'),('index','已暂存'),('new','未跟踪')]:
            try:
                if group != 'new':
                    # Release the full group before parsing the next diff.
                    data[group] = limit_rows(changed(folder, group), title, warnings)
                    continue
                names = read_git(folder, ['ls-files', '--others', '--exclude-standard', '-z'], timeout=4, errors='replace')
                # Stop materializing names as soon as the response budget is full.
                rows = (dict(path=m.group(), group='new', kind='?')
                        for m in re.finditer(r'[^\0]+', names))
                data[group] = limit_rows(rows, title, warnings)
            except (ReviewError, subprocess.TimeoutExpired, UnicodeError):
                data[group] = []
                warnings.append(title+'列表未能完整读取')
        data['warnings'] = warnings
        return data
    except ReviewError as error:
        return dict(error=str(error))
    except (ValueError, IndexError, OSError, subprocess.TimeoutExpired):
        return dict(error='读取 Git 超时或内容无法解析，请刷新重试')


def head_state(folder):
    try:
        lines = read_git(folder, ['rev-parse', '--absolute-git-dir', 'HEAD^{commit}',
                                  '--symbolic-full-name', 'HEAD']).splitlines()
        if len(lines) == 3:
            git_dir, head, sym = lines
            return head, git_dir, (head if sym == 'HEAD' else sym)
    except ReviewError:
        pass
    git_dir = read_git(folder, ['rev-parse', '--absolute-git-dir']).strip()
    sym = read_git(folder, ['symbolic-ref', '-q', 'HEAD'], allow_one=True).strip()
    head = read_git(folder, ['rev-parse', '--verify', '-q', 'HEAD^{commit}'], allow_one=True).strip()
    return head, git_dir, (sym or head)


def review_main():
    query = json.loads(sys.argv[1])
    folder = Path.cwd().resolve()
    try:
        head, git_dir, ref = head_state(folder)
        data = review(folder, query, head)
        data['head'] = head
        data['gitDir'] = git_dir
        data['ref'] = ref
    except (ReviewError, OSError, subprocess.TimeoutExpired):
        data = dict(error='无法读取 Git 仓库')
    print(json.dumps(data, ensure_ascii=False))
