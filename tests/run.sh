#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
for file in mods/studio/*.js mods/studio-home/*.js mods/studio-popup/*.js; do node --check "$file"; done
node tests/check_imports.cjs
for file in tests/*.cjs; do [ "$file" = "tests/check_imports.cjs" ] && continue; node "$file"; done
python3 -B tests/test_git_mirror.py
python3 -B tests/test_regressions.py
python3 -B tests/test_reply_files.py
python3 -B tests/test_chat.py
python3 -B tests/test_remote_reply.py
python3 -B tests/test_transfer.py
python3 -B tests/test-mirror-save.py
python3 -B tests/test_slides.py
python3 -B tests/test_icons.py
python3 -B tests/test_runtime_dormancy.py
python3 -B tests/test_mcode_sleep.py
python3 -B tests/test_runtime_ctl.py
python3 -B tests/test_runtime_resume_backoff.py
python3 -B tests/test_runtime_osc_resume.py
if test "$(uname)" = Darwin; then
  python3 -B tests/test_lid.py
  python3 -B tests/install_check.py
fi
