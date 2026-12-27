from pathlib import Path
import json
import sys
import tempfile
sys.path.insert(0,str(Path.cwd()))
import install

Path('.cache').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir='.cache') as tmp:
    root=Path(tmp)
    (root/'mods/menu').mkdir(parents=True)
    (root/'mods/menu/main.js').write_text('export default class Menu {}')
    (root/'layouts').mkdir()
    original=root/'layouts/main.json'
    original.write_text('{"children":[]}')
    keys=root/'keys.json'
    custom={'global':{'cmd-n':'space.new'}, 'layout:studio':{'cmd-n':'other.command'}}
    keys.write_text(json.dumps(custom))
    assert install.workspace_keys(root) is None
    keys.write_text('{"global":{"cmd-n":"other.command"}}')
    assert install.workspace_keys(root) is None
    keys.write_text('{"global":{"cmd-n":"space.new"},"layout:studio":null}')
    assert install.workspace_keys(root) is None
    keys.write_text('{"global":{"cmd-n":"space.new"},"layout:studio":{"cmd-j":"other.command"}}')
    install.install(root,Path('/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns'))
    assert json.loads(keys.read_text())=={'global':{'cmd-n':'space.new'},
        'layout:studio':{'cmd-j':'other.command','cmd-n':'studio.add-workspace'}}
    folder=root/'mods/studio-menu'
    assert (folder/'native.js').read_text()=='export default class Menu {}'
    assert (folder/'popup.js').read_bytes()==Path('mods/studio/popup.js').read_bytes()
    assert (folder/'main.js').is_file() and (folder/'mod.json').is_file()
    assert not (root/'mods/studio-new-menu').exists()
    for logo in ('antigravity', 'codex', 'mcode'):
        asset = Path('mods/studio/harness')/(logo+'.svg')
        assert (root/asset).read_bytes() == asset.read_bytes()
    for group in ('icons','formats'):
        for asset in (Path('mods/studio')/group).iterdir():
            if asset.suffix=='.svg' or asset.name=='LICENSE':
                assert (root/asset).read_bytes()==asset.read_bytes()
    for kind in ('paper','grain'):
        png=root/'backgrounds'/('studio-'+kind+'-v5.png')
        assert png.read_bytes().startswith(b'\x89PNG\r\n\x1a\n')
        assert png.read_bytes()==(install.BUILD/png.name).read_bytes()
    assert original.read_text()=='{"children":[]}'
    for name in ('chat.js', 'chat_view.js', 'chat_menu.js', 'chat_pending.js', 'runtime/chat_menu.py', 'chat_mode.js', 'runtime/chat_events.py', 'runtime/chat.py', 'reply.js', 'reply_files.py', 'reply_stat.py', 'runtime/reply.py'):
        assert (root/'mods/studio'/name).read_bytes()==(Path('mods/studio')/name).read_bytes()
    for name in ('main.js','mod.json'):
        assert (root/'mods/studio-home'/name).read_bytes()==(Path('mods/studio-home')/name).read_bytes()
    for name in ('conversations.js','changes.js','branch_visibility.js','branch_ui.js','review.js','git_history.py','git.js','git_mirror.py','git_worker.py','branches.js','branch_status.js','workspaces.js','render','chat-paste','lid','services.js','controls.js','slides.py','annotate','web','save-as','transfer.py','transfer_io.py','private_names.py','ferret_bridge.py','transfer.js'):
        assert (root/'mods/studio'/name).is_file()
    for name in ('__init__.py','store.py','helper_options.py','history.py','osc_resume.py','launcher.py','launcher_ops.py','agent_launcher.py','session_hook.py','dormancy.py','ctl.py','setup.py'):
        assert (root/'mods/studio/runtime'/name).is_file()
    for name in ('codex.md','agy.md','mcode.md'):
        assert (root/'mods/studio/templates'/name).is_file()
    assert (root/'layouts/studio.json').read_bytes()==Path('layouts/studio.json').read_bytes()
    for name in ('nordic-winter', 'nordic-winter-light'):
        theme=Path('themes', name+'.json')
        assert (root/theme).read_bytes()==theme.read_bytes()
    assert 'auto_titles' not in json.loads((root/'layouts/studio.json').read_text())['options']
    for name in ('titles.js','title_settings.js','runtime/titles.py','runtime/title_history.py'):
        assert name in install.RETIRED and not (root/'mods/studio'/name).exists()
    print("isolated install passed")
    from unittest.mock import patch
    import os
    icon=Path('/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns')
    assert install.install(root,icon) is None
    # Simulate a previous release without keeping the retired sources in this repo.
    old=Path('mods/studio/worktrees.js')
    custom=Path('mods/studio/tree_menu.js')
    assert not (root/old).exists() and not (root/custom).exists()
    (root/old).write_bytes(b'previous release')
    (root/custom).write_text('local customization')
    with patch.dict(install.RETIRED, {old.name:{install.sha256(b'previous release').hexdigest()}}):
        saved=install.install(root,icon)
        assert (saved/old).read_bytes()==b'previous release' and not (root/old).exists()
        assert (root/custom).read_text()=='local customization'
    layout=root/'layouts/studio.json'
    dark=root/'themes/studio-dark.json'
    layout.write_text('custom layout')
    dark.write_text('custom theme')
    saved=install.install(root,icon)
    assert (saved/'layouts/studio.json').read_text()=='custom layout'
    assert (saved/'themes/studio-dark.json').read_text()=='custom theme'
    assert (root/'backups').stat().st_mode & 0o777 == 0o700
    assert saved.stat().st_mode & 0o777 == 0o700
    assert install.install(root,icon) is None
    layout.write_text('again')
    dark.write_text('also changed')
    missing=root/'mods/studio/changes.js'
    missing.unlink()
    replace=os.replace
    def fail(src,dst):
        if dst==layout:
            raise OSError('simulated publish failure')
        replace(src,dst)
    with patch.object(install.os,'replace',fail):
        try: install.install(root,icon)
        except OSError as error: assert 'simulated' in str(error)
        else: raise AssertionError('installer ignored the publish failure')
    assert not missing.exists()
    assert dark.read_text()=='also changed' and layout.read_text()=='again'
    try: install.deploy(root,{Path('mods/studio/main.js'):Path('mods/studio/main.js')})
    except FileNotFoundError as error: assert 'changes.js' in str(error)
    else: raise AssertionError('incomplete import set installed')
    # Symlinked backups directory must be rejected before chmod or staging.
    sym_home = root/'sym-home'
    sym_home.mkdir()
    (sym_home/'mods/menu').mkdir(parents=True)
    (sym_home/'mods/menu/main.js').write_text('export default class Menu {}')
    outside = root/'outside-backups'
    outside.mkdir()
    (sym_home/'backups').symlink_to(outside)
    try: install.install(sym_home, icon)
    except ValueError as error: assert '符号链接' in str(error)
    else: raise AssertionError('installer followed symlinked backups directory')
    print('Reinstall, dependency check, backup and rollback passed')
