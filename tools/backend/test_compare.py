import base64
import copy
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import compare
from assets import assets, digest
from study import set_study_day, snapshot, validate


class ComparisonTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    @patch("study.time.localtime", time.gmtime)
    def test_rollover_matches_creation_day(self):
        # The UTC morning CI run used yesterday at 21:00 as its day boundary.
        # Falling back to 04:00 instead makes this collection 31 days old.
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE col(crt);
            INSERT INTO col VALUES(0);
            CREATE TABLE config(key TEXT PRIMARY KEY, usn, mtime_secs, val);
        """)
        for hour in (9, 18):  # missing key, then an existing key
            epoch = 20000 * 86400 + hour * 3600 + 39 * 60
            set_study_day(db, epoch)
            crt, = db.execute("SELECT crt FROM col").fetchone()
            val, = db.execute("SELECT val FROM config WHERE key='rollover'").fetchone()
            self.assertEqual(val, str((hour + 12) % 24).encode())
            self.assertEqual(epoch - crt, 30 * 86400 + 12 * 3600 + 39 * 60)

    def test_java_logs_survive_failure_and_keep_seed_separate(self):
        with patch.object(compare, "REPORT", self.root):
            compare.run_java("central-seed", [sys.executable, "-c", "print('seed')"])
            failure = "import sys; print('native loader'); sys.exit('daysElapsed=31')"
            with self.assertRaisesRegex(RuntimeError, "central-study.stderr.log:\ndaysElapsed=31"):
                compare.run_java("central-study", [sys.executable, "-c", failure])
            self.assertEqual((self.root / "central-seed.stdout.log").read_text(), "seed\n")
            self.assertEqual((self.root / "central-study.stdout.log").read_text(), "native loader\n")
            self.assertEqual((self.root / "central-study.stderr.log").read_text(), "daysElapsed=31\n")

    def test_json_differences_are_not_ignored(self):
        document = {"trace": [{"id": 101, "kind": "NEW", "states": "0a", "counts": [1, 0, 0]}],
                    "config": [{"key": "rollover", "val": 4}], "cards": [{"due": 2}],
                    "revlog": [{"id": 1500, "time": 710}], "presets": [{"config": "aa"}]}
        with patch.object(compare, "REPORT", self.root):
            compare.save("central-study.json", document)
            compare.save("stock-study.json", document)
            self.assertEqual(compare.differences("study.json"), "")
            for section, rows in document.items():
                for key in rows[0]:
                    changed = copy.deepcopy(document)
                    changed[section][0][key] = None
                    compare.save("stock-study.json", changed)
                    self.assertIn(f'"{key}"', compare.differences("study.json"))

    def test_relative_times(self):
        path = self.root / "synthetic.sqlite"
        db = sqlite3.connect(path)
        self.addCleanup(db.close)
        db.executescript("""
            CREATE TABLE cards(id, mod, data);
            CREATE TABLE config(key, mtime_secs, val);
            CREATE TABLE deck_config(id, config);
            CREATE TABLE decks(id, mtime_secs, common, kind);
            CREATE TABLE revlog(id, time);
            INSERT INTO cards VALUES(1, 101, '{"lrt": 97}');
            INSERT INTO revlog VALUES(95000, 700),(96500, 701);
        """)
        original = snapshot(path, 100)
        db.executescript("""
            UPDATE cards SET mod=201, data='{"lrt": 197}';
            UPDATE revlog SET id=id+100000;
        """)
        self.assertEqual(snapshot(path, 200), original)
        self.assertEqual(original["revlog"], [{"id": 0, "time": 700}, {"id": 1500, "time": 701}])
        db.executescript("UPDATE revlog SET id=id+1 WHERE time=701;")
        self.assertNotEqual(snapshot(path, 200), original)

    def test_empty_study_cannot_pass(self):
        with self.assertRaises(ValueError):
            validate({"trace": [], "revlog": []}, 0)

    def test_jni_exports_and_architecture(self):
        symbols = ["Java_net_ankiweb_rsdroid_NativeMethods_" + method
                   for method in ("closeBackend", "openBackend", "runMethodRaw")]
        elf = "Machine: AArch64\n" + "\n".join("GLOBAL DEFAULT 12 " + s for s in symbols)
        with patch("compare.subprocess.check_output", return_value=elf + "\nGLOBAL UND Java_import"):
            self.assertEqual(compare.exports(Path("arm64.so")), symbols)
            with self.assertRaises(ValueError):
                compare.exports(Path(compare.LINUX))
        pe = "file format pei-x86-64\n" + "\n".join(symbols[:-1])
        with patch("compare.subprocess.check_output", return_value=pe):
            with self.assertRaises(ValueError):
                compare.exports(Path(compare.WINDOWS))

    def bundle(self, version, funcs, code):
        path = self.root / "android.aar"
        name = f"start.h{version}.mjs"
        script = f'__sveltekit_{version} = import("{name}")'
        csp = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
        with ZipFile(path, "w") as z:
            def put(key, data):
                z.writestr("assets/backend/" + key, data)
            put("ts_funcs.txt", funcs)
            put("sveltekit/index.html", f"sha256-{csp}<script>{script}</script>")
            put("sveltekit/app/version.json", json.dumps({"version": version}))
            put("sveltekit/app/immutable/entry/" + name, code)
        return assets(path)

    def test_only_build_noise_is_normalized(self):
        a = self.bundle("1234567890000", "a\nb\n", "hello")
        self.assertEqual(a, self.bundle("1234567890001", "b\na\n", "hello"))
        self.assertNotEqual(a, self.bundle("1234567890001", "b\na\n", "changed"))
        self.assertNotEqual(a, self.bundle("1234567890001", "a\n", "hello"))

    def test_published_inputs_and_assets(self):
        cache = Path(os.environ.get("GRADLE_USER_HOME", Path.home() / ".gradle"))
        cache /= "caches/modules-2/files-2.1/io.github.david-allison"
        for file, expected in compare.PINS["artifacts"].items():
            name, ext = file.split(".")
            path = compare.ROOT / "central" / file
            if not path.is_file():
                version = compare.PINS["version"]
                path = next((cache / name / version).glob(f"*/{name}-{version}.{ext}"), None)
                if path is None:
                    self.skipTest("run compare.py --prepare or populate the Gradle cache")
            self.assertEqual(digest(path.read_bytes()), expected)
            if file == compare.AAR:
                manifest = assets(path)
                self.assertEqual(len(manifest), 173)
                self.assertIn("js/reviewer.js", manifest)
                self.assertIn("sveltekit/index.html", manifest)
                with ZipFile(path) as src, ZipFile(self.root / file, "w") as dst:
                    for key in src.namelist():
                        if key.startswith("assets/") and key != "assets/backend/js/reviewer.js":
                            dst.writestr(key, src.read(key))
                self.assertEqual(manifest.keys() - assets(self.root / file).keys(), {"js/reviewer.js"})


if __name__ == "__main__":
    unittest.main()
