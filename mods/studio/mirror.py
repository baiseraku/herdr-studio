"""Preview and guarded text-save adapter using Ferret's public mirror bridge."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ferret_bridge
import remote_save
from private_names import private_path

CACHE = Path.home() / "Library/Caches/Herdr/StudioMirrors"


class PreviewError(Exception):
    pass


def check_path(path, root=None):
    p = PurePosixPath(path)
    if not p.is_absolute() or ".." in p.parts:
        raise PreviewError("超出镜像范围")
    rel = p
    if root is not None:
        base = PurePosixPath(root)
        if p != base and base not in p.parents:
            raise PreviewError("超出镜像范围")
        rel = p.relative_to(base)
        if any(part.startswith(".") for part in rel.parts):
            raise PreviewError("不预览隐藏路径")
    elif p.name.startswith("."):
        raise PreviewError("不预览隐藏路径")
    if private_path(rel):
        raise PreviewError("不预览敏感路径")


def _filter_entries(entries):
    kept = []
    for item in entries:
        if not isinstance(item, str) or len(item) < 2 or item[0] not in ("d", "f"):
            continue
        name = item[1:]
        if "/" in name or name.startswith(".") or private_path(PurePosixPath(name)):
            continue
        kept.append(item)
    return kept


def _store_snapshot(key, version, suffix, data, force):
    folder = CACHE / key
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = folder / (version + suffix)
    if force or not target.exists() or target.stat().st_size != len(data):
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
                tmp_path = tmp.name
                tmp.write(data)
            os.replace(tmp_path, target)
            tmp_path = None
        finally:
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        cutoff = time.time() - 86400
        for old in CACHE.glob("*/*"):
            try:
                if old != target and old.stat().st_mtime < cutoff:
                    old.unlink()
            except OSError:
                pass
        for entry in CACHE.iterdir():
            if entry == folder or not entry.is_dir():
                continue
            try:
                if entry.name.startswith("draft-") and entry.stat().st_mtime < cutoff:
                    shutil.rmtree(entry, ignore_errors=True)
                elif not entry.name.startswith("draft-") and not any(entry.iterdir()):
                    entry.rmdir()
            except OSError:
                pass
    return {"file": str(target), "version": version}


def request(op, cwd, path="", identifier="", key="", directory=""):
    original = modified = None
    if op == "save":
        original, modified = remote_save.consume(CACHE, directory)
    if op == "detect":
        if not ferret_bridge.available():
            return {}
        reply = ferret_bridge.call_json("detect", {"cwd": str(cwd)}, timeout=8)
        info = reply.get("mirror")
        return info or {}
    if not ferret_bridge.available():
        raise PreviewError("未安装支持镜像接口的 Ferret")
    check_path(path)
    if op == "stage":
        if not key:
            raise PreviewError("镜像不可写")
        # Confirm writable binding before staging any local draft folder.
        info = ferret_bridge.call_json("detect", {"cwd": str(cwd)}, timeout=8).get("mirror")
        if not info or info.get("id") != identifier or info.get("binding") != key:
            raise PreviewError("镜像绑定已变化，请重新打开工作区")
        check_path(path, info.get("root"))
        if not info.get("writable"):
            raise PreviewError("镜像不可写")
        return {"directory": remote_save.stage(CACHE)}
    if op == "save":
        if not key:
            raise PreviewError("镜像不可写")
        return remote_save.save_via_bridge(cwd, identifier, key, path, original, modified)
    if op == "list":
        reply = ferret_bridge.call_json(
            "list", {"cwd": str(cwd), "id": identifier, "binding": key, "path": path}, timeout=30
        )
        entries = _filter_entries(reply.get("entries") or [])
        return {"entries": entries[:500], "total": int(reply.get("total", len(entries)))}
    if op in ("get", "refresh"):
        meta, data = ferret_bridge.call_fetch(
            {"cwd": str(cwd), "id": identifier, "binding": key, "path": path, "previewLimit": True},
            timeout=120,
        )
        suffix = PurePosixPath(path).suffix.lower()
        cache_key = hashlib.sha256(json.dumps([identifier, key, path]).encode()).hexdigest()
        return _store_snapshot(cache_key, meta["version"], suffix, data, op == "refresh")
    raise PreviewError("不支持的预览操作")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        result = request(*sys.argv[1:])
    except (PreviewError, ferret_bridge.BridgeError) as exc:
        result = {"error": str(exc)}
    except PermissionError:
        result = {"error": "远程访问被拒绝，请检查权限"}
    except (TimeoutError, subprocess.TimeoutExpired):
        result = {"error": "远程操作超时，请检查连接后重试"}
    except Exception:
        result = {
            "error": "远端保存未确认，请检查连接和写入权限"
            if sys.argv[1:2] == ["save"]
            else "远程读取失败，请检查 Ferret 绑定和 SSH 连接后刷新"
        }
    print(json.dumps(result, ensure_ascii=False))
