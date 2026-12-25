"""Standalone remote end of a Studio save, transported by Ferret's SSH pool."""
import hashlib
import json
import os
from pathlib import PurePosixPath
import secrets
import stat
import sys

LIMIT = 1048576


class ConflictError(ValueError):
    pass


def verify(parent, name, expected):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_size > LIMIT:
            raise ValueError("Not a bounded regular file")
        digest = hashlib.sha256(stream.read(LIMIT + 1)).hexdigest()
        current = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if (digest != expected or not os.path.samestat(info, current)
                or current.st_ctime_ns != info.st_ctime_ns):
            raise ConflictError("File changed")
        return info


def commit(args, data):
    path = PurePosixPath(args["relative"])
    if path.is_absolute() or not path.parts or ".." in path.parts or len(data) > LIMIT:
        raise ValueError("Invalid destination")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open(args["root"], flags)
    tmp = ".studio-" + secrets.token_hex(16)
    try:
        for part in path.parts[:-1]:
            child = os.open(part, flags, dir_fd=parent)
            os.close(parent)
            parent = child
        before = verify(parent, path.name, args["sha256"])
        fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=parent)
        try:
            with os.fdopen(fd, "wb") as out:
                out.write(data)
                out.flush()
                os.fchmod(fd, before.st_mode & 0o777)
                os.fsync(fd)
            # Recheck content after staging even for same-size, same-mtime rewrites.
            now = verify(parent, path.name, args["sha256"])
            if not os.path.samestat(before, now) or now.st_ctime_ns != before.st_ctime_ns:
                raise ConflictError("File changed during save")
            os.replace(tmp, path.name, src_dir_fd=parent, dst_dir_fd=parent)
        finally:
            try:
                os.unlink(tmp, dir_fd=parent)
            except FileNotFoundError:
                pass
    finally:
        os.close(parent)
    return {"saved": True}


if __name__ == "__main__":
    stream = sys.stdin.buffer
    try:
        request = json.loads(stream.readline())
        result = commit(request["args"], stream.read(LIMIT + 1))
    except ConflictError:
        result = {"error": "远端文件已变化，未覆盖"}
    except (OSError, ValueError):
        result = {"error": "无法写入远端文件，请检查路径、权限和剩余空间"}
    print(json.dumps(result, ensure_ascii=False))
