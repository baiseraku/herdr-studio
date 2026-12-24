"""Client for Ferret's public mirror_bridge.py CLI (protocol v1).

Studio never imports Ferret's internal Python packages or reads its config.json.
"""
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess

DEFAULT_BRIDGE = Path("/Applications/Ferret.app/Contents/Resources/remote_mcp/mirror_bridge.py")


class BridgeError(Exception):
    def __init__(self, message, code="error"):
        super().__init__(message)
        self.code = code


def bridge_path():
    override = os.environ.get("FERRET_MIRROR_BRIDGE")
    path = Path(override).expanduser() if override else DEFAULT_BRIDGE
    try:
        info = path.lstat()
    except OSError:
        return None
    if not stat.S_ISREG(info.st_mode):
        return None
    return path


def available():
    return bridge_path() is not None


def _run(op, payload, binary=b"", timeout=90):
    path = bridge_path()
    if path is None:
        raise BridgeError("未安装支持镜像接口的 Ferret", "unavailable")
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8") + (b"\n" + binary if binary else b"")
    try:
        proc = subprocess.run(
            ["/usr/bin/python3", "-I", "-B", str(path), op],
            input=data, capture_output=True, timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise BridgeError("远程操作超时，请检查连接后重试", "timeout") from None
    return proc.returncode, proc.stdout


def call_json(op, payload, binary=b"", timeout=90):
    _, stdout = _run(op, payload, binary=binary, timeout=timeout)
    try:
        reply = json.loads(stdout.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise BridgeError("无法解析 Ferret 镜像响应", "error") from None
    if not isinstance(reply, dict) or not reply.get("ok"):
        raise BridgeError(
            reply.get("error") if isinstance(reply, dict) and reply.get("error") else "远程操作失败",
            reply.get("code", "error") if isinstance(reply, dict) else "error",
        )
    return reply


def call_fetch(payload, timeout=120):
    code, stdout = _run("fetch", payload, timeout=timeout)
    head, sep, body = stdout.partition(b"\n")
    try:
        meta = json.loads(head.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise BridgeError("无法解析 Ferret 镜像响应", "error") from None
    if code != 0 or not isinstance(meta, dict) or not meta.get("ok") or not sep:
        raise BridgeError(
            meta.get("error") if isinstance(meta, dict) and meta.get("error") else "远程读取失败",
            meta.get("code", "error") if isinstance(meta, dict) else "error",
        )
    if len(body) != meta.get("size") or hashlib.sha256(body).hexdigest() != meta.get("sha256"):
        raise BridgeError("远程数据不完整或校验失败", "error")
    return meta, body
