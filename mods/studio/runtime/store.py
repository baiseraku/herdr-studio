"""Unified session store, private filesystem primitives and Herdr Core RPC."""
from contextlib import contextmanager, nullcontext
import ctypes
import fcntl
import json
import os
from pathlib import Path
import re
import socket
import stat
import tempfile
import time
import uuid

AGENTS = ("codex", "agy", "mcode")
_GETPEEREID = None


def _getpeereid():
    global _GETPEEREID
    if _GETPEEREID is None:
        fn = ctypes.CDLL(None).getpeereid
        fn.argtypes = [ctypes.c_int, ctypes.POINTER(ctypes.c_uint), ctypes.POINTER(ctypes.c_uint)]
        fn.restype = ctypes.c_int
        _GETPEEREID = fn
    return _GETPEEREID


class StoreError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def agent_state(state):
    return "idle" if state == "done" else state


def codex_home_path(home=None):
    return Path(home or os.getenv("CODEX_HOME") or Path.home() / ".codex").expanduser()


def valid_instance(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", value):
        raise StoreError("invalid_instance")
    return value


def session_uuid(value):
    try:
        parsed = uuid.UUID(value)
        if str(parsed) == value.lower():
            return str(parsed)
    except (ValueError, AttributeError, TypeError):
        pass
    raise StoreError("invalid_session")


def directory(path, private=True):
    path = Path(path).absolute()
    if ".." in path.parts:
        raise StoreError("unsafe_path")
    for part in (*reversed(path.parents), path):
        if part.is_symlink() and str(part) not in ("/tmp", "/var", "/etc"):
            raise StoreError("unsafe_path")
    if private:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise StoreError("unsafe_directory")
    if private and stat.S_IMODE(info.st_mode) != 0o700:
        path.chmod(0o700)
    return path


def _regular(info):
    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
            or info.st_nlink != 1):
        raise StoreError("unsafe_file")


def read_file(path, optional=False, private=False):
    try:
        _regular(Path(path).lstat())
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        if optional:
            return None
        raise StoreError("missing_file") from None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        _regular(info)
        if private and stat.S_IMODE(info.st_mode) != 0o600:
            raise StoreError("unsafe_permissions")
        return stream.read()


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_file(path, value):
    path = Path(path)
    if path.is_symlink():
        raise StoreError("unsafe_path")
    if path.exists():
        _regular(path.lstat())
    if not isinstance(value, bytes):
        value = json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8")
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".stage-")
    try:
        with os.fdopen(fd, "wb") as stream:
            os.fchmod(fd, 0o600)
            stream.write(value)
            stream.flush()
            os.fsync(fd)
        os.replace(tmp, path)
        sync_dir(path.parent)
    finally:
        Path(tmp).unlink(missing_ok=True)


@contextmanager
def locked(path, wait=False):
    path = Path(path)
    if path.is_symlink():
        raise StoreError("unsafe_path")
    fd = os.open(path, os.O_RDWR | os.O_NOFOLLOW | os.O_CREAT | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "r+b") as stream:
        _regular(os.fstat(fd))
        os.fchmod(fd, 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            raise StoreError("store_busy") from None
        yield


def runtime_dir():
    default = Path.home() / "Library/Application Support/Herdr/studio"
    path = Path(os.getenv("STUDIO_RUNTIME_DIR") or default).expanduser().absolute()
    return directory(path, private=not path.exists())


def registry_path():
    return runtime_dir() / "sessions.json"


def lifecycle_lock():
    # Never hold the registry lock across a socket request: launcher updates
    # need it while answering. Serialize dormancy and account-switch calls.
    return locked(runtime_dir() / "lifecycle.lock")


def socket_path(instance_id):
    default = Path.home() / "Library/Caches/Herdr/StudioLaunchers"
    root = Path(os.getenv("STUDIO_LAUNCHERS_DIR") or default).expanduser().absolute()
    return directory(root) / (valid_instance(instance_id) + ".sock")


def not_exited(pid):
    if type(pid) is not int or pid < 2:
        return False
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


def _load_doc(path):
    raw = read_file(path, optional=True, private=True)
    if raw is None:
        return {"version": 1, "instances": {}}
    data = json.loads(raw.decode("utf-8"))
    if isinstance(data, dict) and data.get("version") == 1 and isinstance(data.get("instances"), dict):
        return data
    raise StoreError("invalid_registry")


def load_instances():
    return dict(_load_doc(registry_path())["instances"])


def lookup_instance(instance_id):
    return load_instances().get(valid_instance(instance_id), {})


def update_instance(key, row=None, *, expected=None, prune=True):
    valid_instance(key)
    path = registry_path()
    with locked(path.with_suffix(".lock"), wait=True):
        doc = _load_doc(path)
        entries = doc["instances"]
        if expected is not None and entries.get(key) != expected:
            return False
        if prune:
            entries = {k: v for k, v in entries.items()
                       if k == key or not_exited(v.get("launcherPid"))}
        if row is None:
            entries.pop(key, None)
        else:
            entries[key] = row
        doc["instances"] = entries
        write_file(path, doc)
    return True


def mutate_instance(key, fn):
    """Run fn(entries, key) under the registry lock and persist changes."""
    valid_instance(key)
    path = registry_path()
    with locked(path.with_suffix(".lock"), wait=True):
        doc = _load_doc(path)
        before = json.dumps(doc["instances"], ensure_ascii=False, allow_nan=False, sort_keys=True)
        result = fn(doc["instances"], key)
        after = json.dumps(doc["instances"], ensure_ascii=False, allow_nan=False, sort_keys=True)
        if after != before:
            write_file(path, doc)
        return result


def sleeping(row):
    mark = row.get("studioSleep") or {}
    if not isinstance(mark, dict) or "session" not in mark or "sessionId" not in row:
        return False
    if mark.get("blankMcode") is True:
        if row.get("agent") != "mcode" or row["sessionId"] is not None:
            return False
    elif not row["sessionId"]:
        return False
    return (row.get("state") == "paused" and row.get("childPid") == 0
            and mark["session"] == row["sessionId"]
            and mark.get("address") == row.get("herdrAddress")
            and mark.get("launcher") == row.get("launcherPid")
            and bool(mark.get("created")))


def register_codex_session(instance_id, session_id, cwd=None, herdr_address=None,
                           launcher_pid=None, child_pid=None, generation=None,
                           state=None, codex_home=None, helper_options=None):
    key = valid_instance(instance_id)

    def apply(entries, k):
        row = dict(entries.get(k, {}))
        gen = generation
        if gen is None and session_id is not None:
            gen = os.getenv("STUDIO_CODEX_GENERATION") or os.getenv("FERRET_CODEX_GENERATION")
        current = row.get("generation")
        if session_id is not None:
            if ((current is not None or gen is not None)
                    and (gen is None or current != int(gen) or row.get("state") == "paused")):
                raise StoreError("stale_generation")
            row["sessionId"] = session_uuid(session_id)
        elif gen is not None:
            if current is not None and int(gen) < current:
                raise StoreError("stale_generation")
            row["generation"] = int(gen)
        if helper_options is not None:
            row["helperOptions"] = helper_options
        if state:
            row["state"] = state
        row.setdefault("state", "running")
        row["agent"] = "codex"
        row["controllable"] = True
        actual_home = str(codex_home_path(codex_home).resolve())
        if session_id is not None and row.get("codexHome", actual_home) != actual_home:
            raise StoreError("home_mismatch")
        row["codexHome"] = actual_home
        row.setdefault("sessionId", None)
        address = (herdr_address or row.get("herdrAddress")
                   or os.getenv("HC_TERMINAL_ID") or os.getenv("HERDR_PANE_ID"))
        final_child_pid = child_pid if child_pid is not None else row.get("childPid")
        row.update(
            instanceId=k,
            cwd=str(cwd or row.get("cwd") or os.getcwd()),
            herdrAddress=address,
            launcherPid=launcher_pid or row.get("launcherPid"),
            childPid=final_child_pid,
        )
        if row.get("state") in ("starting", "running") or (final_child_pid and final_child_pid != 0):
            row.pop("studioSleep", None)
        entries[k] = row
        return row

    row = mutate_instance(key, apply)
    return dict(ok=True, **row)


def peer_uid(conn):
    if hasattr(socket, "SO_PEERCRED"):
        raw = conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        return int.from_bytes(raw[4:8], "little", signed=True)
    uid, gid = ctypes.c_uint(), ctypes.c_uint()
    if _getpeereid()(conn.fileno(), ctypes.byref(uid), ctypes.byref(gid)):
        raise StoreError("peer_rejected")
    return uid.value


def receive(conn, deadline=None):
    data = bytearray()
    while len(data) < 8192:
        if deadline is not None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError
            conn.settimeout(remaining)
        chunk = conn.recv(8192 - len(data))
        if not chunk:
            break
        data.extend(chunk)
        if b"\n" in data:
            break
        if data.rstrip().endswith(b"}"):
            try:
                return json.loads(data.decode("utf-8"))
            except ValueError:
                continue
    return json.loads(data.decode("utf-8"))


def control_socket(instance, action, timeout=8.0, expected=None):
    deadline = time.monotonic() + timeout
    path = socket_path(instance)
    info = path.lstat()
    if (not stat.S_ISSOCK(info.st_mode) or info.st_uid != os.getuid()
            or stat.S_IMODE(info.st_mode) != 0o600):
        raise StoreError("unsafe_socket")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(timeout)
        conn.connect(str(path))
        if peer_uid(conn) != os.getuid():
            raise StoreError("peer_rejected")
        request = dict(action=action, timeout=timeout)
        if expected:
            if action == "hibernate":
                request["created"] = expected["created"]
                if expected.get("blankMcode") is True:
                    request["blankMcode"] = True
            for field in ("sessionId", "childPid"):
                key = "expected" + field[0].upper() + field[1:]
                if field in expected or key in expected:
                    request[key] = expected.get(field, expected.get(key))
        conn.sendall((json.dumps(request) + "\n").encode("utf-8"))
        return receive(conn, deadline)


def core_socket():
    if os.getenv("HC_SOCKET"):
        return Path(os.environ["HC_SOCKET"]).expanduser()
    name = os.getenv("HC_SESSION") or "default"
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", name):
        raise ValueError("invalid session")
    root = Path(os.getenv("XDG_STATE_HOME") or Path.home() / ".local/state") / "herdr-core" / name
    lock = root / "core.lock"
    try:
        info = lock.lstat()
    except FileNotFoundError:
        return root / (name + ".sock")
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_size > 4096:
        raise ValueError("invalid core metadata")
    return Path(lock.read_text(encoding="utf-8").strip())


def rpc(method, params, timeout=4, *, send_guard=None):
    # Connect only; never spawn a stopped Core via the CLI.
    path = core_socket()
    info = path.lstat()
    if not path.is_absolute() or not stat.S_ISSOCK(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError("invalid core socket")
    request = dict(jsonrpc="2.0", id=1, method=method, params=params)
    deadline = time.monotonic() + timeout
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(timeout)
        conn.connect(str(path))
        if peer_uid(conn) != os.getuid():
            raise ValueError("core peer rejected")
        payload = json.dumps(request).encode("utf-8") + b"\n"
        with send_guard if send_guard is not None else nullcontext():
            if send_guard is not None:
                conn.settimeout(min(1, timeout))
            conn.sendall(payload)
        data = bytearray()
        while len(data) < 4 * 1024 * 1024:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError
            conn.settimeout(remaining)
            chunk = conn.recv(65536)
            if not chunk:
                break
            data.extend(chunk)
            if b"\n" in chunk:
                break
    reply = json.loads(data.partition(b"\n")[0])
    if not isinstance(reply, dict) or reply.get("id") != 1 or "error" in reply:
        raise ValueError("invalid core response")
    return reply.get("result")


def hc_list(timeout=2):
    return rpc("terminal.list", dict(all=False, labels={}), timeout=timeout)["terminals"]


def hc_get(address, timeout=4):
    return rpc("terminal.get", dict(terminal=address, caller=f"ppid:{os.getppid()}"), timeout=timeout)
