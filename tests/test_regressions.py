import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0,str(Path('mods/studio').resolve()))
import edits
import commit_text


class Regression(unittest.TestCase):
    def test_terminal_background_matches_surface(self):
        layout = json.loads(Path('layouts/studio.json').read_text())
        for mode in ('light', 'dark'):
            with self.subTest(mode=mode):
                name = layout['theme'][mode]
                theme = json.loads(Path('themes', name + '.json').read_text())
                colors = {**theme['colors'], **layout.get('colors', {})}
                # Herdr reports the RGB channels to Codex via OSC 11 even at zero alpha.
                self.assertEqual(colors['background'], colors['surface'] + '00')
                self.assertEqual(theme['background'], colors['surface'])

    def test_sensitive(self):
        for path in ['token.json','password.json','secrets.yaml','/work/.ssh/a.txt',
                     '/work/SECRET/config','/work/access_token.txt','/work/credentials/a']:
            self.assertFalse(edits.safe_name(Path(path)),path)
        self.assertTrue(edits.safe_name(Path('/work/notes.md')))

    def test_audit(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            log=root/'.ferret/audit.log'
            log.parent.mkdir()
            record=dict(at='2026-05-06T12:34:56Z',tool='remote_write',path='notes.md')
            log.write_text((json.dumps(record)+'\n')*2)
            rows=edits.audit(root,0)
            self.assertEqual(len(rows),2)
            self.assertLess(rows[0][2],rows[1][2])

    def test_same_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'note.md'
            path.write_bytes(b'abc')
            stamp=path.stat().st_mtime_ns
            args=dict(root=folder,relative=path.name,sha256=hashlib.sha256(b'abc').hexdigest())
            def race(fd):
                path.write_bytes(b'xyz')
                os.utime(path,ns=(stamp,stamp))
            with patch.object(os,'fsync',race), self.assertRaises(ValueError):
                commit_text.commit(args,b'replacement')
            self.assertEqual(path.read_bytes(),b'xyz')
            self.assertEqual(list(Path(folder).iterdir()),[path])

    def test_sheet(self):
        with tempfile.TemporaryDirectory() as folder:
            file=Path(folder)/'data.xlsx'
            with ZipFile(file,'w') as z:
                z.writestr('xl/workbook.xml','<book xmlns:r="urn:r"><sheet state="hidden" r:id="a"/><sheet r:id="b"/></book>')
                z.writestr('xl/_rels/workbook.xml.rels','<rels><r Type="x/worksheet" Id="a" Target="worksheets/sheet1.xml"/><r Type="x/worksheet" Id="b" Target="/xl/worksheets/sheet3.xml"/></rels>')
                z.writestr('xl/worksheets/sheet3.xml','<sheet><row><c r="A1"><v>42</v></c></row></sheet>')
            rows=json.loads(subprocess.check_output([sys.executable,'mods/studio/table.py',file]))
            self.assertEqual(rows,[['42']])


if __name__=='__main__':
    unittest.main()
