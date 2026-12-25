"""Make a private, versioned PDF preview of a PowerPoint file for Render.swift."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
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


_active_proc = None
_active_work = None


def _kill_group(proc):
    if proc is None:
        return
    poll = getattr(proc, "poll", None)
    if poll is not None and poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        pass
    try:
        proc.wait(timeout=2)
    except (subprocess.TimeoutExpired, TypeError):
        pass


def _handle_sigterm(signum, _frame):
    _kill_group(_active_proc)
    if _active_work:
        shutil.rmtree(_active_work, ignore_errors=True)
    raise SystemExit(128 + signum)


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
        kind = rel.get("Type", "").split("/")[-1].lower()
        if (rel.get("TargetMode", "Internal") != "Internal"
                or ":" in target or target.startswith("//") or "\\" in target
                or kind in {"package", "oleobject", "control", "vbaproject",
                            "externallink", "olepackage", "vbadata"}):
            root.remove(rel)
    if not len(root):
        return None
    if len(root) == count:
        return data
    # Impress requires an unprefixed Relationships element.
    ET.register_namespace("", "http://schemas.openxmlformats.org/package/2006/relationships")
    return ET.tostring(root, encoding="utf-8", xml_declaration=True)


def read_bounded(archive, part, limit):
    with archive.open(part) as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        return None
    return data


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
            budget = 256 * 1024 * 1024
            with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as out:
                for part in parts:
                    name = part.filename
                    low = name.lower()
                    if "/embeddings/" in low or "/activex/" in low:
                        continue
                    if low.endswith((".xml", ".rels")):
                        data = read_bounded(src, part, min(32 * 1024 * 1024, budget))
                        if data is None or b"<!DOCTYPE" in data or b"\x00" in data:
                            return None
                        budget -= len(data)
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
                        if low.endswith((".png", ".jpg", ".jpeg", ".gif", ".bmp", ".emf", ".wmf", ".tiff")):
                            data = read_bounded(src, part, budget)
                            if data is None:
                                return None
                            budget -= len(data)
                            out.writestr(name, data)
        return dest
    except (zipfile.BadZipFile, RuntimeError, ET.ParseError, ValueError):
        return None


def convert(binary, source, folder):
    global _active_proc
    # A unique profile keeps the conversion separate from open LibreOffice windows.
    profile = folder / "profile"
    (profile / "user").mkdir(parents=True)
    charts = static_charts(source)
    config = PROFILE.format(disable_active="false" if charts else "true")
    (profile / "user/registrymodifications.xcu").write_text(config)
    source = charts or source
    # The generic headless backend can omit CJK glyphs from macOS system fonts.
    env = dict(os.environ, SAL_USE_VCLPLUGIN="osx")
    proc = subprocess.Popen([
        str(binary), "-env:UserInstallation=" + profile.as_uri(), "--headless",
        "--norestore", "--nodefault", "--nologo", "--convert-to", "pdf:impress_pdf_Export",
        "--outdir", str(folder), str(source)
    ], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
       stdin=subprocess.DEVNULL, start_new_session=True)
    _active_proc = proc
    try:
        returncode = proc.wait(timeout=90)
    except BaseException:
        _kill_group(proc)
        raise
    finally:
        if _active_proc is proc:
            _active_proc = None
    pdf = source.with_suffix(".pdf")
    if returncode or not pdf.is_file() or pdf.is_symlink():
        raise PreviewError("无法转换演示文稿，请检查文件是否损坏或需要密码")
    with pdf.open("rb") as stream:
        if stream.read(5) != b"%PDF-":
            raise PreviewError("未生成有效的分页预览")
    return pdf


def preview(source, machine="", cache=CACHE):
    global _active_work
    suffix = source.suffix.lower()
    if not source.is_absolute() or suffix not in (".ppt", ".pptx"):
        raise PreviewError("请选择 PPT 或 PPTX 文件")
    binary = office()
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache) as tmp:
        _active_work = tmp
        try:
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
                if source.stat().st_size > 100 * 1024 * 1024:
                    raise PreviewError("演示文稿超过 100 MiB 预览上限")
                stamp = version(source)
            key = hashlib.sha256(json.dumps(("charts-v1", stamp)).encode()).hexdigest()
            target = cache / (key + ".pdf")
            lock_path = cache / (key + ".lock")
            if target.is_file():
                try:
                    os.utime(target, None)
                except OSError:
                    pass
                return target
            # Concurrent opens of the same version share a single conversion.
            with lock_path.open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                try:
                    os.utime(lock_path, None)
                except OSError:
                    pass
                if target.is_file():
                    try:
                        os.utime(target, None)
                    except OSError:
                        pass
                    return target
                if not machine:
                    shutil.copyfile(source, deck)
                    if version(source) != stamp:
                        raise PreviewError("演示文稿正在更新，请刷新重试")
                pdf = convert(binary, deck, work)
                os.replace(pdf, target)
            now = time.time()
            cutoff = now - 86400
            tmp_cutoff = now - 3600
            for old in cache.iterdir():
                if old == target or old == lock_path or old == work:
                    continue
                try:
                    if old.is_dir() and old.name.startswith("tmp") and not old.is_symlink():
                        if old.stat().st_mtime < tmp_cutoff:
                            shutil.rmtree(old, ignore_errors=True)
                    elif old.suffix == ".pdf" and old.stat().st_mtime < cutoff:
                        old.unlink()
                    elif old.suffix == ".lock" and old.stat().st_mtime < cutoff:
                        fd = os.open(old, os.O_RDWR | os.O_NOFOLLOW)
                        try:
                            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                            if os.fstat(fd).st_mtime < cutoff:
                                old.unlink()
                        except BlockingIOError:
                            pass
                        finally:
                            os.close(fd)
                except OSError:
                    pass
            return target
        finally:
            if _active_work == tmp:
                _active_work = None


if __name__ == "__main__":
    os.umask(0o077)
    signal.signal(signal.SIGTERM, _handle_sigterm)
    try:
        machine = sys.argv[2] if len(sys.argv) > 2 else ""
        result = {"file": str(preview(Path(sys.argv[1]), machine))}
    except PreviewError as exc:
        result = {"error": str(exc)}
    except subprocess.TimeoutExpired:
        result = {"error": "演示文稿预览超时，请刷新重试"}
    except OSError:
        result = {"error": "无法读取演示文稿或写入预览缓存"}
    print(json.dumps(result, ensure_ascii=False))
