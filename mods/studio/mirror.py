"""Preview and guarded text-save adapter for Ferret mirrors registered on this Mac."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sys
import subprocess
import tempfile
import time

sys.path.insert(0, "/Applications/Ferret.app/Contents/Resources")
if (__name__ == "__main__" and sys.argv[1:2] == ["detect"]
        and not Path("/Applications/Ferret.app/Contents/Resources/remote_mcp").is_dir()):
    print("{}")
    sys.exit(0)
from remote_mcp import binding, remote_ops
sys.path.insert(0, str(Path(__file__).resolve().parent))
import remote_save
from edits import safe_name
from preview_mcp.safety import check_sensitive, max_file_bytes

CONFIG = Path.home() / "Library/Application Support/Ferret/config.json"
CACHE = Path.home() / "Library/Caches/Herdr/StudioMirrors"


class PreviewError(Exception):
    pass


def registered(cwd):
    where = Path(cwd).resolve()
    if not CONFIG.is_file():
        return None
    records = json.loads(CONFIG.read_text())["workspaces"]
    for record in records:
        root = Path(record["localPath"]).expanduser()
        if root != where and root not in where.parents:
            continue
        ws = binding.load_binding(root)
        if any(ws.metadata()[k] != record[k] for k in ("probeHost", "remotePath", "id", "sandbox")):
            raise PreviewError("镜像绑定已变化，请在 Ferret 检查工作区")
        return ws
    return None


def relative(ws, path):
    p = PurePosixPath(path)
    root = PurePosixPath(ws.remote_path)
    if not p.is_absolute() or '..' in p.parts or not (p == root or root in p.parents):
        raise PreviewError("超出镜像范围")
    rel = p.relative_to(root)
    if any(part.startswith('.') for part in rel.parts):
        raise PreviewError("不预览隐藏路径")
    try:
        check_sensitive(p)
        binding.normalize_remote_path(path)
    except ValueError:
        raise PreviewError("此路径不允许预览") from None
    return str(rel)


def listing(ws, path):
    # Explicitly pass root even for full-access bindings, including during symlink resolution.
    rows = remote_ops._request(ws.probe_host, remote_ops._HELPER, "list_dir",
                               {"path": path, "root": ws.remote_path}, timeout=15)
    entries = []
    for row in rows:
        name = row["name"]
        if row["type"] not in ("file", "directory") or "/" in name or name.startswith("."):
            continue
        try:
            relative(ws, str(PurePosixPath(path) / name))
        except PreviewError:
            continue
        entries.append(("d" if row["type"] == "directory" else "f") + name)
    return {"entries": sorted(entries)[:500], "total": len(entries)}


def snapshot(ws, rel, force):
    info = remote_ops.stat_many(ws, [rel], regular_only=True)[rel]
    if not info or info["type"] != "file":
        raise PreviewError("远端文件已移除或不是普通文件")
    suffix = PurePosixPath(rel).suffix.lower()
    limit = max_file_bytes(PurePosixPath(rel))
    if info["size"] > limit:
        raise PreviewError("远程预览上限为 %d MB" % (limit // 1048576))
    key = hashlib.sha256(json.dumps([ws.id, ws.probe_host, ws.remote_path, rel]).encode()).hexdigest()
    version = "%d-%d" % (info["mtimeNs"], info["size"])
    folder = CACHE / key
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = folder / (version + suffix)
    if force or not target.exists() or target.stat().st_size != info["size"]:
        data = remote_ops.fetch_blob(ws, rel, limit, expected=info, regular_only=True)
        with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
            tmp.write(data)
        os.replace(tmp.name, target)
        for old in CACHE.glob("*/*"):
            try:
                if old != target and old.stat().st_mtime < time.time()-86400:
                    old.unlink()
            except OSError:
                pass
    return {"file": str(target), "version": version}


def request(op, cwd, path="", identifier="", key="", directory=""):
    if op == "save":
        original, modified = remote_save.consume(CACHE, directory)
    ws = registered(cwd)
    if op == "detect":
        if not ws:
            return {}
        root = PurePosixPath(ws.remote_path)
        start = root
        try:
            rel = Path(cwd).resolve().relative_to(ws.cache_dir)
            relative(ws, str(root / rel))
            start = root / rel
        except (ValueError, PreviewError):
            pass
        return {"id": ws.id, "name": ws.name, "root": str(root), "dir": str(start),
                "local": str(ws.mirror_dir), "binding": remote_save.identity(ws),
                "writable": ws.sandbox in ("workspace-write", "full-access")}
    if not ws or ws.id != identifier:
        raise PreviewError("镜像已解绑，请重新打开工作区")
    if op == "confirm":
        binding.check_sandbox(ws.sandbox, "read", ".", ws.remote_path)
        if not key or key != remote_save.identity(ws):
            raise PreviewError("镜像绑定已变化")
        records = json.loads(path)
        allowed = {}
        for when, name, order in records[-20:]:
            target = PurePosixPath(ws.remote_path) / name
            try:
                rel = relative(ws, str(target))
            except PreviewError:
                continue
            if safe_name(target):
                allowed[rel] = (when, str(target), order)
        if not allowed:
            return {}
        rows = remote_ops.stat_many(ws, list(allowed), regular_only=True)
        valid = []
        for rel, (when, target, order) in allowed.items():
            row = rows.get(rel)
            if row and row["type"] == "file" and row["mtimeNs"] // 1000000 >= when:
                valid.append([row["mtimeNs"] // 1000000, target, order, str(row["mtimeNs"])])
        return {"confirmed": valid}
    rel = relative(ws, path)
    binding.check_sandbox(ws.sandbox, "read", path, ws.remote_path)
    if key and key != remote_save.identity(ws):
        raise PreviewError("镜像绑定已变化，请重新打开工作区")
    if op in ("stage", "save"):
        if not key or ws.sandbox == "read-only":
            raise PreviewError("镜像不可写")
        binding.check_sandbox(ws.sandbox, "write", path, ws.remote_path)
        if op == "stage":
            return {"directory": remote_save.stage(CACHE)}
        return remote_save.save(ws, rel, key, original, modified, binding, remote_ops)
    if op == "list":
        return listing(ws, path)
    if op == "follow" and not safe_name(PurePosixPath(path)):
        raise PreviewError("此路径不允许自动预览")
    if op in ("get", "refresh", "follow"):
        return snapshot(ws, rel, op == "refresh")
    raise PreviewError("不支持的预览操作")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        result = request(*sys.argv[1:])
    except PreviewError as exc:
        result = {"error": str(exc)}
    except PermissionError:
        result = {"error": "远程访问被拒绝，请检查权限"}
    except (TimeoutError, subprocess.TimeoutExpired):
        result = {"error": "远程操作超时，请检查连接后重试"}
    except Exception:
        result = {"error": "远端保存未确认，请检查连接和写入权限" if sys.argv[1]=="save" else "远程读取失败，请检查 Ferret 绑定和 SSH 连接后刷新"}
    print(json.dumps(result, ensure_ascii=False))
