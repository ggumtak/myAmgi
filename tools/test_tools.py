#!/usr/bin/env python3
"""Unit tests for myAmgi update tools and the release file lists."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import textwrap
import tempfile
import unittest
from unittest.mock import patch
import zipfile

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

import apk_patch
import make_ota_manifest
import ui_bundles


def build_sample_apk(
    path: Path,
    *,
    dex_seed: bytes,
    lib_seed: bytes,
    asset_lines: list[str],
    extra_entries: dict[str, tuple[bytes, int]] | None = None,
) -> None:
    """Create a realistic ZIP/APK fixture with stored assets and deflated native/dex entries."""
    with zipfile.ZipFile(path, "w") as zf:
        # Large unchanged compressed native library (arm64-v8a)
        zf.writestr(
            "lib/arm64-v8a/libnative.so",
            lib_seed * 4000,
            compress_type=zipfile.ZIP_DEFLATED,
        )
        # Unchanged large stored dictionary/asset
        zf.writestr(
            "assets/hanja/dict.txt",
            ("".join(f"entry_{i:04d}\tmeaning_{i}\n" for i in range(400))).encode("utf-8"),
            compress_type=zipfile.ZIP_STORED,
        )
        # Stored asset that changes slightly line-by-line
        zf.writestr(
            "assets/card/card-base.css",
            ("".join(asset_lines)).encode("utf-8"),
            compress_type=zipfile.ZIP_STORED,
        )
        # Compressed classes.dex that changes between builds
        zf.writestr(
            "classes.dex",
            dex_seed * 500,
            compress_type=zipfile.ZIP_DEFLATED,
        )
        if extra_entries:
            for name, (content, ctype) in extra_entries.items():
                zf.writestr(name, content, compress_type=ctype)


class TestApkPatch(unittest.TestCase):
    def test_magic_is_8_bytes(self) -> None:
        self.assertEqual(apk_patch.MAGIC, b"AMGPAT01")
        self.assertEqual(len(apk_patch.MAGIC), 8)

    def test_make_and_apply_byte_exact_rebuild(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            old_apk = tmp_path / "old.apk"
            new_apk = tmp_path / "new.apk"
            patch_file = tmp_path / "update.patch"
            rebuilt_apk = tmp_path / "rebuilt.apk"

            base_lines = [f".c{i} {{ color: #{i % 9}{i % 9}{i % 9}; }}\n" for i in range(250)]
            updated_lines = list(base_lines)
            updated_lines[100] = ".c100 { color: #ff0000; }\n"
            updated_lines.append(".c250 { font-weight: bold; }\n")

            build_sample_apk(
                old_apk,
                dex_seed=b"DEX_V1_DATA_",
                lib_seed=b"ARM64_SO_PAYLOAD_ABCDEF0123456789",
                asset_lines=base_lines,
            )
            build_sample_apk(
                new_apk,
                dex_seed=b"DEX_V2_DATA_",
                lib_seed=b"ARM64_SO_PAYLOAD_ABCDEF0123456789",
                asset_lines=updated_lines,
            )

            written = apk_patch.make_patch_file(str(old_apk), str(new_apk), str(patch_file))
            self.assertTrue(written, "Patch should be written when significantly smaller than new APK")
            self.assertTrue(patch_file.is_file())
            self.assertLess(patch_file.stat().st_size, new_apk.stat().st_size * 0.65)

            patch_bytes = patch_file.read_bytes()
            self.assertTrue(patch_bytes.startswith(b"AMGPAT01"))

            apk_patch.apply_patch_file(str(old_apk), str(patch_file), str(rebuilt_apk))
            self.assertEqual(rebuilt_apk.read_bytes(), new_apk.read_bytes())
            self.assertEqual(apk_patch.sha256_file(str(rebuilt_apk)), apk_patch.sha256_file(str(new_apk)))

    def test_skips_patch_when_above_threshold(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            old_apk = tmp_path / "old.apk"
            new_apk = tmp_path / "new.apk"
            patch_file = tmp_path / "too_big.patch"

            with zipfile.ZipFile(old_apk, "w") as zf:
                zf.writestr("a.bin", os.urandom(4096), compress_type=zipfile.ZIP_STORED)
            with zipfile.ZipFile(new_apk, "w") as zf:
                zf.writestr("b.bin", os.urandom(4096), compress_type=zipfile.ZIP_STORED)

            written = apk_patch.make_patch_file(str(old_apk), str(new_apk), str(patch_file))
            self.assertFalse(written)
            self.assertFalse(patch_file.exists())

    def test_rejects_wrong_old_apk(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            old_apk = tmp_path / "old.apk"
            wrong_apk = tmp_path / "wrong.apk"
            new_apk = tmp_path / "new.apk"
            patch_file = tmp_path / "update.patch"
            out_apk = tmp_path / "out.apk"

            lines = [f"line {i}\n" for i in range(100)]
            build_sample_apk(old_apk, dex_seed=b"V1", lib_seed=b"SHARED_LIB_BYTES_", asset_lines=lines)
            build_sample_apk(wrong_apk, dex_seed=b"WRONG", lib_seed=b"SHARED_LIB_BYTES_", asset_lines=lines)
            build_sample_apk(new_apk, dex_seed=b"V2", lib_seed=b"SHARED_LIB_BYTES_", asset_lines=lines + ["new\n"])

            written = apk_patch.make_patch_file(str(old_apk), str(new_apk), str(patch_file))
            self.assertTrue(written)

            with self.assertRaises(ValueError):
                apk_patch.apply_patch_file(str(wrong_apk), str(patch_file), str(out_apk))
            self.assertFalse(out_apk.exists())

    def test_cli_sha256_and_apply(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            old_apk = tmp_path / "old.apk"
            new_apk = tmp_path / "new.apk"
            patch_file = tmp_path / "p.patch"
            rebuilt = tmp_path / "rebuilt.apk"

            lines = [f"line {i}\n" for i in range(100)]
            build_sample_apk(old_apk, dex_seed=b"D1", lib_seed=b"LIB_CHUNK_", asset_lines=lines)
            build_sample_apk(new_apk, dex_seed=b"D2", lib_seed=b"LIB_CHUNK_", asset_lines=lines + ["extra\n"])

            self.assertEqual(apk_patch.main(["apk_patch.py", "make", str(old_apk), str(new_apk), str(patch_file)]), 0)
            self.assertEqual(apk_patch.main(["apk_patch.py", "apply", str(old_apk), str(patch_file), str(rebuilt)]), 0)
            self.assertEqual(rebuilt.read_bytes(), new_apk.read_bytes())
            self.assertEqual(
                apk_patch.sha256_file(str(rebuilt)),
                hashlib.sha256(new_apk.read_bytes()).hexdigest(),
            )
            self.assertEqual(apk_patch.main(["apk_patch.py", "sha256", str(rebuilt)]), 0)


class TestMakeOtaManifest(unittest.TestCase):
    def test_manifest_generation_and_flattened_files(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            assets_dir = tmp_path / "assets"
            out_dir = tmp_path / "dist" / "ota"

            tracked = {
                "hanja/anki-tap.js": b"console.log('hanja tap');\n",
            }
            for rel, content in tracked.items():
                p = assets_dir / rel
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(content)

            # Untracked file should not appear in manifest or out_dir
            untracked = assets_dir / "other/ignore.txt"
            untracked.parent.mkdir(parents=True, exist_ok=True)
            untracked.write_bytes(b"ignore me")
            # Retired assets (no longer shipped or read) must not be synced either
            retired = assets_dir / "card/card-base.css"
            retired.parent.mkdir(parents=True, exist_ok=True)
            retired.write_bytes(b"body {}\n")

            rc = make_ota_manifest.main(
                [
                    "--assets-dir",
                    str(assets_dir),
                    "--out-dir",
                    str(out_dir),
                    "--version",
                    "42",
                    "--repo",
                    "ggumtak/myAmgi",
                ]
            )
            self.assertEqual(rc, 0)

            manifest_path = out_dir / "ota-manifest.json"
            self.assertTrue(manifest_path.is_file())
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))

            self.assertEqual(manifest["version"], 42)
            self.assertIn("generatedAt", manifest)
            self.assertRegex(manifest["generatedAt"], r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")

            files = manifest["files"]
            self.assertEqual(len(files), 1)
            by_path = {entry["path"]: entry for entry in files}

            for rel, content in tracked.items():
                expected_asset = "ota__" + rel.replace("/", "__")
                expected_sha = hashlib.sha256(content).hexdigest()
                entry = by_path[rel]
                self.assertEqual(entry["assetName"], expected_asset)
                self.assertEqual(entry["sha256"], expected_sha)
                self.assertEqual(entry["size"], len(content))
                self.assertEqual(
                    entry["url"],
                    f"https://github.com/ggumtak/myAmgi/releases/download/update-files/{expected_asset}",
                )
                copied = out_dir / expected_asset
                self.assertTrue(copied.is_file())
                self.assertEqual(copied.read_bytes(), content)

            self.assertFalse((out_dir / "ota__other__ignore.txt").exists())
            self.assertFalse((out_dir / "ota__card__card-base.css").exists())

    def test_handles_partial_missing_assets(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            assets_dir = tmp_path / "assets"
            out_dir = tmp_path / "ota"
            assets_dir.mkdir(parents=True, exist_ok=True)

            # A tracked asset missing from the assets dir is skipped, not an error
            manifest = make_ota_manifest.generate_ota_manifest(
                assets_dir=assets_dir,
                out_dir=out_dir,
                version=7,
            )
            self.assertEqual(manifest["version"], 7)
            self.assertEqual(manifest["files"], [])

    def test_default_and_explicit_tag_in_urls(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            assets_dir = tmp_path / "assets"
            js = assets_dir / "hanja/anki-tap.js"
            js.parent.mkdir(parents=True, exist_ok=True)
            js.write_bytes(b"// tap\n")

            default = make_ota_manifest.generate_ota_manifest(
                assets_dir=assets_dir, out_dir=tmp_path / "a", version=1, repo="o/r"
            )
            self.assertEqual(
                default["files"][0]["url"],
                "https://github.com/o/r/releases/download/update-files/ota__hanja__anki-tap.js",
            )
            # The download page release must never be the OTA source by default.
            self.assertNotIn("/latest/", default["files"][0]["url"])

            explicit = make_ota_manifest.generate_ota_manifest(
                assets_dir=assets_dir, out_dir=tmp_path / "b", version=1, repo="o/r", tag="other"
            )
            self.assertEqual(
                explicit["files"][0]["url"],
                "https://github.com/o/r/releases/download/other/ota__hanja__anki-tap.js",
            )


class TestUiBundles(unittest.TestCase):
    files = ["ui-bundle.zip", "ui-version.json"]

    def test_compatibility_follows_the_real_apk_even_if_run_numbers_skip(self) -> None:
        policy = {"minBuild": "apk", "profileProtocol": 2}
        for build in ("179", "185"):
            self.assertEqual(179, ui_bundles.minimum_build(policy, build, "179"))
        for native in (None, "999"):
            with self.assertRaises(ValueError):
                ui_bundles.minimum_build(policy, "179", native)

    @unittest.skipUnless(shutil.which("bash") and shutil.which("jq"), "workflow uses Bash and jq")
    def test_build_mode_and_apk_number(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        step = workflow.split("- name: Decide build mode", 1)[1].split("\n      - ", 1)[0]
        script = textwrap.dedent(step.split("        run: |\n", 1)[1])
        fake = '''#!/usr/bin/env bash
            case "$1 $2" in
              "api "*) cat ok_runs ;;
              "release view") [ -f assets ] || exit 1; cat assets ;;
              *) exit 2 ;;
            esac'''

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "bin").mkdir()
            (root / "bin/gh").write_text(textwrap.dedent(fake), encoding="utf-8", newline="\n")
            (root / "bin/gh").chmod(0o755)
            repo = root / "repo"
            (repo / "web").mkdir(parents=True)

            def git(*args: str) -> str:
                return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *args], cwd=repo,
                                      capture_output=True, text=True, check=True).stdout.strip()

            def commit(**files: str) -> str:
                for name, text in files.items():
                    path = {"props": "gradle.properties", "kt": "App.kt", "ui": "web/a.ts",
                            "policy": "web/min-native-build.json"}[name]
                    (repo / path).write_text(text, encoding="utf-8", newline="\n")
                    git("add", path)
                git("commit", "-qm", "c")
                return git("rev-parse", "HEAD")

            def decide(published: int | None, ok_runs: str = "", force: bool = False) -> str:
                if published is None:
                    (repo / "assets").unlink(missing_ok=True)
                else:
                    (repo / "assets").write_text(f"myAmgi-Pro-{published}.apk\n", newline="\n")
                (repo / "ok_runs").write_text(ok_runs, newline="\n")
                for name in ("out", "env", "summary"):
                    (root / name).write_text("")
                result = subprocess.run(
                    ["bash", "-c", 'export PATH="$PWD/../bin:$PATH"\n' + script], cwd=repo, text=True,
                    encoding="utf-8", capture_output=True, env={
                        **os.environ, "GITHUB_OUTPUT": "../out", "GITHUB_ENV": "../env",
                        "GITHUB_STEP_SUMMARY": "../summary", "GITHUB_REPOSITORY": "o/r",
                        "GITHUB_SHA": git("rev-parse", "HEAD"), "FORCE_APK": "true" if force else "false"})
                if result.returncode:
                    self.assertIn("::error::", result.stdout, result.stderr)
                    self.assertEqual("", (root / "out").read_text())
                    return "refused"
                env = dict(line.split("=") for line in (root / "env").read_text().split())
                self.assertEqual(env["BUILD_NUMBER"], env["UI_NATIVE_BUILD"])
                full = (root / "out").read_text().strip() == "apk_needed=true"
                return ("apk " if full else "ui ") + env["BUILD_NUMBER"]

            git("init", "-q")
            git("config", "core.autocrlf", "false")
            commit(props="a=1\n", kt="1", ui="1", policy='{"minBuild":96,"profileProtocol":2}')
            # APK 96 was built by run 96 of this file, before apkBuild existed.
            git("tag", "latest")
            commit(ui="2")
            self.assertEqual("refused", decide(96, "95\n"))
            self.assertEqual("ui 96", decide(96, "96\n"))
            commit(props="a=1\napkBuild=97\n", kt="2")
            self.assertEqual("apk 97", decide(96, "96\n"))
            # The tag moved but APK 97 never arrived: the next commit still ships 97.
            git("tag", "-f", "latest")
            self.assertEqual("apk 97", decide(96))
            commit(ui="3")
            self.assertEqual("apk 97", decide(96))
            # 97 arrived but its run failed later. Only that commit may publish 97 again.
            self.assertEqual("refused", decide(97))
            git("tag", "-f", "latest")
            self.assertEqual("apk 97", decide(97))
            # Released. UI-only commits go out over the air whatever the run numbers are.
            commit(ui="4")
            self.assertEqual("ui 97", decide(97, "104\n"))
            self.assertEqual("refused", decide(97, "104\n", force=True))
            commit(kt="3")
            self.assertEqual("refused", decide(97, "104\n"))
            commit(props="a=1\napkBuild=98\n")
            self.assertEqual("apk 98", decide(97, "104\n"))
            self.assertEqual("refused", decide(None, "104\n"))
            commit(props="a=1\n")
            self.assertEqual("refused", decide(97, "104\n"))
            git("tag", "-d", "latest")
            commit(props="a=1\napkBuild=1\n")
            self.assertEqual("apk 1", decide(None))

    def test_the_apk_number_and_the_ui_version_stay_apart(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        # The run number only names UI versions: Vite, and the check of its output.
        self.assertEqual(2, len(re.findall(r"github\.run_number|GITHUB_RUN_NUMBER", workflow)))
        self.assertIn("BUILD_NUMBER: ${{ github.run_number }}\n        run: |\n          npm ci", workflow)
        self.assertIn('ui_bundles.py "$GITHUB_RUN_NUMBER"', workflow)
        self.assertRegex((TOOLS_DIR.parent / "gradle.properties").read_text(encoding="utf-8"), r"(?m)^apkBuild=\d+$")

    def test_the_committed_ui_keeps_serving_the_installed_apk_96(self) -> None:
        policy = json.loads((TOOLS_DIR.parent / "web/min-native-build.json").read_text(encoding="utf-8"))
        self.assertEqual({"minBuild": 96, "profileProtocol": 2}, policy)
        # A newer APK must not raise the floor and cut the older one off from UI updates.
        for native in ("97", "96"):
            self.assertEqual(96, ui_bundles.minimum_build(policy, "104", native))

    def test_ui_only_release_checks_every_file_and_the_published_native_version(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"UI_NATIVE_BUILD": "179"}):
            web, dist = Path(tmp) / "web", Path(tmp) / "out"
            web.mkdir()
            (web / "min-native-build.json").write_text('{"minBuild":"apk","profileProtocol":2}')

            def stamp(root: Path) -> None:
                hashes = {f.relative_to(root).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
                          for f in root.rglob("*") if f.is_file() and f.name != "ui-checks.json"}
                (root / "ui-checks.json").write_text(json.dumps(hashes))

            root = web / "dist"
            root.mkdir()
            for name in ui_bundles.REQUIRED:
                (root / name).write_text("shared")
            meta = {"version": "2.0.185", "flavor": "pro", "minBuild": 179, "profileProtocol": 2}
            (root / "ui-version.json").write_text(json.dumps(meta))
            (root / "friends").mkdir()
            (root / "friends/egg.webp").write_bytes(b"art")
            stamp(root)

            def package() -> None:
                ui_bundles.package_ui(web, dist, "185", False)

            package()
            self.assertEqual({p.name for p in dist.iterdir()}, set(self.files))
            with patch.object(ui_bundles, "MAX_EXPANDED", 32), self.assertRaisesRegex(ValueError, "exceeds OTA limits"):
                package()
            (root / "index.html").write_text("changed")
            with self.assertRaisesRegex(ValueError, "checksum manifest"):
                package()
            for change in [{"minBuild": 65}, {"flavor": "other"}]:
                (root / "ui-version.json").write_text(json.dumps({**meta, **change}))
                stamp(root)
                with self.assertRaisesRegex(ValueError, "unexpected UI version"):
                    package()

    def test_every_build_verifies_the_engine_before_gradle_and_tests_the_web_against_it(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        steps = workflow.split("  keep-signing-key:", 1)[0].split("\n      - ")[1:]
        def position(text: str) -> int:
            return next(i for i, step in enumerate(steps) if text in step)
        fetch = position("python3 tools/backend/fetch.py --lock tools/backend/lock.json")
        desktop = position("run: ./gradlew --stacktrace :desktop:installDist")
        self.assertEqual(desktop, position("run: ./gradlew"))
        self.assertLess(fetch, desktop)
        self.assertLess(desktop, position("npm test"))
        for step in (steps[fetch], steps[desktop]):
            self.assertNotIn("if:", step)
            self.assertNotIn("continue-on-error", step)

    def test_both_release_paths_publish_the_zip_before_the_announcement(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        self.assertEqual(workflow.split("UI_FILES: ", 1)[1].splitlines()[0].split(), self.files)
        verify = workflow.split("- name: Package and verify the Pro UI bundle", 1)[1].split("- name:", 1)[0]
        self.assertNotIn("if:", verify)
        self.assertIn("python3 tools/ui_bundles.py", verify)
        full, ota = workflow.split("- name: Publish OTA-only UI bundle")
        self.assertIn('for name in $UI_FILES; do', full)
        self.assertIn('update_files+=("dist/$name")', full)
        self.assertIn('upload_new update-files "${update_files[@]}"', full)
        ota = ota.split("- name:", 1)[0]
        self.assertIn('for name in $UI_FILES; do\n            retry 5 gh release upload update-files "dist/$name"', ota)
        self.assertNotIn("prune update-files", ota)
        self.assertNotIn("upload latest", ota)

    @unittest.skipUnless(shutil.which("bash"), "workflow uses Bash")
    def test_prune_only_rotates_stale_pro_apks_and_delta_patches(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        start = workflow.index("          stale()")
        end = workflow.index("          upload_new()", start)
        script = textwrap.dedent(workflow[start:end]) + """
            pro_apk="myAmgi-Pro-185.apk"
            for name in "$@"; do
                for tag in latest update-files; do
                    if stale "$tag" "$name"; then echo "$tag $name"; fi
                done
            done
        """
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp) / "dist"
            dist.mkdir()
            patch_name = "myAmgi-Pro-185.from-179.patch"
            (dist / patch_name).write_bytes(b"new patch")
            result = subprocess.run([
                "bash", "-ec", script, "test", "myAmgi-Pro-179.apk", "myAmgi-Pro-185.apk",
                "myAmgi-Pro-179.from-172.patch", patch_name, "myAmgi-Other-179.apk",
                "myAmgi-Other-179.from-172.patch", "ui-version-other.json", "ui-bundle-other.zip", *self.files,
            ], cwd=tmp, capture_output=True, text=True, check=True)
            self.assertEqual(result.stdout.splitlines(), [
                "latest myAmgi-Pro-179.apk", "update-files myAmgi-Pro-179.from-172.patch",
            ])

    def test_packages_and_checks_the_pro_apk_and_standalone_ota(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"UI_NATIVE_BUILD": "97"}):
            web, dist = Path(tmp) / "web", Path(tmp) / "dist"
            root = web / "dist"
            root.mkdir(parents=True)
            dist.mkdir()
            (web / "min-native-build.json").write_text('{"minBuild":65}')
            files = dict.fromkeys(ui_bundles.REQUIRED, b"shared")
            files["ui-version.json"] = json.dumps(
                {"version": "2.0.65", "minBuild": 65, "flavor": "pro"}
            ).encode()
            files["friends/egg.webp"] = b"art"
            apk_path = dist / "myAmgi-Pro-97.apk"
            with zipfile.ZipFile(apk_path, "w") as apk:
                for name, content in files.items():
                    (root / name).parent.mkdir(exist_ok=True)
                    (root / name).write_bytes(content)
                    apk.writestr("assets/ui/" + name, content)
            for apks in (False, True):
                ui_bundles.package_ui(web, dist, "65", apks)
                self.assertEqual({p.name for p in dist.glob("ui-*")}, set(self.files))
                with zipfile.ZipFile(dist / "ui-bundle.zip") as bundle:
                    self.assertEqual(bundle.read("ui-version.json"), (dist / "ui-version.json").read_bytes())
                    self.assertEqual(bundle.read("friends/egg.webp"), b"art")
            with patch.dict(os.environ, {"UI_NATIVE_BUILD": "64"}), self.assertRaisesRegex(ValueError, "cannot run"):
                ui_bundles.package_ui(web, dist, "65", True)
            with patch.object(ui_bundles, "MAX_ZIP", 32), self.assertRaisesRegex(ValueError, "exceeds OTA limits"):
                ui_bundles.package_ui(web, dist, "65", False)
            with self.assertRaisesRegex(ValueError, "unexpected UI version or flavor"):
                ui_bundles.package_ui(web, dist, "66", False)
            (root / "index.html").write_bytes(b"different")
            with self.assertRaisesRegex(ValueError, "wrong UI asset"):
                ui_bundles.package_ui(web, dist, "65", True)
            (root / "index.html").write_bytes(files["index.html"])
            with zipfile.ZipFile(apk_path, "a") as apk:
                apk.writestr("assets/ui/friends/leak.webp", b"unexpected")
            with self.assertRaisesRegex(ValueError, "file list"):
                ui_bundles.package_ui(web, dist, "65", True)
            (web / "min-native-build.json").write_text('{"minBuild":64}')
            with self.assertRaisesRegex(ValueError, "share an OTA channel"):
                ui_bundles.package_ui(web, dist, "65", False)

    def test_proof_is_excluded_from_the_ui(self) -> None:
        for name, data in [
            ("proof.html", b"entry"), ("assets/proof-12abCdEe.js", b"js"),
            ("assets/test.js", b"window.roomProof"), ("assets/shared.js", b"@playwright/test"),
        ]:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "Development"):
                ui_bundles.check_no_proof({name: data})

    def test_rejects_proof_data_outside_the_ui_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.apk"
            with zipfile.ZipFile(path, "w") as apk:
                apk.writestr("assets/ui/index.html", b"ui")
                apk.writestr("res/raw/unused", b"window.roomProof")
            with self.assertRaisesRegex(ValueError, "Development"):
                ui_bundles.check_apk(path, {"index.html": b"ui"})


if __name__ == "__main__":
    unittest.main()
