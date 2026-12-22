#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
for file in mods/studio/*.js; do node --check "$file"; done
for file in tests/*.cjs; do node "$file"; done
python3 -B tests/test_regressions.py
if test -d /Applications/Ferret.app/Contents/Resources/remote_mcp; then
  python3 -B tests/test-mirror-save.py
fi
if test "$(uname)" = Darwin; then
  python3 -B tests/install_check.py
fi
