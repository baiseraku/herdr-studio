"""Bounded first-sheet preview. No macros, external links or formula evaluation."""
import csv
import io
import itertools
import json
import os
import posixpath
import stat
import sys
from urllib.parse import unquote
from xml.etree import ElementTree as ET
from zipfile import ZipFile

MAX_ROWS = 100
MAX_COLS = 24
MAX_CELL = 120
CSV_LIMIT = 4 * 1024 * 1024
META_XML_LIMIT = 4 * 1024 * 1024
STREAM_XML_LIMIT = 128 * 1024 * 1024


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _open_regular(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    stream = os.fdopen(fd, "rb")
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("not a regular file")
    except BaseException:
        stream.close()
        raise
    return stream


class _BoundedBinaryReader(io.RawIOBase):
    def __init__(self, stream, limit):
        self._stream = stream
        self._remaining = limit

    def readable(self):
        return True

    def readinto(self, b):
        if self._remaining <= 0:
            return 0
        chunk = self._stream.read(min(len(b), self._remaining))
        if not chunk:
            return 0
        self._remaining -= len(chunk)
        b[:len(chunk)] = chunk
        return len(chunk)


class _BoundedXmlStream:
    def __init__(self, stream, limit):
        self._stream = stream
        self._limit = limit
        self._read = 0
        self._tail = b""

    def read(self, size=-1):
        if size is None or size < 0:
            size = 65536
        chunk = self._stream.read(size)
        if not chunk:
            return b""
        self._read += len(chunk)
        if self._read > self._limit:
            raise ValueError("sheet too large")
        window = self._tail + chunk
        if b"\x00" in chunk or b"<!DOCTYPE" in window:
            raise ValueError("unsafe xml")
        self._tail = window[-16:]
        return chunk


def _inline_text(cell):
    parts = []

    def walk(node):
        if _local(node.tag) == "rPh":
            return
        if node.text:
            parts.append(node.text)
        for child in node:
            walk(child)
            if child.tail:
                parts.append(child.tail)

    walk(cell)
    return "".join(parts)


def _load_shared_strings(archive, needed):
    if not needed or "xl/sharedStrings.xml" not in archive.namelist():
        return {}
    max_idx = max(needed)
    found = {}
    idx = 0
    in_si = False
    rph_depth = 0
    parts = []
    root = None
    with archive.open("xl/sharedStrings.xml") as raw:
        stream = _BoundedXmlStream(raw, STREAM_XML_LIMIT)
        for event, elem in ET.iterparse(stream, events=("start", "end")):
            tag = _local(elem.tag)
            if event == "start":
                if root is None:
                    root = elem
                elif tag == "si":
                    in_si = True
                    parts = []
                elif in_si and tag == "rPh":
                    rph_depth += 1
                continue
            if in_si and tag == "t" and rph_depth == 0:
                if elem.text:
                    parts.append(elem.text)
            elif in_si and tag == "rPh":
                rph_depth = max(0, rph_depth - 1)
            elif tag == "si":
                if idx in needed:
                    found[idx] = "".join(parts)[:MAX_CELL]
                idx += 1
                in_si = False
                parts = []
                elem.clear()
                if root is not None:
                    root.clear()
                if idx > max_idx:
                    break
            elif in_si:
                elem.clear()
    return found


def sheet(path):
    with _open_regular(path) as file_obj, ZipFile(file_obj) as archive:
        def meta_xml(name):
            with archive.open(name) as stream:
                raw = stream.read(META_XML_LIMIT + 1)
            if len(raw) > META_XML_LIMIT:
                raise ValueError("sheet too large")
            if b"<!DOCTYPE" in raw or b"\x00" in raw:
                raise ValueError("unsafe xml")
            return ET.fromstring(raw)

        links = {
            r.get("Id"): r.get("Target")
            for r in meta_xml("xl/_rels/workbook.xml.rels")
            if r.get("Target")
            and r.get("Type", "").endswith("/worksheet")
            and r.get("TargetMode", "Internal") == "Internal"
        }
        for tab in meta_xml("xl/workbook.xml").iterfind(".//{*}sheet"):
            rid = next((v for k, v in tab.attrib.items() if k.endswith("}id")), None)
            if tab.get("state", "visible") == "visible" and rid in links:
                target = posixpath.normpath(posixpath.join("xl", unquote(links[rid]))).lstrip("/")
                if target.startswith("xl/") and target.endswith(".xml"):
                    break
        else:
            raise ValueError("no visible worksheet")

        rows = []
        needed = set()
        with archive.open(target) as raw:
            stream = _BoundedXmlStream(raw, STREAM_XML_LIMIT)
            stack = []
            in_row = 0
            for event, elem in ET.iterparse(stream, events=("start", "end")):
                tag = _local(elem.tag)
                if event == "start":
                    stack.append(elem)
                    if tag == "row":
                        in_row += 1
                    continue
                if stack:
                    stack.pop()
                if tag == "row":
                    in_row = max(0, in_row - 1)
                    if in_row > 0:
                        continue
                    cells = []
                    for c in elem:
                        if _local(c.tag) != "c":
                            continue
                        col = 0
                        for ch in c.get("r", ""):
                            if "A" <= ch <= "Z":
                                col = col * 26 + ord(ch) - 64
                            else:
                                break
                        if col > MAX_COLS or len(cells) >= MAX_COLS:
                            break
                        if col > len(cells) + 1:
                            cells.extend([""] * (col - 1 - len(cells)))
                        ctype = c.get("t")
                        if ctype == "s":
                            try:
                                idx = int(c.findtext("{*}v", ""))
                            except ValueError:
                                cells.append("")
                            else:
                                if idx >= 0:
                                    needed.add(idx)
                                    cells.append(("s", idx))
                                else:
                                    cells.append("")
                        elif ctype == "inlineStr":
                            cells.append(_inline_text(c)[:MAX_CELL])
                        else:
                            cells.append(c.findtext("{*}v", "")[:MAX_CELL])
                    rows.append(cells)
                    elem.clear()
                    if stack:
                        stack[-1].clear()
                    if len(rows) >= MAX_ROWS:
                        break
                elif in_row == 0:
                    elem.clear()
                    if stack:
                        stack[-1].clear()

        strings = _load_shared_strings(archive, needed)
        for cells in rows:
            yield [strings.get(cell[1], "") if isinstance(cell, tuple) else cell for cell in cells]


def data(path):
    if path.lower().endswith(".xlsx"):
        yield from sheet(path)
    else:
        csv.field_size_limit(CSV_LIMIT)
        with _open_regular(path) as raw:
            bounded = io.BufferedReader(_BoundedBinaryReader(raw, CSV_LIMIT))
            text_stream = io.TextIOWrapper(bounded, encoding="utf-8-sig", errors="replace", newline="")
            try:
                reader = csv.reader(
                    text_stream,
                    delimiter="\t" if path.lower().endswith(".tsv") else ",",
                )
                for row in itertools.islice(reader, MAX_ROWS):
                    yield row
            except csv.Error:
                raise ValueError("invalid csv")


if __name__ == "__main__":
    print(json.dumps(
        [[v[:MAX_CELL] for v in row[:MAX_COLS]] for row in itertools.islice(data(sys.argv[1]), MAX_ROWS)],
        ensure_ascii=False,
    ))
