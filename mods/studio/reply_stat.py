"""Batch file metadata checks for local and native Herdr reply paths."""
import json
import os
from pathlib import Path
import stat
import sys


def regular(root, path, limit):
    # Reject links in intermediate directories as well as in the leaf.
    if root not in path.parents or ".." in path.parts:
        return False
    part = root
    for name in path.relative_to(root).parts:
        part = part / name
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode):
            return False
    return (stat.S_ISREG(info.st_mode) and os.access(path, os.R_OK)
            and (limit is None or info.st_size <= limit))


def existing(root, checks):
    root = Path(root)
    if not root.is_absolute() or root == Path("/") or root.is_symlink():
        return []
    found = []
    for index, (path, limit) in enumerate(checks):
        try:
            if regular(root, Path(path), limit):
                found.append(index)
                if len(found) == 8:
                    break
        except (OSError, ValueError):
            continue
    return found


if __name__ == "__main__":
    print(json.dumps(existing(*json.load(sys.stdin))))
