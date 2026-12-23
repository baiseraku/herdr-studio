"""Shared path policy for uploads, mirror previews and Git patches."""
from pathlib import PurePosixPath
import re

_SECRET = re.compile(
    r"(?:^|[._-])(?:auth|env|credentials?|secrets?|passwords?|passwd|tokens?|api[_-]?key|"
    r"access[_-]?key|private[_-]?key|cookies?|keychain|id_(?:rsa|dsa|ed25519|ecdsa))"
    r"(?:$|[._-])", re.I)
_PROJECT_FILES = {'.gitignore', '.gitattributes', '.editorconfig', '.dockerignore'}
_KEY_EXTENSIONS = ('.pem', '.key', '.p12', '.pfx', '.kdbx')
_PUBLIC_NAMES = {'env.json', 'token.md', 'token.markdown',
                 'auth.js', 'auth.jsx', 'auth.ts', 'auth.tsx', 'auth.py', 'auth.swift'}


def private_path(path):
    parts = PurePosixPath(path).parts
    for index, part in enumerate(parts):
        name = part.lower()
        leaf = index == len(parts)-1
        if name.startswith('.'):
            if leaf and name in _PROJECT_FILES:
                continue
            if not leaf and name in ('.github', '.cache'):
                continue
            return True
        if leaf and name in _PUBLIC_NAMES:
            continue
        if name.endswith(_KEY_EXTENSIONS) or _SECRET.search(name):
            return True
    return False
