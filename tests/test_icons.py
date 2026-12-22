import json
from pathlib import Path
import sys
import tempfile
import unittest
from xml.etree import ElementTree

sys.path.insert(0, str(Path.cwd()))
from harness_icons import ICONS, apply_icons


class HarnessIcons(unittest.TestCase):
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
