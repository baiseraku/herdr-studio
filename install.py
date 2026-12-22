"""Build first, then install only the versioned Studio layout, themes and helpers."""
import json
import os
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
        subprocess.run(['swiftc', *inputs, '-o', target], check=True)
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
    # Replace executables safely even when the previous version is running.
    for relative, src in files.items():
        dest = home/relative
        dest.parent.mkdir(exist_ok=True, parents=True)
        if dest.is_file() and dest.read_bytes()==src.read_bytes() and (src not in tools or os.access(dest,os.X_OK)):
            continue
        with tempfile.TemporaryDirectory(dir=dest.parent) as folder:
            staged = Path(folder)/dest.name
            shutil.copy2(src, staged)
            os.replace(staged, dest)


if __name__ == '__main__':
    install()
