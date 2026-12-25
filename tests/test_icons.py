import json
from pathlib import Path
import sys
import tempfile
import unittest
from xml.etree import ElementTree

sys.path.insert(0, str(Path.cwd()))
from harness_icons import ICONS, apply_icons


class HarnessIcons(unittest.TestCase):
    def test_preflight(self):
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            table = home/'programs.json'
            for invalid in ([], {'programs':[]}, {'programs':{'pi':False}}):
                table.write_text(json.dumps(invalid))
                with self.assertRaises(ValueError):
                    apply_icons(home)
                self.assertFalse((home/ICONS).exists())
                self.assertEqual(json.loads(table.read_text()),invalid)
            table.write_text('{}')
            with patch('harness_icons.ROOT',home), self.assertRaises(FileNotFoundError):
                apply_icons(home)
            self.assertFalse((home/ICONS).exists())
            self.assertEqual(table.read_text(),'{}')
            partial = home/'partial'
            (partial/ICONS).mkdir(parents=True)
            for src in ICONS.glob('*.svg'):
                if src.name!='codex.svg':
                    (partial/src).write_bytes(src.read_bytes())
            with patch('harness_icons.ROOT',partial), self.assertRaisesRegex(FileNotFoundError,'codex'):
                apply_icons(home)
            self.assertFalse((home/ICONS).exists())
            self.assertEqual(table.read_text(),'{}')
            # Symlinked icon directory is rejected without touching programs.json.
            outside = home/'outside'
            outside.mkdir()
            (home/ICONS).parent.mkdir(parents=True, exist_ok=True)
            (home/ICONS).symlink_to(outside)
            with self.assertRaises(ValueError):
                apply_icons(home)
            self.assertEqual(list(outside.iterdir()), [])
            (home/ICONS).unlink()
            # Icon directory as regular file is rejected.
            (home/ICONS).write_text('not a dir')
            with self.assertRaises(ValueError):
                apply_icons(home)
            (home/ICONS).unlink()
            # Symlinked backups directory is rejected before writing icons.
            (home/'backups').symlink_to(outside)
            with self.assertRaises(ValueError):
                apply_icons(home)
            self.assertFalse((home/ICONS).exists())
            (home/'backups').unlink()
            # programs.json as directory is rejected.
            table.unlink()
            table.mkdir()
            with self.assertRaises(ValueError):
                apply_icons(home)
            table.rmdir()

    def test_toctou_rollback(self):
        import os
        from unittest.mock import patch
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            table = home/'programs.json'
            table.write_text('{"programs":{}}')
            real_replace = os.replace
            mutated = {'done': False}

            def race(src, dst):
                real_replace(src, dst)
                if not mutated['done'] and Path(dst).parent == home/ICONS:
                    mutated['done'] = True
                    table.write_text('{"programs":{"other":{"run":["x"]}}}')

            with patch('harness_icons.os.replace', side_effect=race):
                with self.assertRaises(RuntimeError):
                    apply_icons(home)
            self.assertEqual(list((home/ICONS).iterdir()), [])
            self.assertEqual(json.loads(table.read_text()), {'programs': {'other': {'run': ['x']}}})

    def test_programs(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            table = home/'programs.json'
            original = {'shells':['a'], 'programs':{
                'custom':{'run':['demo']},
                'mcode':{'icon':'old.svg','name':'MiniMax Code','run':['managed','mcode']},
                'codex':{'run':['managed','codex']}}}
            table.write_text(json.dumps(original))
            backup = apply_icons(home)
            self.assertEqual(json.loads(backup.read_text()), original)
            current = json.loads(table.read_text())
            programs = current['programs']
            self.assertEqual(current['shells'], original['shells'])
            self.assertEqual(programs['custom'], original['programs']['custom'])
            self.assertEqual(programs['mcode']['name'], 'MiniMax Code')
            for key in ['mcode','codex']:
                self.assertEqual(programs[key]['run'],original['programs'][key]['run'])
            icons = sorted(ICONS.glob('*.svg'))
            self.assertEqual(len(icons),20)
            for src in icons:
                entry = programs[src.stem]
                self.assertTrue(entry['tint'])
                dest = home/entry['icon']
                self.assertEqual(src.read_bytes(),dest.read_bytes())
                svg = ElementTree.parse(dest).getroot()
                self.assertEqual(svg.get('viewBox'),'0 0 24 24')
                self.assertEqual(svg.get('stroke'),'currentColor')
            self.assertIsNone(apply_icons(home))


if __name__=='__main__':
    unittest.main()
