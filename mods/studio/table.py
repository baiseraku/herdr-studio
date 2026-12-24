"""Bounded first-sheet preview. No macros, external links or formula evaluation."""
import csv
import io
import itertools
import json
import os
import posixpath
import re
import stat
import sys
from urllib.parse import unquote
from xml.etree import ElementTree as ET
from zipfile import ZipFile

CSV_LIMIT = 4 * 1024 * 1024
XML_LIMIT = 12_000_000


def sheet(path):
    with ZipFile(path) as archive:
        def xml(name):
            with archive.open(name) as stream:
                raw = stream.read(XML_LIMIT + 1)
            if len(raw) > XML_LIMIT:
                raise ValueError('sheet too large')
            if b'<!DOCTYPE' in raw or b'\x00' in raw:
                raise ValueError('unsafe xml')
            return ET.fromstring(raw)
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = [''.join(s.itertext()) for s in xml('xl/sharedStrings.xml')]
        links = {r.get('Id'): r.get('Target') for r in xml('xl/_rels/workbook.xml.rels')
                 if r.get('Target') and r.get('Type','').endswith('/worksheet')
                 and r.get('TargetMode','Internal') == 'Internal'}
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
                    try:
                        idx = int(value)
                        value = strings[idx] if 0 <= idx < len(strings) else ''
                    except ValueError:
                        value = ''
                elif c.get('t')=='inlineStr':
                    value = ''.join(c.itertext())
                cells.append(value)
            yield cells


def data(path):
    if path.lower().endswith('.xlsx'):
        yield from sheet(path)
    else:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, 'rb') as stream:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode):
                raise ValueError('not a regular file')
            raw = stream.read(CSV_LIMIT)
        text = raw.decode('utf-8-sig', 'replace')
        try:
            yield from csv.reader(io.StringIO(text, newline=''),
                                  delimiter='\t' if path.lower().endswith('.tsv') else ',')
        except csv.Error:
            raise ValueError('invalid csv')


print(json.dumps([[v[:120] for v in row[:24]] for row in itertools.islice(data(sys.argv[1]),100)],ensure_ascii=False))
