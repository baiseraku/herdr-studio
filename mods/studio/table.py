"""Bounded first-sheet preview. No macros, external links or formula evaluation."""
import csv
import itertools
import json
import re
import posixpath
from urllib.parse import unquote
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile

def sheet(path):
    with ZipFile(path) as archive:
        def xml(name):
            if archive.getinfo(name).file_size > 12000000:
                raise ValueError('sheet too large')
            return ET.fromstring(archive.read(name))
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = [''.join(s.itertext()) for s in xml('xl/sharedStrings.xml')]
        links = {r.get('Id'): r.get('Target') for r in xml('xl/_rels/workbook.xml.rels')
                 if r.get('Type','').endswith('/worksheet') and r.get('TargetMode','Internal') == 'Internal'}
        for tab in xml('xl/workbook.xml').iterfind('.//{*}sheet'):
            rid = next((v for k,v in tab.attrib.items() if k.endswith('}id')), None)
            if tab.get('state','visible') == 'visible' and rid in links:
                target = posixpath.normpath(posixpath.join('xl',unquote(links[rid]))).lstrip('/')
                if target.startswith('xl/') and target.endswith('.xml'):
                    break
        else:
            raise ValueError('no visible worksheet')
        for row in xml(target).iterfind('.//{*}row'):
            cells = []
            for c in row.findall('{*}c'):
                col = 0
                for ch in re.match('[A-Z]*', c.get('r',''))[0]:
                    col = col*26 + ord(ch)-64
                if col > 24:
                    break
                cells.extend([''] * (col-1-len(cells)))
                value = c.findtext('{*}v','')
                if c.get('t')=='s':
                    value = strings[int(value)]
                elif c.get('t')=='inlineStr':
                    value = ''.join(c.itertext())
                cells.append(value)
            yield cells

def data(path):
    if path.lower().endswith('.xlsx'):
        yield from sheet(path)
    else:
        with open(path, encoding='utf-8-sig', newline='') as f:
            yield from csv.reader(f,delimiter='\t' if path.lower().endswith('.tsv') else ',')

print(json.dumps([[v[:120] for v in row[:24]] for row in itertools.islice(data(sys.argv[1]),100)],ensure_ascii=False))
