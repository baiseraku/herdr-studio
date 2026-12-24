"""Bridge Studio Git requests through Ferret's public mirror_bridge CLI."""
import json
from pathlib import Path
import shlex
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import ferret_bridge


def request(cwd, data):
    op = data["op"]
    if op not in ("summary", "menu", "switch", "review"):
        raise ValueError("未知 Git 操作")
    where = Path(cwd).resolve()
    marked = any(
        (p / ".ferret/binding.json").is_file() or (p / ".ferret/meta.json").is_file()
        for p in (where, *where.parents)
    )
    if not marked and op != "switch" and not data.get("binding"):
        return {"local": True}
    if not ferret_bridge.available():
        return {"error": "未安装支持镜像接口的 Ferret，无法访问远端 Git"}
    try:
        mirror = ferret_bridge.call_json("detect", {"cwd": str(where)}, timeout=5).get("mirror")
    except ferret_bridge.BridgeError as exc:
        return {"error": str(exc)}
    if not mirror:
        return {"error": "Ferret 镜像未登记或已解绑"}
    key = mirror["binding"]
    if (op == "switch" or data.get("binding")) and key != data.get("binding"):
        return {"error": "Ferret 镜像绑定已变化，请重新打开菜单"}
    if mirror.get("sandbox") != "full-access":
        return {"error": "此镜像没有远端命令权限，Git 需要 Ferret full-access"}
    payload = dict(data, root=mirror["root"], relative=mirror.get("relative") or ".")
    program = (HERE / "git_worker.py").read_text(encoding="utf-8")
    if op == "review":
        program = (
            (HERE / "private_names.py").read_text(encoding="utf-8")
            + "\n"
            + (HERE / "git_history.py").read_text(encoding="utf-8")
            + "\n"
            + program
        )
    command = "python3 -I -B -c " + shlex.quote(program) + " " + shlex.quote(json.dumps(payload))
    write = op == "switch"
    # Allow for four repository checks (8 s each) before review's own Git calls.
    timeout = {"switch": 100, "review": 75}.get(op, 20)
    try:
        reply = ferret_bridge.call_json(
            "exec",
            {
                "cwd": str(where), "id": mirror["id"], "binding": key,
                "requireBinding": True, "command": command,
                "timeout": timeout, "maxOutput": 2_000_000,
            },
            timeout=timeout + 10,
        )
    except ferret_bridge.BridgeError as exc:
        return {"error": str(exc)}
    result = reply["result"]
    if result.get("timedOut") or result.get("truncated") or result.get("exitCode"):
        return {"error": "未能确认远端切换结果，请刷新核对" if write else "远端 Git 请求失败或结果不完整"}
    info = json.loads(result["stdout"].strip().splitlines()[-1])
    info["mirror"] = {
        "local": str(where), "binding": key, "root": mirror["root"],
        "choice": info.get("choice"),
    }
    return info


if __name__ == "__main__":
    data = json.loads(sys.argv[2])
    try:
        reply = request(sys.argv[1], data)
    except Exception:
        reply = {
            "error": "远端切换结果未确认，请刷新核对"
            if data.get("op") == "switch"
            else "无法读取远端 Git，请检查 Ferret 绑定和 SSH 连接"
        }
    print(json.dumps(reply, ensure_ascii=True))
