"""Apply the Studio line icons through Herdr's program table, keeping launch commands."""
import json
import os
from pathlib import Path
import shutil
import tempfile
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
HOME = Path.home()/'.config/herdr-app'
ICONS = Path('mods/studio/harness')
REQUIRED = set('''amp antigravity claude codex copilot crush cursor dsh-tui gemini goose
                  grok hermes kimi kiro mcode omp opencode pi pig qoder'''.split())


def replace_file(path, data):
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        staged = Path(temp)/path.name
        staged.write_bytes(data)
        staged.chmod(0o600)
        os.replace(staged, path)


def apply_icons(home=HOME):
    table = home/'programs.json'
    if table.is_symlink():
        raise ValueError('programs.json 是符号链接，请先核对配置位置')
    before = table.read_bytes() if table.exists() else None
    data = json.loads(before) if before is not None else {}
    if not isinstance(data,dict) or not isinstance(data.get('programs',{}),dict):
        raise ValueError('programs.json 及 programs 必须为对象')
    programs = data.setdefault('programs', {})
    if not all(isinstance(entry,dict) for entry in programs.values()):
        raise ValueError('programs 中的程序配置必须为对象')
    sources = sorted((ROOT/ICONS).glob('*.svg'))
    missing = REQUIRED.difference(src.stem for src in sources)
    if missing:
        raise FileNotFoundError('缺少 Studio 图标 ' + ', '.join(sorted(missing)))
    images = {src:src.read_bytes() for src in sources}
    if any(not raw.strip() for raw in images.values()):
        raise ValueError('Studio 图标文件为空')
    folder = home/ICONS
    if folder.is_symlink() or not folder.resolve().is_relative_to(home.resolve()):
        raise ValueError('图标目录无效或为符号链接')
    pending_icons = {}
    for src, raw in images.items():
        dest = folder/src.name
        if dest.is_symlink() or not dest.resolve().is_relative_to(home.resolve()):
            raise ValueError(f'图标目标无效或为符号链接 {dest}')
        if not dest.is_file() or raw != dest.read_bytes():
            pending_icons[dest] = raw
        entry = programs.setdefault(src.stem, {})
        entry.update(icon=str(ICONS/src.name), tint=True)

    table_changed = before is None or json.loads(before) != data
    if not table_changed and not pending_icons:
        return None
    if table.is_symlink() or (table.read_bytes() if table.exists() else None) != before:
        raise RuntimeError('Herdr 配置已变化，已暂停图标更新')
    backup = None
    if table_changed and before is not None:
        backups_root = home/'backups'
        backups_root.mkdir(parents=True, exist_ok=True)
        os.chmod(backups_root, 0o700)
        backup_dir = backups_root/('studio-icons-'+uuid4().hex)
        backup_dir.mkdir(mode=0o700)
        os.chmod(backup_dir, 0o700)
        backup = backup_dir/'programs.json'
        shutil.copy2(table, backup)
    folder.mkdir(parents=True, exist_ok=True)
    for dest, raw in pending_icons.items():
        replace_file(dest, raw)
    if table_changed:
        after = (json.dumps(data, ensure_ascii=False, indent=2)+'\n').encode()
        replace_file(table, after)
    return backup


if __name__=='__main__':
    saved = apply_icons()
    if saved:
        print('原配置已备份到', saved)
