"""Exercise sync in a disposable project, never the configured personal vault."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


class VaultSync(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name) / "site"
        self.script = self.project / "scripts/sync_vault.py"
        self.script.parent.mkdir(parents=True)
        shutil.copyfile(Path(__file__).resolve().parents[1] / "scripts/sync_vault.py", self.script)
        self.vault = Path(temp.name) / "vault"
        self.vault.mkdir()
        self.docs = self.project / "src/content/docs"

    def sync(self, vault):
        return subprocess.run(
            [sys.executable, str(self.script)], cwd=self.project,
            env={**os.environ, "OBSIDIAN_VAULT": str(vault), "PYTHONUTF8": "1"},
            capture_output=True, encoding="utf-8",
        )

    def test_empty_or_overlapping_input_preserves_notes(self):
        self.docs.mkdir(parents=True)
        old = self.docs / "old.md"
        old.write_text("old")
        for source in (self.vault, self.docs, self.project):
            with self.subTest(source=source):
                self.assertNotEqual(self.sync(source).returncode, 0)
                self.assertEqual(old.read_text(), "old")

    def test_native_password_does_not_generate_public_excerpt(self):
        folder = self.vault / "锑记事"
        folder.mkdir()
        note = folder / "未命名.md"
        note.write_text('---\ncontentPassword: "001#test"\n---\n# Secret\nHidden text', encoding="utf-8")
        result = self.sync(self.vault)
        self.assertEqual(result.returncode, 0, result.stderr)
        front, body = next(self.docs.rglob("*.md")).read_text(encoding="utf-8").split("---\n", 2)[1:]
        self.assertIn('contentPassword: "001#test"', front)
        self.assertIn("tableOfContents: false", front)
        self.assertNotIn("Secret", front)
        self.assertNotIn("Hidden", front)
        self.assertIn("Hidden text", body)
        note.write_text('---\ncontentPassword: ""\n---\nPrivate', encoding="utf-8")
        self.assertNotEqual(self.sync(self.vault).returncode, 0)

    def test_html_without_markdown_has_a_category(self):
        (self.vault / "guide.html").write_text("<title>Guide</title>")
        result = self.sync(self.vault)
        self.assertEqual(result.returncode, 0, result.stderr)
        data = self.project / "src/data"
        groups = json.loads((data / "sidebar.json").read_text(encoding="utf-8"))
        self.assertEqual(groups[0]["pages"][0]["href"], "/notes/guide/")
        self.assertTrue((self.project / "public/notes/guide/index.html").exists())

    def test_markdown_sync(self):
        (self.vault / "hello.md").write_text("# Hello")
        result = self.sync(self.vault)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(list(self.docs.rglob("*.md"))), 1)
        stats = json.loads((self.project / "src/data/stats.json").read_text(encoding="utf-8"))
        self.assertNotIn("source", stats)
        self.assertEqual(stats["files"], 1)

    def test_nav_keeps_original_folder_names(self):
        folder = self.vault / "学习笔记" / "嵌入式"
        folder.mkdir(parents=True)
        other = self.vault / "锑记事"
        other.mkdir()
        (other / "entry.md").write_text("Test")
        (folder.parent / "embedded-c.html").write_text("<title>C</title>")
        (folder / "SPI 原理.md").write_text("---\ntitle: SPI 原理\n---\n\n# SPI 原理\n", encoding="utf-8")
        result = self.sync(self.vault)
        self.assertEqual(result.returncode, 0, result.stderr)
        nav = json.loads((self.project / "src/data/nav.json").read_text(encoding="utf-8"))
        self.assertEqual([n["label"] for n in nav], ["学习笔记", "锑记事"])
        self.assertEqual(nav[0]["items"][-1]["link"], "/notes/embedded-c/")
        folders = [item for item in nav[0]["items"] if "items" in item]
        self.assertEqual([f["label"] for f in folders], ["嵌入式"])
        self.assertEqual(folders[0]["items"][0]["label"], "SPI 原理")
        self.assertTrue(folders[0]["items"][0]["link"].startswith("/notes/note-62f8a8/"))
