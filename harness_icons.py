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


def _check_regular_target(path, home_resolved, label):
    if path.is_symlink() or (path.exists() and not path.is_file()):
        raise ValueError(f'{label}无效或不是普通文件 {path}')
    if not path.resolve().is_relative_to(home_resolved):
        raise ValueError(f'{label}在配置目录外 {path}')


def _check_dir_target(path, home_resolved, label):
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        raise ValueError(f'{label}无效或为符号链接 {path}')
    if not path.resolve().is_relative_to(home_resolved):
        raise ValueError(f'{label}在配置目录外 {path}')


def apply_icons(home=HOME):
    home_resolved = home.resolve()
    table = home/'programs.json'
    _check_regular_target(table, home_resolved, 'programs.json ')
    before = table.read_bytes() if table.exists() else None
    data = json.loads(before) if before is not None else {}
    if not isinstance(data, dict) or not isinstance(data.get('programs', {}), dict):
        raise ValueError('programs.json 及 programs 必须为对象')
    table_changed = before is None or 'programs' not in data
    programs = data.setdefault('programs', {})
    if not all(isinstance(entry, dict) for entry in programs.values()):
        raise ValueError('programs 中的程序配置必须为对象')
    sources = sorted((ROOT/ICONS).glob('*.svg'))
    missing = REQUIRED.difference(src.stem for src in sources)
    if missing:
        raise FileNotFoundError('缺少 Studio 图标 ' + ', '.join(sorted(missing)))
    images = {src: src.read_bytes() for src in sources}
    if any(not raw.strip() for raw in images.values()):
        raise ValueError('Studio 图标文件为空')
    folder = home/ICONS
    _check_dir_target(folder, home_resolved, '图标目录')
    backups_root = home/'backups'
    _check_dir_target(backups_root, home_resolved, '备份目录')
    pending_icons = {}
    for src, raw in images.items():
        dest = folder/src.name
        _check_regular_target(dest, home_resolved, '图标目标')
        if not dest.exists() or dest.stat().st_size != len(raw) or raw != dest.read_bytes():
            pending_icons[dest] = raw
        icon_rel = str(ICONS/src.name)
        entry = programs.get(src.stem)
        if entry is None:
            entry = {}
            programs[src.stem] = entry
            table_changed = True
        if entry.get('icon') != icon_rel or entry.get('tint') is not True:
            entry['icon'] = icon_rel
            entry['tint'] = True
            table_changed = True

    if not table_changed and not pending_icons:
        return None
    _check_regular_target(table, home_resolved, 'programs.json ')
    if (table.read_bytes() if table.exists() else None) != before:
        raise RuntimeError('Herdr 配置已变化，已暂停图标更新')
    backup = None
    if table_changed and before is not None:
        _check_dir_target(backups_root, home_resolved, '备份目录')
        backups_root.mkdir(parents=True, exist_ok=True)
        if backups_root.is_symlink():
            raise ValueError(f'备份目录无效或为符号链接 {backups_root}')
        os.chmod(backups_root, 0o700)
        backup_dir = backups_root/('studio-icons-'+uuid4().hex)
        backup_dir.mkdir(mode=0o700)
        os.chmod(backup_dir, 0o700)
        backup = backup_dir/'programs.json'
        shutil.copy2(table, backup)
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=home, prefix='.studio-icons-') as temp:
        staging = Path(temp)
        staged_icons = {}
        prev_icons = {}
        for dest, raw in pending_icons.items():
            staged = staging/'new'/dest.name
            staged.parent.mkdir(exist_ok=True)
            staged.write_bytes(raw)
            staged.chmod(0o600)
            staged_icons[dest] = staged
            if dest.exists():
                saved = staging/'orig'/dest.name
                saved.parent.mkdir(exist_ok=True)
                shutil.copy2(dest, saved)
                prev_icons[dest] = saved
        staged_table = None
        if table_changed:
            after = (json.dumps(data, ensure_ascii=False, indent=2)+'\n').encode()
            staged_table = staging/'programs.json'
            staged_table.write_bytes(after)
            staged_table.chmod(0o600)
        published = []
        try:
            for dest, staged in staged_icons.items():
                _check_regular_target(dest, home_resolved, '图标目标')
                os.replace(staged, dest)
                published.append(dest)
            if table_changed:
                _check_regular_target(table, home_resolved, 'programs.json ')
                if (table.read_bytes() if table.exists() else None) != before:
                    raise RuntimeError('Herdr 配置已变化，已暂停图标更新')
                os.replace(staged_table, table)
        except BaseException as exc:
            failed = []
            for dest in reversed(published):
                try:
                    if dest in prev_icons:
                        restore = staging/'restore'/dest.name
                        restore.parent.mkdir(exist_ok=True)
                        shutil.copy2(prev_icons[dest], restore)
                        os.replace(restore, dest)
                    else:
                        dest.unlink(missing_ok=True)
                except OSError:
                    failed.append(str(dest))
            if failed:
                raise RuntimeError(f'图标回滚未完成 {failed}') from exc
            raise
    return backup


if __name__=='__main__':
    saved = apply_icons()
    if saved:
        print('原配置已备份到', saved)
