"""Herdr Core OSC 7577 resume reporting and one-shot keep registration."""
from base64 import b64encode
from hashlib import sha256
import os
import re
import time

from . import history, store


def format_osc7577(pid, args, token, now=None):
    argv = ",".join(b64encode(os.fsencode(arg)).decode("ascii") for arg in args)
    body = f"pid={int(pid)}:time={int(now if now is not None else time.time())}:argv={argv}"
    signature = sha256(f"{body}:{token}".encode("utf-8")).hexdigest()
    return f"\x1b]7577;{body}:mac={signature}\x1b\\"


def emit(sequence):
    view = memoryview(sequence.encode("ascii"))
    written = 0
    total = len(view)
    while written < total:
        try:
            n = os.write(1, view[written:])
        except InterruptedError:
            continue
        except OSError:
            return False
        if n <= 0:
            return False
        written += n
    return True


def codex_initial_session(args):
    tokens = args[:args.index("--")] if "--" in args else args
    for i, arg in enumerate(tokens):
        if arg == "resume" and i + 1 < len(tokens):
            try:
                return store.session_uuid(tokens[i + 1])
            except store.StoreError:
                continue
    return None


def resume_command(agent, launcher_script, raw_args, sid, cwd, helper_options=None):
    if not sid or agent not in store.AGENTS:
        return None
    if agent == "codex":
        try:
            uid = store.session_uuid(sid)
        except store.StoreError:
            return None
        options = history.codex_safe_args(raw_args, cwd)
        if options is None:
            return None
        if helper_options and "effort" in helper_options:
            effort = helper_options["effort"]
            options.extend(["-c", f'model_reasoning_effort="{effort}"'])
        options.extend(["resume", uid])
        return ["/usr/bin/python3", "-I", "-B", str(launcher_script), "codex", *options]
    args = history.resume_args(agent, raw_args, sid)
    if not args:
        return None
    return ["/usr/bin/python3", "-I", "-B", str(launcher_script), agent, *args]


def enable_keep(address, *, attempts=5, delay=0.5, stop=None):
    if not isinstance(address, str) or not re.fullmatch(r"t[0-9a-z]+", address):
        return False
    total = max(1, attempts)
    for attempt in range(total):
        if stop is not None and stop():
            return False
        try:
            result = store.rpc("terminal.keep", dict(terminal=address, keep=True), timeout=2)
            if isinstance(result, dict) and result.get("keep"):
                return True
        except (OSError, ValueError, TypeError, store.StoreError):
            pass
        if attempt + 1 < total:
            wait_s = delay * (2 ** min(attempt, 2))
            if stop is None:
                time.sleep(wait_s)
            else:
                deadline = time.monotonic() + wait_s
                while True:
                    if stop():
                        return False
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        break
                    time.sleep(min(0.05, remaining))
    return False
