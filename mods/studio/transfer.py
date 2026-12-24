"""One explicit transfer per invocation. File contents never pass through JS."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from transfer_io import chunks, digest, publish, TransferError
from private_names import private_path

FERRET_LIMIT = 100 * 1024 * 1024
HC_LIMIT = 8 * 1024 * 1024 - 32
ENDPOINT = Path(__file__).with_name("transfer_io.py")


def upload_data(source, limit):
    actual = source.resolve(strict=True)
    if private_path(source) or private_path(actual):
        raise TransferError("不上传敏感文件")
    return b"".join(chunks(source, limit))


def confirmed(response):
    result = json.loads(response)
    if result.get("saved") is not True:
        raise TransferError(result.get("error") or "远端未确认写入，请刷新核对")


def ferret(op, source, target, context):
    import mirror as m
    ws = m.registered(context["localRoot"])
    if (not ws or ws.id != context["id"]
            or context.get("binding") != m.remote_save.identity(ws)):
        raise TransferError("镜像绑定已变化，请重新打开工作区")
    path = str(source if op == "download" else target)
    rel = m.relative(ws, path)
    mode = "read" if op == "download" else "write"
    m.binding.check_sandbox(ws.sandbox, mode, path, ws.remote_path)
    if op == "download":
        info = m.remote_ops.stat_many(ws, [rel], regular_only=True)[rel]
        if not info or info["type"] != "file":
            raise TransferError("远端文件不存在或不是普通文件")
        if info["size"] > FERRET_LIMIT:
            raise TransferError("文件超过 Ferret 传输上限 100 MiB")
        data = m.remote_ops.fetch_blob(ws, rel, FERRET_LIMIT, expected=info, regular_only=True)
        publish(target.parent.resolve(strict=True), target.name, (data,))
        return
    if ws.sandbox not in ("workspace-write", "full-access"):
        raise TransferError("镜像不可写")
    m.check_sensitive(source.resolve(strict=True))
    data = upload_data(source, FERRET_LIMIT)
    m.binding.append_audit(ws.mirror_dir, "studio_upload", {"path": rel})
    args = {"root": ws.remote_path, "relative": rel, "digest": digest(data), "limit": FERRET_LIMIT}
    confirmed(m.remote_ops.ssh_pool.run_remote_python(
        ws.probe_host, ENDPOINT.read_text(), "studio_upload", args,
        stdin_bytes=data, timeout=120, retryable=False))


def native(op, source, target, machine):
    if (not isinstance(machine, str) or not machine or machine.startswith("-")
            or any(c.isspace() or ord(c) < 32 for c in machine)):
        raise TransferError("目标机器名称无效")
    # hc file read is text-only. hc exec preserves binary stdin and stdout.
    hc = Path.home()/".local/bin/hc"
    argv = [str(hc) if hc.is_file() else shutil.which("hc") or "hc", "exec",
            "--on", machine, "--timeout", "120", "-i", "--", "python3", "-I", "-B",
            "-c", ENDPOINT.read_text()]
    if op == "download":
        if private_path(source):
            raise TransferError("不下载敏感文件")
        args = {"source": str(source), "limit": HC_LIMIT}
        data = b""
    else:
        if private_path(target):
            raise TransferError("不上传到敏感路径")
        data = upload_data(source, HC_LIMIT)
        args = {"root": str(target.parent), "relative": target.name, "digest": digest(data), "limit": HC_LIMIT}
    result = subprocess.run([*argv, json.dumps(args)], input=data, capture_output=True, timeout=145)
    if result.returncode:
        raise TransferError("Herdr 传输失败，请检查连接、远端 Python 3、权限和文件大小（小于 8 MiB）")
    if op == "download":
        checksum, data = result.stdout[:32], result.stdout[32:]
        if checksum != hashlib.sha256(data).digest():
            raise TransferError("下载数据不完整")
        publish(target.parent.resolve(strict=True), target.name, (data,))
    else:
        confirmed(result.stdout)


def transfer(op, src, dst, context):
    if op not in ("copy", "upload", "download"):
        raise TransferError("不支持的操作")
    if any(not p.startswith("/") or ".." in PurePosixPath(p).parts or
           any(ord(c) < 32 for c in p) for p in (src, dst)):
        raise TransferError("文件路径无效")
    source, target = Path(src), Path(dst)
    if not source.name or not target.name:
        raise TransferError("请选择文件")
    if op != "download" and (source.is_symlink() or not source.is_file()):
        raise TransferError("仅支持普通文件，不支持文件夹或符号链接")
    if op == "copy":
        if context:
            raise TransferError("请重新选择本地目录")
        publish(target.parent.resolve(strict=True), target.name, chunks(source))
    elif context.get("on"):
        native(op, source, target, context["on"])
    elif context.get("id") and context.get("binding"):
        ferret(op, source, target, context)
    else:
        raise TransferError("未绑定远程目录")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        op, src, dst, channel = sys.argv[1:]
        transfer(op, src, dst, json.loads(channel))
        response = {"saved": True}
    except TransferError as exc:
        response = {"error": str(exc)}
    except FileExistsError:
        response = {"error": "同名文件已存在，未覆盖"}
    except PermissionError:
        response = {"error": "没有访问权限或目录只读"}
    except (TimeoutError, subprocess.TimeoutExpired):
        response = {"error": "传输超时，请刷新目录核对结果"}
    except OSError:
        response = {"error": "无法传输，请检查路径、空间和文件系统权限"}
    except ValueError as exc:
        response = {"error": str(exc) or "传输路径或内容受限"}
    except Exception as exc:
        if type(exc).__name__ == "PreviewError":
            response = {"error": str(exc)}
        else:
            response = {"error": "传输未确认，请检查文件是否变化、路径限制和远端连接"}
    print(json.dumps(response, ensure_ascii=False))
