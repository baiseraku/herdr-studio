"""One explicit transfer per invocation. File contents never pass through JS."""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import signal
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ferret_bridge
from transfer_io import chunks, digest, publish, TransferError
from private_names import private_absolute_path, private_path

FERRET_LIMIT = 100 * 1024 * 1024
HC_LIMIT = 8 * 1024 * 1024 - 32
ENDPOINT = Path(__file__).with_name("transfer_io.py")
_STDLIB_RUN = subprocess.run


def _run_native(argv, *, input, timeout):
    if subprocess.run is not _STDLIB_RUN:
        return subprocess.run(argv, input=input, capture_output=True, timeout=timeout)
    proc = subprocess.Popen(
        argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        start_new_session=True,
    )
    try:
        stdout, stderr = proc.communicate(input=input, timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            proc.communicate(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        raise
    except BaseException:
        if proc.poll() is None:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            proc.wait()
        raise
    return subprocess.CompletedProcess(argv, proc.returncode, stdout, stderr)


def upload_data(source, limit):
    actual = source.resolve(strict=True)
    if private_absolute_path(source) or private_absolute_path(actual):
        raise TransferError("不上传敏感文件")
    return b"".join(chunks(source, limit))


def confirmed(response):
    result = json.loads(response)
    if result.get("saved") is not True:
        raise TransferError(result.get("error") or "远端未确认写入，请刷新核对")


def ferret(op, source, target, context):
    if not ferret_bridge.available():
        raise TransferError("未安装支持远程镜像传输的 Ferret")
    local_root = context["localRoot"]
    identifier = context["id"]
    binding_key = context.get("binding")
    try:
        info = ferret_bridge.call_json("detect", {"cwd": local_root}, timeout=8).get("mirror")
    except ferret_bridge.BridgeError as exc:
        raise TransferError(str(exc)) from exc
    if not info or info.get("id") != identifier or info.get("binding") != binding_key:
        raise TransferError("镜像绑定已变化，请重新打开工作区")
    root = PurePosixPath(info["root"])
    if op == "download":
        src = PurePosixPath(str(source))
        if not src.is_absolute() or ".." in src.parts or root not in src.parents:
            raise TransferError("超出镜像范围")
        if private_path(src.relative_to(root)):
            raise TransferError("不下载敏感文件")
        try:
            _, data = ferret_bridge.call_fetch(
                {
                    "cwd": local_root, "id": identifier, "binding": binding_key,
                    "path": str(source), "limit": FERRET_LIMIT,
                },
                timeout=145,
            )
        except ferret_bridge.BridgeError as exc:
            raise TransferError(str(exc)) from exc
        publish(target.parent.resolve(strict=True), target.name, (data,))
        return
    if not info.get("writable"):
        raise TransferError("镜像不可写")
    dst = PurePosixPath(str(target))
    if not dst.is_absolute() or ".." in dst.parts or root not in dst.parents:
        raise TransferError("超出镜像范围")
    rel_path = dst.relative_to(root)
    if private_path(rel_path):
        raise TransferError("不上传到敏感路径")
    rel = str(rel_path)
    data = upload_data(source, FERRET_LIMIT)
    args = {"root": info["root"], "relative": rel, "digest": digest(data), "limit": FERRET_LIMIT}
    try:
        reply = ferret_bridge.call_json(
            "upload",
            {
                "cwd": local_root, "id": identifier, "binding": binding_key,
                "path": str(target), "sourcePath": str(source.resolve(strict=True)),
                "program": ENDPOINT.read_text(encoding="utf-8"), "args": args,
                "limit": FERRET_LIMIT,
            },
            binary=data, timeout=145,
        )
    except ferret_bridge.BridgeError as exc:
        raise TransferError(str(exc)) from exc
    confirmed(reply["output"])


def native(op, source, target, machine, preview_root=None, limit=HC_LIMIT):
    if (not isinstance(machine, str) or not machine or machine.startswith("-")
            or any(c.isspace() or ord(c) < 32 for c in machine)):
        raise TransferError("目标机器名称无效")
    # hc file read is text-only. hc exec preserves binary stdin and stdout.
    hc = Path.home() / ".local/bin/hc"
    argv = [str(hc) if hc.is_file() else shutil.which("hc") or "hc", "exec",
            "--on", machine, "--timeout", "120", "-i", "--", "python3", "-I", "-B",
            "-c", ENDPOINT.read_text(encoding="utf-8")]
    if op == "download":
        if private_absolute_path(source):
            raise TransferError("不下载敏感文件")
        args = {"source": str(source), "limit": min(limit, HC_LIMIT)}
        if preview_root is not None:
            args["previewRoot"] = str(preview_root)
        data = b""
    else:
        if private_absolute_path(target):
            raise TransferError("不上传到敏感路径")
        data = upload_data(source, HC_LIMIT)
        args = {"root": str(target.parent), "relative": target.name, "digest": digest(data), "limit": HC_LIMIT}
    result = _run_native([*argv, json.dumps(args)], input=data, timeout=145)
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
        native(op, source, target, context["on"], context.get("previewRoot"),
               context.get("previewLimit", HC_LIMIT))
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
        if type(exc).__name__ in ("PreviewError", "BridgeError"):
            response = {"error": str(exc)}
        else:
            response = {"error": "传输未确认，请检查文件是否变化、路径限制和远端连接"}
    print(json.dumps(response, ensure_ascii=False))
