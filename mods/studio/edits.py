"""Select recent project writes from a bounded watcher batch, never file contents."""
import json
import os
import re
from pathlib import Path, PurePosixPath
import stat
import sys
from datetime import datetime


PRIVATE = re.compile(
    r"(?:^|[._-])(?:auth|credentials?|secrets?|passwords?|passwd|tokens?|api[_-]?key|"
    r"access[_-]?key|private[_-]?key|cookies?|keychain|id_rsa|id_ed25519|id_ecdsa|env)(?:$|[._-])",
    re.I)


def safe_name(path):
    for part in path.parts:
        if (part.startswith(".") or PRIVATE.search(part) or part.lower() in {
                "node_modules", "build", "dist", "target", "vendor", "__pycache__", "log"}):
            return False
    return path.suffix.lower() not in {
        ".pem", ".key", ".p12", ".pfx", ".lock", ".tmp", ".swp", ".pyc", ".sqlite", ".kdbx"
    }


def audit(root, after):
    path = root / ".ferret/audit.log"
    if path.is_symlink() or not path.is_file():
        return []
    with path.open("rb") as stream:
        stream.seek(max(0, os.fstat(stream.fileno()).st_size-65536))
        offset = stream.tell()
        lines = stream.read(65536).splitlines(keepends=True)
        info = os.fstat(stream.fileno())
        changed = info.st_mtime_ns // 1000000
    edits = []
    for line in lines:
        offset += len(line)
        if not line.endswith(b"\n"):
            continue
        try:
            row = json.loads(line)
            if row.get("tool") not in ("remote_write", "remote_edit", "remote_cache_push"):
                continue
            when = int(datetime.fromisoformat(row["at"].replace("Z","+00:00")).timestamp()*1000)
            if offset == info.st_size and when <= changed < when+1000:
                when = changed
            if when < after:
                continue
            for index, name in enumerate(row.get("paths") or [row["path"]]):
                p = PurePosixPath(name)
                if safe_name(p) and ".." not in p.parts:
                    edits.append((when, str(p), [offset, index]))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return edits


def changes(directory, after, paths, mirror):
    root = Path(directory).resolve()
    if not safe_name(root):
        return []
    edits = []
    for name in paths:
        path = Path(name)
        try:
            rel = path.relative_to(root)
            if mirror and str(rel) == ".ferret/audit.log":
                edits.extend(audit(root, after))
                continue
            if mirror:
                rel = rel.relative_to("cache")
            if not safe_name(path) or path.resolve() != path:
                continue
            info = path.lstat()
            when = info.st_mtime_ns // 1000000
            if stat.S_ISREG(info.st_mode) and when >= after:
                edits.append((when, str(rel) if mirror else str(path)))
        except (OSError, ValueError, RuntimeError):
            continue
    return sorted(edits, key=lambda row:row[0])[-20:]


if __name__ == "__main__":
    root, after, paths, mode = sys.argv[1:]
    if mode == "verify":
        p = Path(paths)
        valid = (safe_name(p) and p.is_absolute() and Path(root).resolve() in p.parents
                 and p.resolve() == p and p.is_file())
        print(json.dumps(valid))
    else:
        print(json.dumps(changes(root, int(after), json.loads(paths), mode == "mirror")))
