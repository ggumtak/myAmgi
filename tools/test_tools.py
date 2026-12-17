#!/usr/bin/env python3
"""Unit tests for myAmgi update tools and the release file lists."""

from __future__ import annotations

import gzip
import hashlib
import json
import os
from pathlib import Path
import sys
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
    files = ["ui-bundle.zip", "ui-bundle-comet.zip", "ui-version.json", "ui-version-comet.json"]

    def test_compatibility_follows_the_real_apk_even_if_run_numbers_skip(self) -> None:
        policy = {"minBuild": "apk", "profileProtocol": 2}
        self.assertEqual(179, ui_bundles.minimum_build(policy, "179", True, "179"))
        self.assertEqual(179, ui_bundles.minimum_build(policy, "185", False, "179"))
        for apks, native in [(True, "178"), (False, None), (False, "999")]:
            with self.assertRaises(ValueError):
                ui_bundles.minimum_build(policy, "179", apks, native)
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        self.assertIn("UI_NATIVE_BUILD=$apk_build", workflow)
        self.assertIn("UI_NATIVE_BUILD=$BUILD_NUMBER", workflow)
        self.assertIn("myAmgi-Comet-$apk_build.apk", workflow)
        self.assertIn('grep -Fxq "$apk_build" <<< "$ok_runs"', workflow)
        self.assertIn('git show "$base:web/min-native-build.json"', workflow)
        self.assertIn('.profileProtocol == $next[0].profileProtocol', workflow)

    def test_ui_only_release_checks_every_file_and_the_published_native_version(self) -> None:
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"UI_NATIVE_BUILD": "179"}):
            web, dist = Path(tmp) / "web", Path(tmp) / "out"
            web.mkdir()
            (web / "min-native-build.json").write_text('{"minBuild":"apk","profileProtocol":2}')

            def stamp(root: Path) -> None:
                hashes = {f.relative_to(root).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
                          for f in root.rglob("*") if f.is_file() and f.name != "ui-checks.json"}
                (root / "ui-checks.json").write_text(json.dumps(hashes))

            for flavor, suffix in [("pro", ""), ("comet", "-comet")]:
                root = web / ("dist" + suffix)
                root.mkdir()
                for name in ui_bundles.REQUIRED:
                    (root / name).write_text("shared")
                meta = {"version": "2.0.185", "flavor": flavor, "minBuild": 179, "profileProtocol": 2}
                (root / "ui-version.json").write_text(json.dumps(meta))
                if flavor == "pro":
                    (root / "friends").mkdir()
                    (root / "friends/egg.webp").write_bytes(b"art")
                stamp(root)

            def package() -> None:
                ui_bundles.package_ui(web, dist, "185", False)

            package()
            for name in self.files:
                self.assertTrue((dist / name).is_file())
            with patch.object(ui_bundles, "MAX_EXPANDED", 32), self.assertRaisesRegex(ValueError, "exceeds OTA limits"):
                package()
            root = web / "dist-comet"
            (root / "index.html").write_text("changed")
            with self.assertRaisesRegex(ValueError, "checksum manifest"):
                package()
            (root / "ui-version.json").write_text(json.dumps({**meta, "minBuild": 65}))
            stamp(root)
            with self.assertRaisesRegex(ValueError, "unexpected UI version"):
                package()

    def test_release_and_prune_share_the_ota_list_in_zip_first_order(self) -> None:
        workflow = (TOOLS_DIR.parent / ".github/workflows/build.yml").read_text(encoding="utf-8")
        self.assertEqual(workflow.split("UI_FILES: ", 1)[1].splitlines()[0].split(), self.files)
        verify = workflow.split("- name: Package and verify both UI bundles", 1)[1].split("- name:", 1)[0]
        self.assertNotIn("if:", verify)
        self.assertIn("python3 tools/ui_bundles.py", verify)
        full, ota = workflow.split("- name: Publish OTA-only UI bundles")
        self.assertIn('read -r -a ui_files <<< "$UI_FILES"', full)
        self.assertIn('"${ui_files[@]}"', full.split("UPDATE_KEEP=(", 1)[1].splitlines()[0])
        self.assertIn('update-files) matches "$2" "${UPDATE_KEEP[@]}"', full)
        self.assertIn('update_files+=("dist/$name")', full)
        self.assertIn('upload_new update-files "${update_files[@]}"', full)
        ota = ota.split("- name:", 1)[0]
        self.assertIn('for name in $UI_FILES; do\n            retry 5 gh release upload update-files "dist/$name"', ota)
        self.assertNotIn("prune update-files", ota)
        self.assertNotIn("upload latest", ota)

    def test_packages_and_checks_both_apks_and_standalone_ota(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            web, dist = Path(tmp) / "web", Path(tmp) / "dist"
            web.mkdir()
            dist.mkdir()
            (web / "min-native-build.json").write_text('{"minBuild":65}')
            for flavor, suffix in (("pro", ""), ("comet", "-comet")):
                root = web / ("dist" + suffix)
                root.mkdir()
                files = dict.fromkeys(ui_bundles.REQUIRED, b"shared")
                files["ui-version.json"] = json.dumps(
                    {"version": "2.0.65", "minBuild": 65, "flavor": flavor}
                ).encode()
                if not suffix:
                    files["friends/egg.webp"] = b"art"
                with zipfile.ZipFile(dist / f"myAmgi-{flavor.title()}-65.apk", "w") as apk:
                    for name, content in files.items():
                        (root / name).parent.mkdir(exist_ok=True)
                        (root / name).write_bytes(content)
                        apk.writestr("assets/ui/" + name, content)
            for apks in (False, True):
                ui_bundles.package_ui(web, dist, "65", apks)
                self.assertEqual({p.name for p in dist.glob("ui-*")}, set(self.files))
                for suffix in ("", "-comet"):
                    with zipfile.ZipFile(dist / f"ui-bundle{suffix}.zip") as bundle:
                        self.assertEqual(bundle.read("ui-version.json"), (dist / f"ui-version{suffix}.json").read_bytes())
                        self.assertEqual("friends/egg.webp" in bundle.namelist(), not suffix)
            with patch.object(ui_bundles, "MAX_ZIP", 32), self.assertRaisesRegex(ValueError, "exceeds OTA limits"):
                ui_bundles.package_ui(web, dist, "65", False)
            with self.assertRaisesRegex(ValueError, "unexpected UI version or flavor"):
                ui_bundles.package_ui(web, dist, "66", False)
            with zipfile.ZipFile(dist / "myAmgi-Comet-65.apk", "a") as apk:
                apk.writestr("assets/ui/friends/leak.webp", b"unexpected")
            with self.assertRaisesRegex(ValueError, "file list"):
                ui_bundles.package_ui(web, dist, "65", True)
            (web / "min-native-build.json").write_text('{"minBuild":64}')
            with self.assertRaisesRegex(ValueError, "share an OTA channel"):
                ui_bundles.package_ui(web, dist, "65", False)

    def test_rejects_game_assets_chunks_and_inlined_code(self) -> None:
        # A random Vite hash alone must never classify a normal chunk as a game.
        ui_bundles.check_comet({"assets/index-aEgg4HyQ.js": b"code"})
        for name, data in [
            ("friends/egg.webp", b"image"), ("assets/unknown.webp", b"image"),
            ("assets/ProGame-abc.js", b"game"), ("assets/AnimalRoom-xyz.css", b"style"),
            ("assets/index-a.js", b"room.wallet"), ("assets/view-a.js", "동물키우기".encode()),
            ("assets/base.css", b".amgi-buddy{}"), ("assets/study.js", b"g.settle()"),
            ("assets/base.css", b".mill-number{}"), ("assets/view.js", "목표로 정하기".encode()),
            ("assets/other.js", b"profile.snapshot"), ("assets/other.js", b"profile.commit"),
            ("assets/shared.js", b"data:image/webp;base64,xyz"),
        ]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                ui_bundles.check_comet({name: data})

    def test_proof_is_excluded_from_both_outputs(self) -> None:
        for name, data in [
            ("proof.html", b"entry"), ("assets/proof-12abCdEe.js", b"js"),
            ("assets/test.js", b"window.roomProof"), ("assets/shared.js", b"@playwright/test"),
        ]:
            for check in (ui_bundles.check_no_proof, ui_bundles.check_comet):
                with self.subTest(name=name, check=check.__name__), self.assertRaisesRegex(ValueError, "Development"):
                    check({name: data})

    def test_renderer_is_pro_only(self) -> None:
        for name, data in [
            ("assets/three-12abCdEe.js", b"minified"),
            ("assets/base.js", b"location.hash='#/animals'"), ("assets/part.css", b".wr-scene{}"),
            ("assets/x.glb", b"model"), ("assets/x.woff2", b"glTF\x02\x00\x00\x00"),
            ("assets/font.woff2", gzip.compress(b"glTF\x02")),
            ("assets/part.js", b"window.__THREE__"), ("assets/style.css", b".amgi-world{}"),
            ("assets/shared.js", b"data:model/gltf-binary;base64,abcd"),
            ("assets/index.js", b"/src/game/world/View.tsx"),
            ("assets/x.js", b"THREE.GLTFLoader"), ("assets/model.js", b"EXT_meshopt_compression"),
            ("assets/vendor.js", b"import('three')"), ("assets/lib.js", b'export * from "three"'),
        ]:
            ui_bundles.check_no_proof({name: data})
            with self.subTest(name=name), self.assertRaises(ValueError):
                ui_bundles.check_comet({name: data})

    def test_rejects_proof_data_outside_the_comet_ui_directory(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "test.apk"
            for name, data in [
                ("assets/mesh.bin", b"glTF\x02\x00\x00\x00"),
                ("res/raw/font", gzip.compress(b"glTF\x02")), ("assets/part.glb.pack", b"asset"),
                ("resources.arsc", "제본기".encode("utf-16-le")), ("classes.dex", "묶음 보기".encode()),
                ("assets/image.glb", b"asset"), ("assets/shared.js", b"window.__THREE__"),
                ("assets/game/world/part.js", b"script"),
                ("res/raw/meta", b"glTF\x02"), ("lib/other.so", b"EXT_meshopt_compression"),
                ("classes2.dex", "창가 책방".encode()), ("res/raw/unused", b"window.roomProof"),
            ]:
                with zipfile.ZipFile(path, "w") as apk:
                    apk.writestr("assets/ui/index.html", b"ui")
                    apk.writestr(name, data)
                with self.subTest(name=name), self.assertRaises(ValueError):
                    ui_bundles.check_apk(path, {"index.html": b"ui"}, "comet")


if __name__ == "__main__":
    unittest.main()
