"""Compare the full UTF-8 baseline before Ferret's fingerprint-guarded write."""
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile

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


def save(ws, rel, key, original, modified, binding, ops):
    if key != identity(ws):
        return {"error": "镜像绑定已变化，请重新打开工作区"}
    binding.check_sandbox(ws.sandbox, "write", rel, ws.remote_path)
    info = ops.stat_many(ws, [rel], regular_only=True)[rel]
    if not info or info["type"] != "file" or info["size"] != len(original):
        return {"error": "远端文件已变化，未覆盖"}
    actual = ops.fetch_blob(ws, rel, LIMIT, expected=info, regular_only=True)
    if actual != original:
        return {"error": "远端文件已变化，未覆盖"}
    binding.append_audit(ws.mirror_dir, "studio_save", {"path": rel})
    helper = Path(__file__).with_name("commit_text.py").read_text()
    args = {"root": ws.remote_path, "relative": rel,
            "sha256": hashlib.sha256(original).hexdigest()}
    result = ops.ssh_pool.run_remote_python(ws.probe_host, helper, "studio_save", args,
                                             stdin_bytes=modified, timeout=120, retryable=False)
    return json.loads(result)
