"""Make a private, versioned PDF preview of a PowerPoint file for Render.swift."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile

CACHE = Path.home() / "Library/Caches/Herdr/StudioSlides"
OFFICE = Path("/Applications/LibreOffice.app/Contents/MacOS/soffice")
PROFILE = """<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
 <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
  <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="DisableActiveContent" oor:op="fuse"><value>{disable_active}</value></prop>
  <prop oor:name="DisableOLEAutomation" oor:op="fuse"><value>true</value></prop>
  <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
 </item>
 <item oor:path="/org.openoffice.Office.Common/Filter/PDF/Export">
  <prop oor:name="ExportHiddenSlides" oor:op="fuse"><value>true</value></prop>
 </item>
</oor:items>
"""


class PreviewError(Exception):
    pass


def office():
    for binary in (OFFICE, Path.home() / "Applications/LibreOffice.app/Contents/MacOS/soffice"):
        if binary.is_file() and os.access(binary, os.X_OK):
            return binary
    raise PreviewError("PPT 翻页需要安装 LibreOffice，也可点工具栏的系统快速查看")


def version(source):
    info = source.stat()
    if not stat.S_ISREG(info.st_mode):
        raise PreviewError("请选择普通演示文稿文件")
    return (str(source), info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def static_links(data):
    root = ET.fromstring(data)
    count = len(root)
    for rel in list(root):
        target = rel.get("Target", "")
        kind = rel.get("Type", "").split("/")[-1]
        if (rel.get("TargetMode", "Internal") != "Internal"
                or ":" in target or target.startswith("//") or "\\" in target
                or kind in {"package", "oleObject", "control", "vbaProject"}):
            root.remove(rel)
    if not len(root):
        return None
    if len(root) == count:
        return data
    # Impress requires an unprefixed Relationships element.
    ET.register_namespace("", "http://schemas.openxmlformats.org/package/2006/relationships")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


# Impress treats native charts as embedded objects. Only enable chart import
# for a static copy that contains no workbooks, OLE payloads or external links.
def static_charts(source):
    if source.suffix != ".pptx":
        return None
    dest = source.with_suffix(".static.pptx")
    try:
        with zipfile.ZipFile(source) as src:
            parts = src.infolist()
            if not any("/charts/" in p.filename and p.filename.endswith(".xml") for p in parts):
                return None
            if sum(p.file_size for p in parts) > 256 * 1024 * 1024:
                return None
            with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as out:
                for part in parts:
                    name = part.filename
                    low = name.lower()
                    if "/embeddings/" in low or "/activex/" in low:
                        continue
                    if low.endswith((".xml", ".rels")):
                        if part.file_size > 32 * 1024 * 1024:
                            return None
                        data = src.read(part)
                        if b"<!DOCTYPE" in data or b"\x00" in data:
                            return None
                        if low.endswith(".rels"):
                            data = static_links(data)
                            if not data:
                                continue
                        else:
                            xml = data.lower()
                            if any(tag in xml for tag in (b"oleobj", b"ddelink", b"activex")):
                                return None
                        out.writestr(name, data)
                    elif "/media/" in low or low.startswith("docprops/"):
                        if low.endswith((".png", ".jpg", ".jpeg", ".gif", ".bmp", ".emf", ".wmf", ".tiff", ".svg")):
                            out.writestr(name, src.read(part))
        return dest
    except (zipfile.BadZipFile, RuntimeError, ET.ParseError, ValueError):
        return None


def convert(binary, source, folder):
    # A unique profile keeps the conversion separate from open LibreOffice windows.
    profile = folder / "profile"
    (profile / "user").mkdir(parents=True)
    charts = static_charts(source)
    config = PROFILE.format(disable_active="false" if charts else "true")
    (profile / "user/registrymodifications.xcu").write_text(config)
    source = charts or source
    # The generic headless backend can omit CJK glyphs from macOS system fonts.
    env = dict(os.environ, SAL_USE_VCLPLUGIN="osx")
    result = subprocess.run([
        str(binary), "-env:UserInstallation=" + profile.as_uri(), "--headless",
        "--norestore", "--nodefault", "--nologo", "--convert-to", "pdf:impress_pdf_Export",
        "--outdir", str(folder), str(source)
    ], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=90)
    pdf = source.with_suffix(".pdf")
    if result.returncode or not pdf.is_file() or pdf.is_symlink():
        raise PreviewError("无法转换演示文稿，请检查文件是否损坏或需要密码")
    with pdf.open("rb") as stream:
        if stream.read(5) != b"%PDF-":
            raise PreviewError("未生成有效的分页预览")
    return pdf


def preview(source, machine="", cache=CACHE):
    suffix = source.suffix.lower()
    if not source.is_absolute() or suffix not in (".ppt", ".pptx"):
        raise PreviewError("请选择 PPT 或 PPTX 文件")
    binary = office()
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        work = Path(tmp)
        deck = work / ("slides" + suffix)
        if machine:
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            import transfer
            try:
                transfer.transfer("download", str(source), str(deck), {"on": machine})
            except transfer.TransferError as exc:
                raise PreviewError(str(exc)) from exc
            stamp = (machine, str(source), hashlib.sha256(deck.read_bytes()).hexdigest())
        else:
            stamp = version(source)
        key = hashlib.sha256(json.dumps(("charts-v1", stamp)).encode()).hexdigest()
        target = cache / (key + ".pdf")
        if target.is_file():
            return target
        # Concurrent opens of the same version share a single conversion.
        with (cache / (key + ".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if target.is_file():
                return target
            if not machine:
                shutil.copyfile(source, deck)
                if version(source) != stamp:
                    raise PreviewError("演示文稿正在更新，请刷新重试")
            pdf = convert(binary, deck, work)
            os.replace(pdf, target)
        for old in cache.iterdir():
            if old.suffix in (".pdf", ".lock") and old != target:
                try:
                    if old.stat().st_mtime < time.time() - 86400:
                        old.unlink()
                except OSError:
                    pass
        return target


if __name__ == "__main__":
    os.umask(0o077)
    try:
        result = {"file": str(preview(Path(sys.argv[1]), sys.argv[2]))}
    except PreviewError as exc:
        result = {"error": str(exc)}
    except subprocess.TimeoutExpired:
        result = {"error": "演示文稿预览超时，请刷新重试"}
    except OSError:
        result = {"error": "无法读取演示文稿或写入预览缓存"}
    print(json.dumps(result, ensure_ascii=False))
