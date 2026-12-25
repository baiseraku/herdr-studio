"""Exercise conversion caching without requiring LibreOffice on the test host."""
import sys
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch

sys.path.insert(0, str(Path("mods/studio").resolve()))
import slides
import transfer


class Slides(unittest.TestCase):
    def test_static_chart_copy(self):
        Path(".cache").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=Path(".cache").resolve()) as tmp:
            source = Path(tmp) / "slides.pptx"
            rels = b"""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
                <Relationship Type="chart" Target="charts/chart1.xml"/>
                <Relationship Type="package" Target="embeddings/data.xlsx"/>
                <Relationship Type="hyperlink" Target="https://example.org" TargetMode="External"/>
            </Relationships>"""
            with zipfile.ZipFile(source, "w") as deck:
                deck.writestr("ppt/charts/chart1.xml", b"<chart/>")
                deck.writestr("ppt/_rels/test.rels", rels)
                deck.writestr("ppt/embeddings/data.xlsx", b"hidden")
                deck.writestr("ppt/vbaProject.bin", b"macro")
                deck.writestr("ppt/media/image.png", b"picture")
                deck.writestr("ppt/media/icon.svg", b"<svg/>")
            original = source.read_bytes()
            with zipfile.ZipFile(slides.static_charts(source)) as cleaned:
                self.assertEqual(set(cleaned.namelist()), {
                    "ppt/charts/chart1.xml", "ppt/_rels/test.rels", "ppt/media/image.png"})
                links = cleaned.read("ppt/_rels/test.rels")
                self.assertIn(b"<Relationships ", links)
                self.assertIn(b"chart1.xml", links)
                self.assertNotIn(b"External", links)
                self.assertNotIn(b"xlsx", links)
            self.assertEqual(original, source.read_bytes())
            with zipfile.ZipFile(source, "a") as deck:
                deck.writestr("ppt/slides/slide1.xml", b"<oleObj/>")
            self.assertIsNone(slides.static_charts(source))

    def test_cache(self):
        Path(".cache").mkdir(exist_ok=True)
        with tempfile.TemporaryDirectory(dir=Path(".cache").resolve()) as tmp:
            source = Path(tmp) / "演示 文稿.PPTX"
            source.write_bytes(b"first")
            cache = Path(tmp) / "cache"

            code = 0

            class FakeProc:
                pid = 12345

                def __init__(self, args, **kwargs):
                    self.returncode = None
                    export(args, **kwargs)

                def wait(self, timeout=None):
                    self.returncode = code
                    return code

            def export(args, **kwargs):
                self.assertEqual(kwargs["env"]["SAL_USE_VCLPLUGIN"], "osx")
                self.assertTrue(kwargs.get("start_new_session"))
                copy = Path(args[-1])
                self.assertNotEqual(copy, source)
                self.assertTrue((copy.parent/"profile/user/registrymodifications.xcu").exists())
                if write_pdf:
                    copy.with_suffix(".pdf").write_bytes(b"%PDF-" + copy.read_bytes())

            write_pdf = True
            with patch.object(slides, "office", return_value="soffice"), \
                 patch.object(slides.subprocess, "Popen", side_effect=FakeProc) as invoke:
                first = slides.preview(source, cache=cache)
                self.assertEqual(first, slides.preview(source, cache=cache))
                self.assertEqual(invoke.call_count, 1)
                source.write_bytes(b"other")
                other = slides.preview(source, cache=cache)
                self.assertNotEqual(first, other)
                self.assertEqual(other.read_bytes(), b"%PDF-other")
                self.assertEqual(source.read_bytes(), b"other")
                with patch.object(transfer, "transfer", side_effect=transfer.TransferError("offline")):
                    with self.assertRaisesRegex(slides.PreviewError, "offline"):
                        slides.preview(source, "remote", cache)
                write_pdf = False
                source.write_bytes(b"bad")
                with self.assertRaises(slides.PreviewError):
                    slides.preview(source, cache=cache)
                self.assertEqual(len(list(cache.glob("*.pdf"))), 2)
                self.assertFalse(any(item.is_dir() for item in cache.iterdir()))
                # Orphaned tmp* dirs older than 1h are cleaned on next conversion.
                stale_tmp = cache / "tmp_orphan_old"
                stale_tmp.mkdir()
                fresh_tmp = cache / "tmp_orphan_new"
                fresh_tmp.mkdir()
                old_time = 1000.0
                import os
                os.utime(stale_tmp, (old_time, old_time))
                write_pdf = True
                source.write_bytes(b"third")
                slides.preview(source, cache=cache)
                self.assertFalse(stale_tmp.exists())
                self.assertTrue(fresh_tmp.exists())


if __name__ == "__main__":
    unittest.main()
