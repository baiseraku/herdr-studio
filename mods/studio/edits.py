"""Select recent project writes from a bounded watcher batch, never file contents."""
import json
import os
from pathlib import Path, PurePosixPath
import stat
import sys
from datetime import datetime


def safe_name(path):
    return not any(part.startswith(".") or part.lower() in {
        "node_modules", "build", "dist", "target", "vendor", "__pycache__", "log",
        "auth.json", "credentials.json", "secrets.json", "id_rsa", "id_ed25519"
    } for part in path.parts) and path.suffix.lower() not in {
        ".pem", ".key", ".p12", ".pfx", ".lock", ".tmp", ".swp", ".pyc", ".sqlite"
    }


def audit(root, after):
    path = root / ".ferret/audit.log"
    if path.is_symlink() or not path.is_file():
        return []
    with path.open("rb") as stream:
        stream.seek(max(0, os.fstat(stream.fileno()).st_size-65536))
        lines = stream.read(65536).splitlines()
    edits = []
    for line in lines:
        try:
            row = json.loads(line)
            if row.get("tool") not in ("remote_write", "remote_edit", "remote_cache_push"):
                continue
            when = int(datetime.fromisoformat(row["at"].replace("Z","+00:00")).timestamp()*1000)
            if when < after:
                continue
            for name in row.get("paths") or [row["path"]]:
                p = PurePosixPath(name)
                if safe_name(p) and ".." not in p.parts:
                    edits.append((when, str(p)))
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    return edits


def changes(directory, after, paths, mirror):
    root = Path(directory).resolve()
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
            if not safe_name(rel) or path.resolve() != path:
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
    print(json.dumps(changes(root, int(after), json.loads(paths), mode == "mirror")))
