"""Package the Pro OTA bundle and verify the exact UI shipped inside the APK."""
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from zipfile import ZIP_DEFLATED, ZipFile

# Keep the release size budget below OtaUiUpdater's download and extraction limits.
MAX_ZIP = 25_000_000
MAX_EXPANDED = 32_000_000
REQUIRED = {"index.html", "card-frame.html", "ui-version.json", "icon.svg", "manifest.webmanifest"}
VITE_HASH = re.compile(r"-[A-Za-z0-9_-]{8}(?=\.[^/.]+$)")
PROOF_PATH = re.compile(r"(?:^|/)(?:proof|roomProof|cast-browser|playwright|harness)(?:[-./]|$)", re.I)
PROOF_CONTENT = re.compile(rb"roomProof|/proof/(?:main|fixture|measure|cast-browser)\.|@playwright/test|__roomHarness")


def check_no_proof(files: dict[str, bytes]) -> None:
    for name, data in files.items():
        if PROOF_PATH.search(VITE_HASH.sub("", name)):
            raise ValueError(f"Development asset in UI: {name}")
        if PROOF_CONTENT.search(data):
            raise ValueError(f"Development content in UI: {name}")


def check_apk(apk: Path, files: dict[str, bytes]) -> None:
    with ZipFile(apk) as archive:
        prefix = "assets/ui/"
        names = [n for n in archive.namelist() if n.startswith(prefix) and not n.endswith("/")]
        if sorted(names) != sorted(prefix + n for n in files):
            raise ValueError(f"{apk}: bundled UI file list differs from web output")
        check_no_proof(files)
        for entry in archive.namelist():
            if entry.startswith(prefix) or entry.endswith("/"):
                continue
            # 빌트인 UI 밖의 자산, 이름을 바꾼 원시 데이터와 실행 파일도 검사한다.
            data = archive.read(entry)
            check_no_proof({entry: data})
        for name, data in files.items():
            if archive.read(prefix + name) != data:
                raise ValueError(f"{apk}: wrong UI asset {name}")


def minimum_build(policy: dict, build: str, native: str | None) -> int:
    minimum = policy["minBuild"]
    if minimum == "apk":
        if policy.get("profileProtocol") != 2:
            raise ValueError("Invalid profile protocol")
        minimum = int(native or 0)
        if minimum > int(build):
            raise ValueError("Native build does not match the release")
    if not isinstance(minimum, int) or not 65 <= minimum <= 2147483647:
        raise ValueError("Builds through 64 share an OTA channel and need an APK first")
    return minimum


def package_ui(web: Path, dist: Path, build: str, apks: bool) -> None:
    dist.mkdir(parents=True, exist_ok=True)
    policy = json.loads((web / "min-native-build.json").read_bytes())
    # The APK has its own number (apkBuild). `build` only names the UI version.
    native = os.environ.get("UI_NATIVE_BUILD")
    minimum = minimum_build(policy, build, native)
    if apks and int(native or 0) < minimum:
        raise ValueError(f"APK {native} cannot run a UI that needs build {minimum}")
    root = web / "dist"
    files = {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}
    if not all(files.get(n) for n in REQUIRED):
        raise ValueError(f"{root}: incomplete UI")
    meta = files["ui-version.json"]
    expected = {"version": f"2.0.{build}", "minBuild": minimum, "flavor": "pro"}
    if "profileProtocol" in policy:
        expected["profileProtocol"] = policy["profileProtocol"]
        checks = files.get("ui-checks.json", b"{}")
        if json.loads(checks) != {n: hashlib.sha256(data).hexdigest()
                                  for n, data in files.items() if n != "ui-checks.json"}:
            raise ValueError(f"{root}: incomplete UI checksum manifest")
    if json.loads(meta) != expected:
        raise ValueError(f"{root}: unexpected UI version or flavor: {meta!r}")
    if not any(n.startswith("friends/") for n in files):
        raise ValueError("Pro is missing game assets")
    if apks:
        check_apk(dist / f"myAmgi-Pro-{native}.apk", files)
    else:
        check_no_proof(files)

    bundle = dist / "ui-bundle.zip"
    with ZipFile(bundle, "w", ZIP_DEFLATED, compresslevel=6) as archive:
        for name in files:
            archive.write(root / name, name)
    with ZipFile(bundle) as packaged:
        if sorted(packaged.namelist()) != sorted(files) or any(packaged.read(n) != b for n, b in files.items()):
            raise ValueError(f"{bundle}: contents differ from validated web output")
    size = bundle.stat().st_size
    expanded = sum(map(len, files.values()))
    if size > MAX_ZIP or expanded > MAX_EXPANDED:
        raise ValueError(f"{bundle} exceeds OTA limits: {size} compressed, {expanded} expanded")
    (dist / "ui-version.json").write_bytes(meta)
    print(f"{bundle}: {size} bytes, {expanded} expanded, {meta.decode().strip()}")


if __name__ == "__main__":
    package_ui(Path("web"), Path("dist"), sys.argv[1], apks=sys.argv[2] != "ota")
