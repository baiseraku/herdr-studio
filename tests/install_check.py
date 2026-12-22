from pathlib import Path
import sys
import tempfile
sys.path.insert(0,str(Path.cwd()))
import install

Path('.cache').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir='.cache') as tmp:
    root=Path(tmp)
    (root/'mods/cockpit/icons').mkdir(parents=True)
    for menu in ('menu','new-menu'):
        (root/'mods'/menu).mkdir()
        (root/'mods'/menu/'main.js').write_text('export default class Menu {}')
    (root/'layouts').mkdir()
    original=root/'layouts/main.json'
    original.write_text('{"children":[]}')
    install.install(root,Path('/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns'))
    for menu in ('menu','new-menu'):
        folder=root/'mods'/('studio-'+menu)
        assert (folder/'native.js').read_text()=='export default class Menu {}'
        assert (folder/'popup.js').read_bytes()==Path('mods/studio/popup.js').read_bytes()
        assert (folder/'main.js').is_file() and (folder/'mod.json').is_file()
    assert original.read_text()=='{"children":[]}'
    for name in ('main.js','mod.json'):
        assert (root/'mods/studio-home'/name).read_bytes()==(Path('mods/studio-home')/name).read_bytes()
    for name in ('git.js','git_mirror.py','git_worker.py','branches.js','branch_status.js','workspaces.js','render','lid','services.js','controls.js','slides.py','annotate','web','save-as','transfer.py','transfer_io.py','private_names.py','transfer.js'):
        assert (root/'mods/studio'/name).is_file()
    assert (root/'layouts/studio.json').read_bytes()==Path('layouts/studio.json').read_bytes()
    print("isolated install passed")
