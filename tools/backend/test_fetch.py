import hashlib
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
from pathlib import Path
from unittest.mock import patch

import fetch

HERE = Path(__file__).resolve().parent
NS = {"m": "http://maven.apache.org/POM/4.0.0"}


class FetchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.source = self.root / "artifact"
        self.source.mkdir()
        self.lock = json.loads((HERE / "lock.json").read_text(encoding="utf-8"))
        for name, spec in self.lock["files"].items():
            (self.source / name).write_bytes(name.encode())
            spec["sha256"] = hashlib.sha256(name.encode()).hexdigest()
        self.gradle = self.root / "gradle.properties"
        self.select(self.lock["group"], self.lock["version"])

    def select(self, group, version):
        self.gradle.write_text(f"# engine\nengineGroup={group}\nengineVersion={version}\n", encoding="utf-8")

    def run_fetch(self, source=True):
        path = self.root / "lock.json"
        path.write_text(json.dumps(self.lock), encoding="utf-8")
        return fetch.fetch(path, self.root / "repo", self.gradle, self.source if source else None)

    def target(self, artifact, extension):
        version = self.lock["version"]
        return self.root / "repo/com/ggumtak/myamgi/engine" / artifact / version / f"{artifact}-{version}.{extension}"

    def test_layout_and_dependencies(self):
        self.assertTrue(self.run_fetch())
        self.assertEqual(b"anki-backend-android.aar", self.target("anki-backend-android", "aar").read_bytes())
        root = ET.parse(self.target("anki-backend-android", "pom")).getroot()
        found = {(d.find("m:groupId", NS).text, d.find("m:artifactId", NS).text,
                  d.find("m:version", NS).text, d.find("m:scope", NS).text)
                 for d in root.iterfind("m:dependencies/m:dependency", NS)}
        self.assertIn((self.lock["group"], "anki-backend-core", self.lock["version"], "compile"), found)
        self.assertIn(("androidx.sqlite", "sqlite-framework", "2.7.0", "runtime"), found)
        self.assertEqual(6, len(found))

    def test_verified_files_are_reused_and_damaged_ones_replaced(self):
        self.run_fetch()
        with patch("urllib.request.urlopen", side_effect=AssertionError("no download expected")):
            self.run_fetch(source=False)
        jar = self.target("anki-backend-core", "jar")
        jar.write_bytes(b"damaged")
        self.run_fetch()
        self.assertEqual(b"anki-backend-core.jar", jar.read_bytes())

    def test_wrong_hash_leaves_nothing_behind(self):
        (self.source / "anki-backend-core.jar").write_bytes(b"other")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.run_fetch()
        self.assertEqual([], [p for p in (self.root / "repo").rglob("*") if p.is_file()])

    def test_the_selected_version_must_match_the_lock(self):
        self.select(self.lock["group"], "0.1.77-anki26.09.4-v1-other")
        with self.assertRaisesRegex(ValueError, "engineVersion"):
            self.run_fetch()

    def test_the_central_engine_needs_no_files(self):
        self.select("io.github.david-allison", "0.1.77-anki26.09.4")
        self.assertFalse(self.run_fetch())
        self.assertFalse((self.root / "repo").exists())

    def test_the_committed_lock_and_gradle_selection_agree(self):
        lock = json.loads((HERE / "lock.json").read_text(encoding="utf-8"))
        selected = fetch.properties(HERE.parent.parent / "gradle.properties")
        self.assertRegex(lock["tag"], r"^engine-v1-[0-9a-f]{12}$")
        self.assertTrue(lock["version"].endswith(lock["tag"].removeprefix("engine-")))
        if selected["engineGroup"] == lock["group"]:
            self.assertEqual(lock["version"], selected["engineVersion"])
        # The app and the repository must point to the source of the engine they ship.
        root = HERE.parent.parent
        page = f"https://github.com/{lock['repository']}/releases/tag/{lock['tag']}"
        host = root / "core/src/main/kotlin/com/ggumtak/myamgi/host/HostApi.kt"
        self.assertIn(f'"{page}"', host.read_text(encoding="utf-8"))
        self.assertIn(page, (root / "NOTICE.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
