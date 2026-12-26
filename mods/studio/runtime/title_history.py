"""Read recent, completed turns from the registered session, without a transcript cache."""
from collections import deque
from contextlib import closing
import json
import os
from pathlib import Path
import re
import sqlite3
import stat

from . import history, store

TAIL_BYTES = 8 * 1024 * 1024
LINE_BYTES = 512 * 1024


def events(path, root):
    if path.is_symlink() or root.resolve() not in path.resolve().parents:
        return
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            return
        start = max(0, info.st_size - TAIL_BYTES)
        stream.seek(start)
        data = stream.read(TAIL_BYTES)
    # A partial first or last record may contain a fragment of a tool result.
    lines = data.split(b'\n')
    for raw in lines[int(bool(start)):-1]:
        if not raw or len(raw) > LINE_BYTES:
            continue
        try:
            event = json.loads(raw)
        except (ValueError, RecursionError):
            continue
        if isinstance(event, dict):
            yield event
    if lines[-1]:
        yield None  # Writer is in the middle of a record.


def excerpt(text):
    if not isinstance(text, str):
        return ''
    text = re.sub(r'```.*?(?:```|\Z)', ' ', text, flags=re.S)
    text = re.sub(r'(?i)\b(?:sk-[\w-]{12,}|bearer\s+\S+|(?:api[_-]?key|password|token)\s*[:=]\s*\S+)',
                  '[已隐藏]', text)
    return ' '.join(text.split())[:480]


def blocks(content):
    if not isinstance(content, list):
        return ''
    return ''.join(c['text'] for c in content if isinstance(c, dict)
                   and c.get('type') in ('text', 'Text') and isinstance(c.get('text'), str))


def codex_turns(records, sid):
    # Use structured user events only. Raw response_item user messages also
    # contain environment context, injected instructions and tool wrappers.
    user = answer = turn = None
    pending = False
    for record in records:
        if record is None:
            yield None
            return
        if record.get('type') != 'event_msg':
            continue
        event = record.get('payload')
        if not isinstance(event, dict):
            continue
        kind = event.get('type')
        if kind in ('task_started', 'turn_aborted'):
            pending = kind == 'task_started'
            user = answer = None
            turn = event.get('turn_id')
        elif kind == 'item_completed':
            if event.get('thread_id', sid) != sid:
                continue
            item = event.get('item') or {}
            if item.get('type') == 'UserMessage':
                pending = True
                user, answer = excerpt(blocks(item.get('content'))), None
                turn = event.get('turn_id')
            elif item.get('type') == 'AgentMessage' and item.get('phase') == 'final_answer':
                if turn == event.get('turn_id'):
                    answer = excerpt(blocks(item.get('content')))
        elif kind == 'user_message':
            pending = True
            user, answer = excerpt(event.get('message')), None
        elif kind == 'agent_message' and event.get('phase') == 'final_answer':
            answer = excerpt(event.get('message'))
        elif kind == 'task_complete':
            pending = False
            if user and (not turn or event.get('turn_id', turn) == turn):
                yield user, answer or excerpt(event.get('last_agent_message'))
            user = answer = turn = None
    if pending:
        yield None


def mcode_path(row):
    sid = row['sessionId']
    if not re.fullmatch(r'mvs_[0-9a-f]{32}', sid):
        return None
    root = Path(row['runtime']) / 'v2'
    db = root / 'sqlite/runtime-state.sqlite'
    with closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True, timeout=0.3)) as conn:
        result = conn.execute(
            """SELECT history_relative_dir FROM local_runtime_sessions
               WHERE session_id=? AND workspace_dir=? AND archived=0 AND status='idle'""",
            (sid, row['cwd']),
        ).fetchone()
    if not result or not result[0]:
        return None
    sessions = (root / 'sessions').resolve()
    folder = (sessions / result[0]).resolve()
    if sessions not in folder.parents:
        return None
    manifest = json.loads(store.read_file(folder / 'manifest.json'))
    if manifest.get('sessionId') == sid:
        return folder / 'messages.jsonl'
    return None


def mcode_turns(records):
    user = turn = None
    for record in records:
        if record is None:
            yield None
            return
        message = record.get('message')
        if not isinstance(message, dict):
            continue
        if message.get('role') == 'user':
            user, turn = None, record.get('turn_id')
            # MiniMax prefixes host context. Only take the canonical input
            # range (UTF-16 offsets), ignoring synthetic users without it.
            span = message.get('canonicalTextRange') or {}
            start, end = span.get('startOffset'), span.get('endOffset')
            if not isinstance(start, int) or not isinstance(end, int):
                continue
            text = blocks(message.get('content')).encode('utf-16-le')
            if 0 <= start < end <= len(text) // 2:
                user = excerpt(text[2*start:2*end].decode('utf-16-le'))
        elif (user and turn and record.get('turn_id') == turn
              and message.get('role') == 'assistant' and message.get('stopReason') == 'stop'):
            yield user, excerpt(blocks(message.get('content')))
            user = turn = None
    if user:
        yield None


def recent(row, count):
    """None means the newest turn is still being written. Don't send older pairs."""
    sid = row.get('sessionId')
    if not sid:
        return []
    if row['agent'] == 'codex':
        root = Path(row['codexHome'])
        path = history.codex_rollout_path(root, sid)
        if not path:
            return []
        pairs = codex_turns(events(path, root / 'sessions'), sid)
    elif row['agent'] == 'mcode':
        path = mcode_path(row)
        if not path:
            return []
        pairs = mcode_turns(events(path, path.parent))
    else:
        return []
    tail = deque(pairs, maxlen=count)
    if tail and tail[-1] is None:
        return None
    return [dict(user=user, assistant=answer) for user, answer in tail]
