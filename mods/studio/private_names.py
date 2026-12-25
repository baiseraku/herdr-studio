"""Shared path policy for uploads, mirror previews and Git patches."""
from pathlib import PurePosixPath
import re

_CAMEL = re.compile(r"(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])")
_SECRET = re.compile(
    r"(?:^|[^a-z])(?:auth|env|credentials?|secrets?|passwords?|passwd|tokens?|api[_-]?key|"
    r"access[_-]?key|private[_-]?key|service[_-]?account|cookies?|keychain|"
    r"id_(?:rsa|dsa|ed25519|ecdsa)|authorized[_-]?keys|htpasswd)"
    r"(?:$|[^a-z])"
)
_PROJECT_FILES = {'.gitignore', '.gitattributes', '.editorconfig', '.dockerignore'}
ALLOWED_HIDDEN_DIRS = {'.github', '.cache'}
_WORKTREE_DIR = re.compile(r"^\.[^/]+\.studio-[0-9a-f]{32}$")
_KEY_EXTENSIONS = ('.pem', '.key', '.p12', '.pfx', '.kdbx', '.p8', '.jks', '.keystore', '.ppk', '.ovpn')
_PUBLIC_NAMES = {'env.json', 'token.md', 'token.markdown',
                 'auth.js', 'auth.jsx', 'auth.ts', 'auth.tsx', 'auth.py', 'auth.swift'}


def _secret_segment(part):
    name = part.lower()
    normalized = _CAMEL.sub('_', part).lower()
    return name.endswith(_KEY_EXTENSIONS) or bool(_SECRET.search(normalized))


def _allowed_hidden_ancestor(part):
    return part.lower() in ALLOWED_HIDDEN_DIRS or bool(_WORKTREE_DIR.fullmatch(part))


def private_path(path):
    """Check a root-relative path (or filename) against the private-path policy."""
    parts = PurePosixPath(path).parts
    for index, part in enumerate(parts):
        if part == '/':
            continue
        name = part.lower()
        leaf = index == len(parts) - 1
        if name.startswith('.'):
            if leaf and name in _PROJECT_FILES:
                continue
            if not leaf and name in ALLOWED_HIDDEN_DIRS:
                continue
            return True
        if leaf and name in _PUBLIC_NAMES:
            continue
        if _secret_segment(part):
            return True
    return False


def private_absolute_path(path):
    """Check an absolute path without a known workspace root."""
    p = PurePosixPath(path)
    if not p.is_absolute():
        return private_path(p)
    parts = [part for part in p.parts if part != '/']
    if not parts:
        return False
    if private_path(parts[-1]):
        return True
    for part in parts[:-1]:
        if part.startswith('.'):
            if _allowed_hidden_ancestor(part) and not _secret_segment(part):
                continue
            return True
        if _secret_segment(part):
            return True
    return False
