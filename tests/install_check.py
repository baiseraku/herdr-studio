from pathlib import Path
import sys
import tempfile
sys.path.insert(0,str(Path.cwd()))
import install

Path('.cache').mkdir(exist_ok=True)
with tempfile.TemporaryDirectory(dir='.cache') as tmp:
    root=Path(tmp)
    (root/'mods/cockpit/icons').mkdir(parents=True)
    (root/'layouts').mkdir()
    original=root/'layouts/main.json'
    original.write_text('{"children":[]}')
    install.install(root,Path('/System/Library/CoreServices/CoreTypes.bundle/Contents/Resources/GenericFolderIcon.icns'))
    assert original.read_text()=='{"children":[]}'
    for name in ('render','annotate','web'):
        assert (root/'mods/studio'/name).is_file()
    assert (root/'layouts/studio.json').read_bytes()==Path('layouts/studio.json').read_bytes()
    print("isolated install passed")
