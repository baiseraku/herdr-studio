"""Bridge Studio Git requests to the registered Ferret mirror, never to its local cache."""
import json
from pathlib import Path
import shlex
import sys

HERE = Path(__file__).resolve().parent
RESOURCES = Path('/Applications/Ferret.app/Contents/Resources')
sys.path.insert(0, str(HERE))


def request(cwd, data):
    op = data['op']
    if op not in ('summary', 'menu', 'switch', 'review'):
        raise ValueError('未知 Git 操作')
    where = Path(cwd).resolve()
    marked = any((p/'.ferret/binding.json').is_file() or (p/'.ferret/meta.json').is_file()
                 for p in (where, *where.parents))
    if not marked and op != 'switch' and not data.get('binding'):
        return {'local': True}
    if not (RESOURCES/'remote_mcp').is_dir():
        return {'error': '找不到 Ferret，无法访问远端 Git'}
    from mirror import registered, remote_ops, remote_save
    ws = registered(where)
    if not ws:
        return {'error': 'Ferret 镜像未登记或已解绑'}
    key = remote_save.identity(ws)
    if (op == 'switch' or data.get('binding')) and key != data.get('binding'):
        return {'error': 'Ferret 镜像绑定已变化，请重新打开菜单'}
    if ws.sandbox != 'full-access':
        return {'error': '此镜像没有远端命令权限，Git 需要 Ferret full-access'}
    try:
        relative = str(where.relative_to(ws.cache_dir))
    except ValueError:
        relative = '.'
    payload = dict(data, root=ws.remote_path, relative=relative)
    program = (HERE/'git_worker.py').read_text()
    if op == 'review':
        program = (HERE/'private_names.py').read_text()+'\n'+(HERE/'git_history.py').read_text()+'\n'+program
    # Ferret remote_exec takes a shell command. Quote the fixed program and
    # one JSON argument separately. Branch names never become shell syntax.
    command = 'python3 -I -B -c '+shlex.quote(program)+' '+shlex.quote(json.dumps(payload))
    write = op == 'switch'
    # Allow for four repository checks (8 s each) before review's own Git calls.
    timeout = {'switch': 100, 'review': 75}.get(op, 20)
    result = remote_ops.remote_exec(ws, command, timeout=timeout, max_output=2_000_000)
    if result['timedOut'] or result['truncated'] or result['exitCode']:
        return {'error': '未能确认远端切换结果，请刷新核对' if write else '远端 Git 请求失败或结果不完整'}
    info = json.loads(result['stdout'].strip().splitlines()[-1])
    info['mirror'] = {'local': str(where), 'binding': key, 'root': ws.remote_path,
                      'choice': info.get('choice')}
    return info


if __name__ == '__main__':
    data = json.loads(sys.argv[2])
    try:
        reply = request(sys.argv[1], data)
    except Exception:
        reply = {'error': '远端切换结果未确认，请刷新核对' if data.get('op') == 'switch'
                 else '无法读取远端 Git，请检查 Ferret 绑定和 SSH 连接'}
    print(json.dumps(reply, ensure_ascii=True))
