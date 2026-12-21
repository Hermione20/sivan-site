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
