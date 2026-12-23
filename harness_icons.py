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
    folder.mkdir(parents=True, exist_ok=True)
    for src, raw in images.items():
        dest = folder/src.name
        if not dest.is_file() or raw!=dest.read_bytes():
            replace_file(dest, raw)
        entry = programs.setdefault(src.stem, {})
        entry.update(icon=str(ICONS/src.name), tint=True)

    if before is not None and json.loads(before)==data:
        return None
    after = (json.dumps(data, ensure_ascii=False, indent=2)+'\n').encode()
    backup = None
    if before is not None:
        backup = home/'backups'/('studio-icons-'+uuid4().hex)/'programs.json'
        backup.parent.mkdir(parents=True,mode=0o700)
        shutil.copy2(table, backup)
    if (table.read_bytes() if table.exists() else None)!=before:
        raise RuntimeError('Herdr 配置已变化，已暂停图标更新')
    replace_file(table, after)
    return backup


if __name__=='__main__':
    saved = apply_icons()
    if saved:
        print('原配置已备份到', saved)
