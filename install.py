"""Build first, then install only the versioned Studio layout, themes and helpers."""
import json
import os
import re
from uuid import uuid4
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parent
HOME = Path.home()/'.config/herdr-app'
BUILD = ROOT/'build'
ICON = Path('/Applications/Herdr.app/Contents/Resources/Herdr.icns')


def build_tool(name, inputs):
    target = BUILD/name
    if not target.exists() or any(p.stat().st_mtime > target.stat().st_mtime for p in inputs):
        cache = ROOT/'.cache/swift'
        cache.mkdir(parents=True, exist_ok=True)
        subprocess.run(['swiftc', '-module-cache-path', cache, *inputs, '-o', target], check=True)
    return target


def popup_files(home):
    # Herdr isolates mod imports. Keep native menus unchanged in other layouts.
    files = {}
    for menu in ('menu', 'new-menu'):
        native = home/'mods'/menu/'main.js'
        if not native.is_file():
            raise SystemExit(f'请先启动 Herdr 安装内置菜单 {menu}')
        folder = Path('mods')/('studio-'+menu)
        files[folder/'native.js'] = native
        files[folder/'popup.js'] = ROOT/'mods/studio/popup.js'
        files[folder/'main.js'] = ROOT/'mods/studio-popup/main.js'
        files[folder/'mod.json'] = ROOT/'mods/studio-popup/mod.json'
    return files


def install(home=HOME, icon=ICON):
    layout = Path('layouts/studio.json')
    configs = [layout, Path('themes/studio-dark.json'), Path('themes/studio-light.json'),
               Path('mods/studio-home/mod.json'), Path('mods/studio/mod.json')]
    for path in configs:
        json.loads((ROOT/path).read_text())
    if not shutil.which('swiftc') or not icon.is_file():
        raise SystemExit('需要 Xcode 命令行工具和 /Applications/Herdr.app')
    if not (home/'mods/cockpit/icons').is_dir():
        raise SystemExit('请先启动 Herdr 并安装 Cockpit 图标')
    BUILD.mkdir(exist_ok=True)
    source = ROOT/'vendor/ferret'
    models = BUILD/'MarkModels.swift'
    core = (source/'PreviewAnnotationModels.swift').read_text().split('struct PreviewAnnotationExport {')[0]
    if not models.exists() or models.read_text() != core:
        models.write_text(core)
    tools = [
        build_tool('annotate', [ROOT/'Annotate.swift', models, source/'PreviewAnnotationDrawing.swift',
                                source/'PreviewAnnotationOverlay.swift']),
        build_tool('lid', [ROOT/'Lid.swift']),
        build_tool('save-as', [ROOT/'SaveAs.swift']),
        build_tool('web', [ROOT/'Web.swift']),
        build_tool('render', [ROOT/'Render.swift']),
    ]
    logo = BUILD/'herdr.png'
    subprocess.run(['/usr/bin/sips','-s','format','png','-Z','96',icon,'--out',logo],
                   check=True,stdout=subprocess.DEVNULL)
    module = Path('mods/studio')
    files = popup_files(home)
    files.update({p:ROOT/p for p in configs})
    files[Path('mods/studio-home/main.js')] = ROOT/'mods/studio-home/main.js'
    for path in (ROOT/module).iterdir():
        if path.suffix in ('.py','.js') and path.is_file():
            files[module/path.name] = path
    for path in [logo,*tools]:
        files[module/path.name] = path
    return deploy(home, files, tools)


def deploy(home, files, tools=()):
    """Stage and back up the entire change set before publishing any file."""
    module = Path('mods/studio')
    required = {module/name for name in ('main.js','changes.js','git_history.py',
                'git_worker.py','git_mirror.py','private_names.py')}
    for relative, source in files.items():
        if not source.is_file():
            raise FileNotFoundError(source)
        if relative.parent == module and relative.suffix == '.js':
            for name in re.findall(r'from ["\']\./([^"\']+)["\']', source.read_text()):
                required.add(module/name)
    missing = required.difference(files)
    if missing:
        raise FileNotFoundError('Studio 缺少安装文件 '+', '.join(map(str,sorted(missing))))
    changes = {}
    for rel, src in files.items():
        dest = home/rel
        if dest.is_symlink() or (dest.exists() and not dest.is_file()):
            raise ValueError(f'目标不是普通文件 {dest}')
        if not dest.resolve().is_relative_to(home.resolve()):
            raise ValueError(f'目标在安装目录外 {dest}')
        if dest.exists() and dest.read_bytes()==src.read_bytes() and (src not in tools or os.access(dest,os.X_OK)):
            continue
        changes[rel] = dest.exists()
    if not changes:
        return None

    backup = home/'backups'/('studio-install-'+uuid4().hex)
    with tempfile.TemporaryDirectory(dir=home, prefix='.studio-') as temp:
        staging = Path(temp)
        for rel, existed in changes.items():
            staged = staging/rel
            staged.parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(files[rel], staged)
            if existed:
                original = backup/rel
                original.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                shutil.copy2(home/rel, original)

        published = []
        try:
            # Load imported modules before their entry point, layout last.
            for rel in sorted(changes,key=lambda p:(p.parts[0]=='layouts',p.name=='main.js')):
                dest = home/rel
                dest.parent.mkdir(exist_ok=True,parents=True)
                if (dest.is_symlink() or dest.exists()!=changes[rel] or
                        (changes[rel] and dest.read_bytes()!=(backup/rel).read_bytes())):
                    raise RuntimeError(f'安装期间文件已变化 {dest}')
                os.replace(staging/rel, dest)
                published.append(rel)
        except BaseException as exc:
            failed = []
            for rel in reversed(published):
                try:
                    if changes[rel]:
                        shutil.copy2(backup/rel, staging/rel)
                        os.replace(staging/rel, home/rel)
                    else:
                        (home/rel).unlink(missing_ok=True)
                except OSError:
                    failed.append(str(rel))
            if failed:
                raise RuntimeError(f'回滚未完成 {failed}，请检查 {backup}') from exc
            raise
    return backup if backup.is_dir() else None


if __name__ == '__main__':
    saved = install()
    if saved:
        print('安装前的文件已备份到', saved)
