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

            def export(args, **kwargs):
                self.assertEqual(kwargs["env"]["SAL_USE_VCLPLUGIN"], "osx")
                copy = Path(args[-1])
                self.assertNotEqual(copy, source)
                self.assertTrue((copy.parent/"profile/user/registrymodifications.xcu").exists())
                copy.with_suffix(".pdf").write_bytes(b"%PDF-" + copy.read_bytes())
                return slides.subprocess.CompletedProcess(args, 0)

            with patch.object(slides, "office", return_value="soffice"), \
                 patch.object(slides.subprocess, "run", side_effect=export) as invoke:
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
                invoke.side_effect = None
                invoke.return_value = slides.subprocess.CompletedProcess([], 0)
                source.write_bytes(b"bad")
                with self.assertRaises(slides.PreviewError):
                    slides.preview(source, cache=cache)
                self.assertEqual(len(list(cache.glob("*.pdf"))), 2)
                self.assertFalse(any(item.is_dir() for item in cache.iterdir()))


if __name__ == "__main__":
    unittest.main()
