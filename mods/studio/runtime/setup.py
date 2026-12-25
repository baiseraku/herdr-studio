"""Configure Herdr programs.json, helper templates and optional SessionStart hooks."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import uuid

if not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    __package__ = "runtime"

from . import history, session_hook, store

PROGRAMS = {"codex": "codex", "antigravity": "agy", "mcode": "mcode"}


def _template_dir():
    return Path(__file__).resolve().parents[1] / "templates"


def configure_herdr(home=None, *, launcher=None, hooks=False):
    root = Path(home) if home else Path.home()
    entry = Path(launcher) if launcher else Path(__file__).resolve().with_name("agent_launcher.py")
    if not entry.is_file():
        raise FileNotFoundError(f"未找到 Studio 启动器: {entry}")
    config = root / ".config"
    menu = config / "herdr-app/programs.json"
    templates = config / "herdr-core/templates"
    backup_dir = config / "herdr-app/backups" / ("studio-runtime-" + uuid.uuid4().hex)
    data = json.loads(menu.read_text(encoding="utf-8")) if menu.is_file() else {}
    programs = data.setdefault("programs", {})
    files = {}
    tdir = _template_dir()
    for key, agent in PROGRAMS.items():
        command = ["/usr/bin/python3", "-I", "-B", str(entry), agent]
        programs.setdefault(key, {})["run"] = command
        src = tdir / f"{agent}.md"
        rendered = src.read_text(encoding="utf-8").replace("{LAUNCHER}", str(entry))
        files[templates / f"{agent}.md"] = rendered.encode("utf-8")
    files[menu] = (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode("utf-8")

    changed = {}
    for path, raw in files.items():
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise ValueError(f"配置路径冲突 {path}")
        if path.exists():
            if path.read_bytes() == raw:
                continue
            backup_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
            shutil.copy2(path, backup_dir / path.name)
        changed[path] = raw
    for path, raw in changed.items():
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".stage-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(raw)
                stream.flush()
                os.fsync(fd)
            os.replace(tmp, path)
            store.sync_dir(path.parent)
        finally:
            Path(tmp).unlink(missing_ok=True)

    result = {"updated": len(changed), "backup": str(backup_dir) if backup_dir.is_dir() else None}
    if hooks:
        hook_script = Path(__file__).resolve().with_name("session_hook.py")
        codex_dir = store.codex_home_path() if (home is None or os.environ.get("CODEX_HOME")) else root / ".codex"
        mcode_dir = (
            Path(history.mcode_runtime(os.environ))
            if (home is None or os.environ.get("MINIMAX_DATA_DIR") or os.environ.get("MAVIS_DATA_DIR"))
            else root / ".minimax"
        )
        result["codexHook"] = session_hook.install_codex(codex_dir, hook_script)
        try:
            result["mcodeHook"] = session_hook.install_mcode(mcode_dir, hook_script)
        except ValueError as exc:
            result["mcodeHook"] = False
            result["mcodeHookSkipped"] = str(exc)
    return result


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--home")
    parser.add_argument("--hooks", action="store_true")
    args = parser.parse_args(argv)
    print(json.dumps(configure_herdr(args.home, hooks=args.hooks), ensure_ascii=False))


if __name__ == "__main__":
    main()
