"""Build first, then install only the versioned Studio layout, themes and helpers."""
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from hashlib import sha256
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


# Only retire unmodified assets shipped by earlier Studio releases.
RETIRED = {
    'titles.js': {
        '8429abace8f35a02627fd9a315b80a6420cca93e5f1b51f8d6d17f07009178bf',
        'f4c996c2611724e221da989a5b92cabfc3bb65a0632238d46a0232dff3126ac1',
    },
    'title_settings.js': {
        '4fa4f367f08b72bdb0aeeb2b65303e6b6d580165526c4defcad0847082dedb1e',
        '51b242d6819b310a78494cadd1ec1112cfbf3859d3826ea21d0c030a9b7106a7',
        'f5c85041256db75b4173ac59de81f3da0ba1ec36a09809fb4753d62cc58a8f26',
    },
    'runtime/titles.py': {
        'a3e4bf34adb0f06d09492c584f4c08d28fc0306f9312c338809a5bbe9bb7e786',
        'de832508195742493e2e6b312aa9d6b50f36b9f34ab8d304ee91ae7f1b5b2eb2',
        'fc32061b4888267ebd16919b17d11bfc7276b7acb08f4516683606d59a3d7916',
    },
    'runtime/title_history.py': {
        '8c3f1337582ba1f1a2a12d1893411a1dab0e9d48349b2d43b7f8ea188d67bc03',
    },
    'worktrees.js': {
        'b323743fe8300c7a6c4966b4044ba3736543621ca8a47ba8340d13c278522789',
        'f72e0ca338cb80ccbff56629e10fc4f35f22654d4d4cd640f68e76ce820b38c5',
    },
    'tree_menu.js': {
        '79408db9899e37c8051e737757dd3da08241b0651d0d99b3997605eea7598829',
    },
    'icons/git-fork.svg': {
        '959d2b34b149956e3232ee5d85e0e2b3ffa15355d2dab9b6df14b38b73213129',
    },
    'icons/folder-tree.svg': {
        '6aa55595a27c1482105089d913e6cc102d1d3402cad58368e35ecd480463be62',
    },
}


@lru_cache(maxsize=1)
def _swiftc_version():
    return subprocess.check_output(['swiftc', '--version'], text=True, stderr=subprocess.STDOUT).strip()


def _write_stamp(stamp, text):
    temp = stamp.with_name(f'.{stamp.name}-{uuid4().hex}')
    try:
        temp.write_text(text)
        os.replace(temp, stamp)
    finally:
        temp.unlink(missing_ok=True)


def build_tool(name, inputs, flags=('-O',)):
    target = BUILD/name
    stamp = BUILD/f'.{name}.stamp'
    h = sha256()
    h.update(_swiftc_version().encode())
    h.update(b'\0')
    h.update('\0'.join(flags).encode())
    for item in inputs:
        path = Path(item)
        h.update(b'\0')
        h.update(path.name.encode())
        h.update(b'\0')
        h.update(sha256(path.read_bytes()).digest())
    fingerprint = h.hexdigest()
    if not target.is_file() or not stamp.is_file() or stamp.read_text() != fingerprint:
        cache = ROOT/'.cache/swift'
        cache.mkdir(parents=True, exist_ok=True)
        temp = BUILD/f'.{name}-{uuid4().hex}'
        try:
            subprocess.run(['swiftc', '-module-cache-path', cache, *flags, *inputs, '-o', temp], check=True)
            os.replace(temp, target)
            _write_stamp(stamp, fingerprint)
        finally:
            temp.unlink(missing_ok=True)
    return target


def logo_file(icon):
    logo = BUILD/'herdr.png'
    stamp = BUILD/'.herdr.png.stamp'
    stat = icon.stat()
    fingerprint = f'{stat.st_size}:{stat.st_mtime_ns}:{sha256(icon.read_bytes()).hexdigest()}'
    if not logo.is_file() or not stamp.is_file() or stamp.read_text() != fingerprint:
        temp_logo = BUILD/f'.herdr-{uuid4().hex}.png'
        try:
            subprocess.run(['/usr/bin/sips','-s','format','png','-Z','96',icon,'--out',temp_logo],
                           check=True,stdout=subprocess.DEVNULL)
            os.replace(temp_logo, logo)
            _write_stamp(stamp, fingerprint)
        finally:
            temp_logo.unlink(missing_ok=True)
    return logo


def texture_files():
    BUILD.mkdir(exist_ok=True)
    generator = build_tool('texture', [ROOT/'Texture.swift'], flags=('-O',))
    # Herdr caches native background images by path. Bump the suffix with artwork changes.
    images = [BUILD/'studio-paper-v5.png', BUILD/'studio-grain-v5.png']
    if any(not f.is_file() or f.stat().st_mtime < generator.stat().st_mtime for f in images):
        with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
            subprocess.run([generator, tmp], check=True)
            for image in images:
                os.replace(Path(tmp)/image.name, image)
    return {Path('backgrounds')/f.name: f for f in images}


def popup_files(home):
    # Herdr isolates mod imports. Keep the native menu unchanged in other layouts.
    native = home/'mods/menu/main.js'
    if not native.is_file():
        raise SystemExit('请先启动 Herdr 安装内置菜单 menu')
    folder = Path('mods/studio-menu')
    return {
        folder/'native.js': native,
        folder/'popup.js': ROOT/'mods/studio/popup.js',
        folder/'main.js': ROOT/'mods/studio-popup/main.js',
        folder/'mod.json': ROOT/'mods/studio-popup/mod.json',
    }


def workspace_keys(home):
    """Shadow the native shell shortcut only inside Studio, respecting custom keys."""
    path = home/'keys.json'
    if not path.is_file():
        return
    keys = json.loads(path.read_text())
    if not isinstance(keys, dict):
        return
    global_keys = keys.get('global')
    if not isinstance(global_keys, dict) or global_keys.get('cmd-n') != 'space.new':
        return
    if 'layout:studio' in keys and not isinstance(keys['layout:studio'], dict):
        return
    studio = keys.setdefault('layout:studio', {})
    if 'cmd-n' in studio:
        return
    studio['cmd-n'] = 'studio.add-workspace'
    return json.dumps(keys, ensure_ascii=False, separators=(',', ':'))+'\n'


def install(home=HOME, icon=ICON):
    layout = Path('layouts/studio.json')
    configs = [layout, Path('themes/studio-dark.json'), Path('themes/studio-light.json'),
               Path('themes/nordic-winter.json'), Path('themes/nordic-winter-light.json'),
               Path('mods/studio-home/mod.json'), Path('mods/studio/mod.json'),
               Path('mods/studio-popup/mod.json')]
    for path in configs:
        json.loads((ROOT/path).read_text())
    if not shutil.which('swiftc') or not icon.is_file():
        raise SystemExit('需要 Xcode 命令行工具和 /Applications/Herdr.app')
    files = popup_files(home)
    BUILD.mkdir(exist_ok=True)
    source = ROOT/'vendor/ferret'
    models = BUILD/'MarkModels.swift'
    raw_models = (source/'PreviewAnnotationModels.swift').read_text()
    marker = 'struct PreviewAnnotationExport {'
    if marker not in raw_models:
        raise RuntimeError('Ferret PreviewAnnotationModels.swift 格式已变化，未找到导出标记')
    core = raw_models.split(marker)[0]
    if not models.exists() or models.read_text() != core:
        temp_models = BUILD/f'.MarkModels-{uuid4().hex}.swift'
        try:
            temp_models.write_text(core)
            os.replace(temp_models, models)
        finally:
            temp_models.unlink(missing_ok=True)
    _swiftc_version()
    (ROOT/'.cache/swift').mkdir(parents=True, exist_ok=True)
    tool_specs = [
        ('annotate', [ROOT/'Annotate.swift', models, source/'PreviewAnnotationDrawing.swift',
                      source/'PreviewAnnotationOverlay.swift']),
        ('chat-paste', [ROOT/'ChatPaste.swift']),
        ('lid', [ROOT/'Lid.swift']),
        ('save-as', [ROOT/'SaveAs.swift']),
        ('web', [ROOT/'Web.swift']),
        ('render', [ROOT/'Render.swift']),
    ]
    with ThreadPoolExecutor(max_workers=min(6, os.cpu_count() or 4)) as pool:
        tool_futures = [pool.submit(build_tool, name, inputs, ('-O',)) for name, inputs in tool_specs]
        texture_future = pool.submit(texture_files)
        logo_future = pool.submit(logo_file, icon)
        tools = [future.result() for future in tool_futures]
        textures = texture_future.result()
        logo = logo_future.result()
    module = Path('mods/studio')
    files.update(textures)
    for name in ("codex", "antigravity", "mcode"):
        avatar = module/"harness"/(name+".svg")
        files[avatar] = ROOT/avatar
    # Both sets are offline assets. Include their original license notices.
    for folder in ('icons', 'formats'):
        icon_dir = module/folder
        files[icon_dir/'LICENSE'] = ROOT/icon_dir/'LICENSE'
        for asset in (ROOT/icon_dir).glob('*.svg'):
            files[icon_dir/asset.name] = asset
    files.update({p:ROOT/p for p in configs if p != Path('mods/studio-popup/mod.json')})
    files[Path('mods/studio-home/main.js')] = ROOT/'mods/studio-home/main.js'
    for path in (ROOT/module).iterdir():
        if path.suffix in ('.py','.js') and path.is_file():
            files[module/path.name] = path
    for path in (ROOT/module/'runtime').glob('*.py'):
        files[module/'runtime'/path.name] = path
    for path in (ROOT/module/'templates').glob('*.md'):
        files[module/'templates'/path.name] = path
    for path in [logo,*tools]:
        files[module/path.name] = path
    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        keys = workspace_keys(home)
        if keys:
            target = Path(tmp)/'keys.json'
            target.write_text(keys)
            shutil.copymode(home/'keys.json', target)
            files[Path('keys.json')] = target
        return deploy(home, files, tools)


def deploy(home, files, tools=()):
    """Stage and back up the entire change set before publishing any file."""
    module = Path('mods/studio')
    required = {module/name for name in ('main.js','changes.js','git_history.py','agent_branch.py',
                'git_worker.py','git_mirror.py','private_names.py','ferret_bridge.py',
                'commit_text.py','mirror.py','remote_save.py',
                'slides.py','table.py','transfer.py','transfer_io.py','reply_files.py','reply_stat.py')}
    required.update(module/'runtime'/name for name in (
        '__init__.py','store.py','helper_options.py','history.py','reply.py','chat.py','chat_events.py','chat_menu.py','osc_resume.py','launcher.py',
        'launcher_ops.py','agent_launcher.py','session_hook.py','dormancy.py','ctl.py','setup.py'))
    required.update(module/'templates'/name for name in ('codex.md','agy.md','mcode.md'))
    for relative, source in files.items():
        if not source.is_file():
            raise FileNotFoundError(source)
        if relative.parent == module and relative.suffix == '.js':
            if relative.name == 'formats.js':
                for asset in re.findall(r'"[.\w-]+":\s*"([a-z0-9_-]+)"',source.read_text()):
                    required.add(module/'formats'/(asset+'.svg'))
            if relative.name == 'ui.js':
                for glyph in re.findall(r'\b\w+:\s*"([a-z0-9-]+)"', source.read_text().split('export function icon')[0]):
                    required.add(module/'icons'/(glyph+'.svg'))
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
        if (dest.exists()
                and (src not in tools or os.access(dest, os.X_OK))
                and dest.stat().st_size == src.stat().st_size
                and dest.read_bytes() == src.read_bytes()):
            continue
        changes[rel] = dest.exists()
    for name, digests in RETIRED.items():
        rel = module/name
        dest = home/rel
        if (rel not in files and not dest.is_symlink() and dest.is_file()
                and dest.resolve().is_relative_to(home.resolve())
                and sha256(dest.read_bytes()).hexdigest() in digests):
            changes[rel] = True
    if not changes:
        return None

    backups_root = home/'backups'
    if backups_root.is_symlink() or (backups_root.exists() and not backups_root.is_dir()):
        raise ValueError(f'备份目录无效或为符号链接 {backups_root}')
    if not backups_root.resolve().is_relative_to(home.resolve()):
        raise ValueError(f'备份目录在安装目录外 {backups_root}')
    backups_root.mkdir(parents=True, exist_ok=True)
    if backups_root.is_symlink():
        raise ValueError(f'备份目录无效或为符号链接 {backups_root}')
    os.chmod(backups_root, 0o700)
    backup = backups_root/('studio-install-'+uuid4().hex)
    with tempfile.TemporaryDirectory(dir=home, prefix='.studio-') as temp:
        staging = Path(temp)
        for rel, existed in changes.items():
            staged = staging/rel
            staged.parent.mkdir(parents=True,exist_ok=True)
            if rel in files:
                shutil.copy2(files[rel], staged)
            if existed:
                backup.mkdir(parents=True,exist_ok=True)
                os.chmod(backup, 0o700)
                original = backup/rel
                original.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
                shutil.copy2(home/rel, original)
                if rel not in files and sha256(original.read_bytes()).hexdigest() not in RETIRED[str(rel.relative_to(module))]:
                    raise RuntimeError(f'安装期间文件已变化 {home/rel}')

        published = []
        try:
            # Load imported modules before their entry point, layout last.
            for rel in sorted(changes,key=lambda p:(p not in files, p.parts[0]=='layouts', p.name=='main.js')):
                dest = home/rel
                dest.parent.mkdir(exist_ok=True,parents=True)
                if (dest.is_symlink() or dest.exists()!=changes[rel] or
                        (changes[rel] and dest.read_bytes()!=(backup/rel).read_bytes())):
                    raise RuntimeError(f'安装期间文件已变化 {dest}')
                if rel in files:
                    os.replace(staging/rel, dest)
                else:
                    dest.unlink()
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
