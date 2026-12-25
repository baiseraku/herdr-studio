"""Run on the bound host via Ferret. No persistent script or checkout on the Mac."""
import json
import os
from pathlib import Path
import subprocess
import sys


class GitError(Exception):
    pass


def git(folder, *args, allow=(), timeout=8):
    env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
    env.update(GIT_TERMINAL_PROMPT='0', GIT_OPTIONAL_LOCKS='0', LC_ALL='C')
    cmd = ['git', '--no-pager', '-c', 'core.fsmonitor=false', *args]
    if args[0] == 'switch':
        cmd[1:1] = ['-c', 'core.quotePath=false', '-c', 'advice.commitBeforeMerge=true']
    result = subprocess.run(cmd, cwd=folder, env=env, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode in allow:
        return None
    if result.returncode:
        message = result.stderr
        if args[0] == 'switch':
            message += b'\n' + result.stdout
        raise GitError(message.decode('utf-8', 'replace')[:65536].rstrip() or '远端 Git 操作失败')
    return result.stdout.rstrip(b'\n').decode('utf-8', 'replace')


def repository(folder):
    if not (folder/'.git').exists() or (folder/'.git').is_symlink():
        raise GitError('远端仓库位置已变化，请刷新')
    info = git(folder, 'rev-parse', '--show-toplevel', '--absolute-git-dir',
               '--path-format=absolute', '--git-common-dir', 'HEAD^{commit}',
               '--symbolic-full-name', 'HEAD', allow=(128,))
    if info is not None:
        lines = info.splitlines()
        if len(lines) != 5:
            raise GitError('无法确认远端仓库信息')
        top, directory, common, commit, sym = lines
        head = None if sym == 'HEAD' else sym
    else:
        lines = git(folder, 'rev-parse', '--show-toplevel', '--absolute-git-dir',
                    '--path-format=absolute', '--git-common-dir').splitlines()
        if len(lines) != 3:
            raise GitError('无法确认远端仓库信息')
        top, directory, common = lines
        head = git(folder, 'symbolic-ref', '-q', 'HEAD', allow=(1,))
        commit = None
    if Path(top).resolve() != folder:
        raise GitError('远端仓库与所选目录不符')
    if head and not head.startswith('refs/heads/'):
        raise GitError('远端 HEAD 未指向本地分支')
    if not head and not commit:
        raise GitError('无法确认远端 HEAD')
    branch = head[11:] if head else None
    return dict(cwd=str(folder), gitDir=directory, common=common, head=head or commit,
                commit=commit, branch=branch, label=branch or commit[:8])


def find(root, relative, choice):
    folder = (root/relative).resolve()
    if folder != root and root not in folder.parents:
        raise GitError('目录超出镜像范围')
    if not folder.is_dir():
        raise GitError('远端目录不存在，请检查镜像')
    # Do not walk up into a different project above the binding.
    candidate = folder
    while True:
        if (candidate/'.git').exists():
            return {'repo': repository(candidate)}
        if candidate == root:
            break
        candidate = candidate.parent
    folders = sorted(p.name for p in folder.iterdir() if not p.name.startswith('.')
                     and not p.is_symlink() and p.is_dir() and (p/'.git').exists())
    if choice not in folders:
        return {'folders': folders}
    child = (folder/choice).resolve()
    if child.parent != folder:
        raise GitError('仓库超出镜像范围')
    return dict(repo=repository(child), choice=choice, folders=folders)


def menu(repo):
    folder = Path(repo['cwd'])
    fmt = '%(refname)%09%(objectname)%09%(symref)%09%(upstream:short)%09%(worktreepath)'
    refs = git(folder, 'for-each-ref', '--sort=-committerdate', '--count=2000',
               '--format='+fmt, 'refs/heads/', 'refs/remotes/')
    head_ref = repo.get('head')
    if repo.get('branch') and repo.get('commit') and head_ref:
        prefix = head_ref + '\t'
        if not any(line.startswith(prefix) for line in refs.splitlines()):
            extra = git(folder, 'for-each-ref', '--format='+fmt, head_ref)
            if extra:
                refs = (extra + '\n' + refs) if refs else extra
    repo['refs'] = refs
    try:
        # Large data directories can take minutes to enumerate. A tracked
        # change already settles the question without walking untracked files.
        repo['dirty'] = bool(git(folder, 'status', '--porcelain=v1', '--untracked-files=no', timeout=4)
                             or git(folder, 'status', '--porcelain=v1', '--untracked-files=normal', timeout=4))
    except (GitError, UnicodeError, subprocess.TimeoutExpired):
        repo['dirty'] = None


def switch(repo, expected, row):
    # Validate again on the host in the same invocation that switches. Never
    # take an executable, argv, or working directory from the menu.
    if not repo or any(expected[k] != repo[k] for k in ('cwd', 'gitDir', 'head', 'commit')):
        raise GitError('远端仓库、分支或提交已变化，请刷新后重试')
    folder = Path(repo['cwd'])
    name = row['name']
    create, track = bool(row.get('create')), bool(row.get('remote'))
    if create and track:
        raise GitError('无效的分支操作')
    target = name.partition('/')[2] if track else name
    if (not target or target.startswith('-') or '@{' in target or target == 'HEAD'
            or git(folder, 'check-ref-format', '--branch', target, allow=(1,)) != target):
        raise GitError('分支名称无效')
    args = ['switch', '--no-guess', '--no-overwrite-ignore', '--no-recurse-submodules']
    if create or track:
        args.extend(['-c', target])
    if not create:
        ref = ('refs/remotes/' if track else 'refs/heads/') + name
        oid = git(folder, 'show-ref', '--verify', '--hash', ref, allow=(1, 128))
        if not oid or ref != row.get('ref') or oid != row.get('oid'):
            raise GitError('目标分支已变化，请刷新后重试')
        if ref == repo['head'] or git(folder, 'symbolic-ref', '-q', ref, allow=(1,)):
            raise GitError('请选择其他有效分支')
        args.extend(['--track', '--', ref] if track else ['--', target])
    git(folder, *args, timeout=85)
    if repository(folder)['branch'] != target:
        raise GitError('未能确认远端切换结果，请刷新后核对')
    return {'switched': target}


def run(request):
    root = Path(request['root']).resolve()
    if Path.cwd().resolve() != root:
        raise GitError('远端执行目录与绑定不符')
    info = find(root, request['relative'], request.get('choice'))
    repo = info.get('repo')
    if request['op'] == 'switch':
        return switch(repo, request['expected'], request['row'])
    if repo and request['op'] == 'review':
        query = request['query']
        if query.get('cwd', repo['cwd']) != repo['cwd']:
            raise GitError('仓库已变化，请刷新')
        # The bridge prepends the shared read-only Git module for this operation.
        info['review'] = review(Path(repo['cwd']), query, repo['commit'])
    if repo and request['op'] == 'menu':
        menu(repo)
    return info


if __name__ == '__main__':
    try:
        result = run(json.loads(sys.argv[1]))
    except GitError as error:
        result = {'error': str(error)}
    except FileNotFoundError:
        result = {'error': '找不到远端 Git 或项目目录'}
    except (OSError, UnicodeError, subprocess.TimeoutExpired):
        result = {'error': '远端 Git 结果未确认，请刷新后核对'}
    print(json.dumps(result, ensure_ascii=True))
