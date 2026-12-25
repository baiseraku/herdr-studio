"""Compare the full UTF-8 baseline before saving via Ferret's mirror bridge."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import stat
import tempfile

import ferret_bridge

LIMIT = 1048576


def identity(ws):
    key = [ws.id, ws.probe_host, ws.remote_path, ws.sandbox]
    return hashlib.sha256(json.dumps(key).encode()).hexdigest()


def stage(cache):
    cache.mkdir(parents=True, exist_ok=True, mode=0o700)
    return tempfile.mkdtemp(dir=cache, prefix="draft-")


def consume(cache, directory):
    folder = Path(directory)
    if (folder.parent != cache or not folder.name.startswith("draft-")
            or folder.is_symlink() or folder.stat().st_uid != os.getuid()
            or folder.stat().st_mode & 0o077):
        raise ValueError("Invalid draft folder")
    files = [folder / name for name in ("original", "modified")]
    try:
        data = []
        for file in files:
            fd = os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(fd, "rb") as stream:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_size > LIMIT:
                    raise ValueError("Invalid draft")
                content = stream.read(LIMIT + 1)
            if len(content) > LIMIT or b"\0" in content or len(content.decode("utf-8")) > 400000:
                raise ValueError("Invalid text")
            data.append(content)
        return data
    finally:
        for path in files:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        try:
            folder.rmdir()
        except OSError:
            pass


def save_via_bridge(cwd, identifier, key, path, original, modified, info=None):
    if not key:
        return {"error": "镜像不可写"}
    if info is None:
        info = ferret_bridge.call_json("detect", {"cwd": str(cwd)}, timeout=8).get("mirror")
    if not info or info.get("id") != identifier or info.get("binding") != key:
        return {"error": "镜像绑定已变化，请重新打开工作区"}
    if not info.get("writable"):
        return {"error": "镜像不可写"}
    root = PurePosixPath(info["root"])
    target = PurePosixPath(path)
    if not target.is_absolute() or ".." in target.parts or root not in target.parents:
        return {"error": "超出镜像范围"}
    rel = str(target.relative_to(root))
    sha = hashlib.sha256(original).hexdigest()
    helper = Path(__file__).with_name("commit_text.py").read_text(encoding="utf-8")
    args = {"root": info["root"], "relative": rel, "sha256": sha}
    try:
        reply = ferret_bridge.call_json(
            "save",
            {
                "cwd": str(cwd), "id": identifier, "binding": key, "path": path,
                "program": helper, "originalSize": len(original), "originalSha256": sha,
                "args": args, "limit": LIMIT,
            },
            binary=modified, timeout=145,
        )
    except ferret_bridge.BridgeError as exc:
        return {"error": str(exc)}
    try:
        return json.loads(reply["output"])
    except (KeyError, ValueError, TypeError):
        return {"error": "远端保存响应无效，请刷新核对"}
