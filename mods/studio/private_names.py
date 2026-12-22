"""Shared filename exclusions for automatic previews and file uploads."""
import re

PRIVATE = re.compile(
    r"(?:^|[._-])(?:auth|credentials?|secrets?|passwords?|passwd|tokens?|api[_-]?key|"
    r"access[_-]?key|private[_-]?key|cookies?|keychain|id_rsa|id_ed25519|id_ecdsa|env)(?:$|[._-])",
    re.I)
