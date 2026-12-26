"""Binary I/O shared by Studio's local copy, Ferret and native Herdr endpoints."""
import errno
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import secrets
import stat
import sys
from contextlib import contextmanager


class TransferError(Exception):
    pass


def digest(data):
    return hashlib.sha256(data).hexdigest()


def open_source(source, root=None):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
    if root is None:
        return os.open(source, flags)
    root, source = Path(root), Path(source)
    if (root.anchor != "/" or root == Path("/") or root not in source.parents
            or ".." in source.parts):
        raise TransferError("文件超出工作区")
    # Pin each directory, including the workspace itself. A name can change
    # between discovery and a later tab click, refresh or page turn.
    directory = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open("/", directory)
    try:
        for part in source.parts[1:-1]:
            child = os.open(part, directory, dir_fd=parent)
            os.close(parent)
            parent = child
        return os.open(source.name, flags, dir_fd=parent)
    finally:
        os.close(parent)


def chunks(source, limit=None, root=None):
    fd = open_source(source, root)
    with os.fdopen(fd, "rb") as stream:
        before = os.fstat(fd)
        if not stat.S_ISREG(before.st_mode):
            raise TransferError("只支持普通文件")
        if limit is not None and before.st_size > limit:
            raise TransferError("文件超过传输上限")
        size = 0
        while True:
            block = stream.read(1024 * 1024)
            if not block:
                break
            size += len(block)
            if size > before.st_size:
                raise TransferError("传输期间源文件已变化")
            yield block
        after = os.fstat(fd) if root is not None else os.stat(source, follow_symlinks=False)
        if (size != before.st_size or before.st_ctime_ns != after.st_ctime_ns
                or not os.path.samestat(before, after)):
            raise TransferError("传输期间源文件已变化")


@contextmanager
def destination(root, relative):
    path = PurePosixPath(relative)
    if path.is_absolute() or not path.parts or ".." in path.parts:
        raise TransferError("目标路径无效")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    parent = os.open(root, flags)
    try:
        for part in path.parts[:-1]:
            child = os.open(part, flags, dir_fd=parent)
            os.close(parent)
            parent = child
        try:
            os.stat(path.name, dir_fd=parent, follow_symlinks=False)
        except FileNotFoundError:
            yield parent, path.name
        else:
            raise FileExistsError(path.name)
    finally:
        os.close(parent)


def publish(root, relative, blocks):
    # A hard link publishes the complete file in one operation, even if another
    # program creates the destination after our initial check.
    with destination(root, relative) as (parent, name):
        tmp = ".studio-" + secrets.token_hex(16)
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
        try:
            with os.fdopen(fd, "wb") as out:
                for block in blocks:
                    out.write(block)
                out.flush()
                os.fsync(fd)
            os.link(tmp, name, src_dir_fd=parent, dst_dir_fd=parent, follow_symlinks=False)
        except OSError as exc:
            if exc.errno in (errno.EPERM, errno.ENOTSUP, errno.EXDEV):
                raise TransferError("目标文件系统不支持安全发布（硬链接），未写入") from exc
            raise
        finally:
            try:
                os.unlink(tmp, dir_fd=parent)
            except FileNotFoundError:
                pass


def receive(args, data):
    if digest(data) != args["digest"]:
        return {"error": "上传数据不完整"}
    try:
        publish(args["root"], args["relative"], (data,))
        return {"saved": True}
    except TransferError as exc:
        return {"error": str(exc)}
    except FileExistsError:
        return {"error": "同名文件已存在，未覆盖"}
    except OSError:
        return {"error": "无法写入远程目录，请检查路径、权限和剩余空间"}


if __name__ == "__main__":
    stream = sys.stdin.buffer
    # Ferret frames its arguments on stdin. hc exec passes a JSON argument.
    args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else json.loads(stream.readline())["args"]
    if "source" in args:
        blob = b"".join(chunks(Path(args["source"]), args["limit"], args.get("previewRoot")))
        sys.stdout.buffer.write(hashlib.sha256(blob).digest() + blob)
    else:
        limit = int(args.get("limit", 100 * 1024 * 1024))
        if limit <= 0 or limit > 100 * 1024 * 1024:
            print(json.dumps({"error": "传输上限无效"}))
        else:
            data = stream.read(limit + 1)
            if len(data) > limit:
                print(json.dumps({"error": "文件超过传输上限"}))
            else:
                print(json.dumps(receive(args, data)))
