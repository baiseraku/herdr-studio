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
from private_names import ALLOWED_HIDDEN_DIRS, private_absolute_path, private_path

CACHE = Path.home() / "Library/Caches/Herdr/StudioMirrors"
CLEANUP_INTERVAL = 600


class PreviewError(Exception):
    pass


def check_path(path, root=None):
    p = PurePosixPath(path)
    if not p.is_absolute() or ".." in p.parts:
        raise PreviewError("超出镜像范围")
    if root is not None:
        base = PurePosixPath(root)
        if p != base and base not in p.parents:
            raise PreviewError("超出镜像范围")
        rel = p.relative_to(base)
        parts = rel.parts
        for index, part in enumerate(parts):
            if part.startswith("."):
                if index < len(parts) - 1 and part.lower() in ALLOWED_HIDDEN_DIRS:
                    continue
                raise PreviewError("不预览隐藏路径")
        if private_path(rel):
            raise PreviewError("不预览敏感路径")
        return
    if p.name.startswith("."):
        raise PreviewError("不预览隐藏路径")
    if private_absolute_path(p):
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


def _valid_version(version):
    return (isinstance(version, str) and bool(version)
            and "/" not in version and "\\" not in version
            and "\0" not in version and ".." not in version
            and version not in (".", ".."))


def _seen_marker(target):
    return target.parent / f".{target.name}.seen"


def _maybe_cleanup_cache(folder, target):
    now = time.time()
    marker = CACHE / ".cleanup"
    try:
        if now - marker.stat().st_mtime < CLEANUP_INTERVAL:
            return
    except OSError:
        pass
    try:
        marker.touch()
        os.utime(marker, None)
    except OSError:
        pass
    cutoff = now - 86400
    target_seen = _seen_marker(target)
    for entry in CACHE.iterdir():
        if not entry.is_dir():
            continue
        if entry.name.startswith("draft-"):
            try:
                if entry != folder and entry.stat().st_mtime < cutoff:
                    shutil.rmtree(entry, ignore_errors=True)
            except OSError:
                pass
            continue
        try:
            items = list(entry.iterdir())
        except OSError:
            continue
        for item in items:
            try:
                if item.name.startswith(".") and item.name.endswith(".seen"):
                    if item != target_seen and not (entry / item.name[1:-5]).exists():
                        item.unlink(missing_ok=True)
                    continue
                if item == target:
                    continue
                last_used = item.stat().st_mtime
                seen = _seen_marker(item)
                try:
                    last_used = max(last_used, seen.stat().st_mtime)
                except OSError:
                    pass
                if last_used < cutoff:
                    item.unlink()
                    seen.unlink(missing_ok=True)
            except OSError:
                pass
        if entry != folder:
            try:
                if not any(entry.iterdir()):
                    entry.rmdir()
            except OSError:
                pass


def _store_snapshot(key, version, suffix, data, force):
    if not _valid_version(version):
        raise PreviewError("无效的远程版本标识")
    folder = CACHE / key
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    target = folder / (version + suffix)
    seen = _seen_marker(target)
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
        try:
            seen.unlink(missing_ok=True)
        except OSError:
            pass
        _maybe_cleanup_cache(folder, target)
    else:
        try:
            seen.touch(mode=0o600)
            os.utime(seen, None)
        except OSError:
            pass
    return {"file": str(target), "version": version}


def _detect_binding(cwd, identifier, key):
    info = ferret_bridge.call_json("detect", {"cwd": str(cwd)}, timeout=8).get("mirror")
    if (not info or not info.get("root") or info.get("id") != identifier
            or (key and info.get("binding") != key)):
        raise PreviewError("镜像绑定已变化，请重新打开工作区")
    return info


def preview_source(machine, path, root=None, text=False):
    import transfer
    check_path(path)
    if root is not None:
        check_path(path, root)
    limit = 1024 * 1024 if text else transfer.HC_LIMIT if machine else 100 * 1024 * 1024
    try:
        if machine:
            with tempfile.TemporaryDirectory() as folder:
                target = Path(folder) / "snapshot"
                transfer.transfer("download", path, str(target), {
                    "on": machine, "previewRoot": root, "previewLimit": limit,
                })
                data = target.read_bytes()
        elif root:
            data = b"".join(transfer.chunks(Path(path), limit, root))
        else:
            raise PreviewError("工作区缺失")
        if text:
            return {"text": data.decode("utf-8")}
    except (OSError, UnicodeError, transfer.TransferError) as exc:
        raise PreviewError("无法读取，请检查工作区路径、连接、格式和大小") from exc
    # Render only the verified bytes, never reopen the workspace pathname.
    cache_key = hashlib.sha256(json.dumps(["preview", machine, root, path]).encode()).hexdigest()
    version = hashlib.sha256(data).hexdigest()
    return _store_snapshot(cache_key, version, PurePosixPath(path).suffix.lower(), data, False)


def request(op, cwd, path="", identifier="", key="", directory=""):
    original = modified = None
    if op == "native":
        if not cwd:
            raise PreviewError("远程机器缺失")
        # Manually selected native files have no reply root. Still pin their
        # parent chain when taking a snapshot.
        parent = PurePosixPath(path).parent
        return preview_source(cwd, path, str(parent) if parent != PurePosixPath("/") else None)
    if op in ("reply-file", "reply-text"):
        if not identifier:
            raise PreviewError("工作区缺失")
        return preview_source(cwd, path, identifier, op == "reply-text")
    if op == "save":
        original, modified = remote_save.consume(CACHE, directory)
    if op == "detect":
        if not ferret_bridge.available():
            return {}
        reply = ferret_bridge.call_json("detect", {"cwd": str(cwd)}, timeout=8)
        info = reply.get("mirror")
        return info or {}
    if op not in ("stage", "save", "list", "get", "refresh"):
        raise PreviewError("不支持的预览操作")
    if not ferret_bridge.available():
        raise PreviewError("未安装支持镜像接口的 Ferret")
    if op in ("stage", "save"):
        if not key:
            raise PreviewError("镜像不可写")
        info = _detect_binding(cwd, identifier, key)
        check_path(path, info["root"])
        if op == "stage":
            if not info.get("writable"):
                raise PreviewError("镜像不可写")
            return {"directory": remote_save.stage(CACHE)}
        return remote_save.save_via_bridge(cwd, identifier, key, path, original, modified, info=info)
    check_path(path)
    if op == "list":
        reply = ferret_bridge.call_json(
            "list", {"cwd": str(cwd), "id": identifier, "binding": key, "path": path}, timeout=30
        )
        entries = _filter_entries(reply.get("entries") or [])
        return {"entries": entries[:500], "total": int(reply.get("total", len(entries)))}
    meta, data = ferret_bridge.call_fetch(
        {"cwd": str(cwd), "id": identifier, "binding": key, "path": path, "previewLimit": True},
        timeout=120,
    )
    suffix = PurePosixPath(path).suffix.lower()
    cache_key = hashlib.sha256(json.dumps([identifier, key, path]).encode()).hexdigest()
    return _store_snapshot(cache_key, meta.get("version"), suffix, data, op == "refresh")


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
