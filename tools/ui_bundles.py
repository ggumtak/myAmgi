"""Package both OTA channels and verify the exact UI shipped inside each APK."""
import json
from pathlib import Path
import re
import sys
from zipfile import ZIP_DEFLATED, ZipFile

# Match OtaUiUpdater's download and expanded-size limits.
MAX_ZIP = 50 * 1024 * 1024
REQUIRED = {"index.html", "card-frame.html", "ui-version.json", "icon.svg", "manifest.webmanifest"}
GAME_PATH = re.compile(r"friends?|game|hatch|buddy|animal|egg|petroom|soundeffects|reward|medal|settlement", re.I)
VITE_HASH = re.compile(r"-[A-Za-z0-9_-]{8}(?=\.[^/.]+$)")
PROOF_PATH = re.compile(r"(?:^|/)(?:proof|roomProof|cast-browser|playwright|harness)(?:[-./]|$)", re.I)
PROOF_CONTENT = re.compile(rb"roomProof|/proof/(?:main|fixture|measure|cast-browser)\.|@playwright/test|__roomHarness")
WORLD_PATH = re.compile(r"(?:^|/)(?:world|three|GLTFLoader|meshopt[_-]?decoder)(?:[-./]|$)|\.(?:glb|gltf)$", re.I)
WORLD_CONTENT = re.compile(
    rb"__THREE__|THREE\.(?:WebGLRenderer|GLTFLoader|REVISION)|three/(?:addons|examples)/|three\.module\.js|"
    rb"""\b(?:from|import|require)\s*\(?\s*['"]three(?:/|['"])|"""
    rb"EXT_meshopt_compression|MeshoptDecoder|data:model/gltf|\.glb\b|Z2xURgIAAA|"
    rb"amgi-world|aw-scene|game/world/|wr-scene|with-friends|#/animals|WebGLRenderer|GLTFLoader"
)
GAME_CONTENT = re.compile(
    r"friends[./]|room\.|study\.(soundEffects|haptics)|navigator\.vibrate|"
    r"ProGame|createGame|gameStatus|\.settle\(|\.createFeedback|\.feedbackSettings|"
    r"data:(?:image/(?:webp|gif|png|jpeg)|audio/)|"
    r"amgi-(toy|buddy|hatch|friend|egg|goal-scenery|streak-badges|study-(?:burst|combo|redemption|feedback))|"
    r"창가 책방|새김콩|책 보내기|친구|도감|황금알|동물\s*키우기|배지 획득|연속 학습 배지|효과음|진동 피드백"
)


def check_no_proof(files: dict[str, bytes]) -> None:
    for name, data in files.items():
        if PROOF_PATH.search(VITE_HASH.sub("", name)):
            raise ValueError(f"Development asset in UI: {name}")
        if PROOF_CONTENT.search(data):
            raise ValueError(f"Development content in UI: {name}")


def check_world(name: str, data: bytes) -> None:
    if WORLD_PATH.search(VITE_HASH.sub("", name)) or data.startswith(b"glTF") or WORLD_CONTENT.search(data):
        raise ValueError(f"Unexpected Comet renderer: {name}")


def check_comet(files: dict[str, bytes]) -> None:
    check_no_proof(files)
    for name, data in files.items():
        check_world(name, data)
        if name not in REQUIRED and (
            not re.fullmatch(r"assets/[^/]+\.(js|css|woff2)", name) or GAME_PATH.search(VITE_HASH.sub("", name))
        ):
            raise ValueError(f"Unexpected Comet asset: {name}")
        if not name.endswith(".woff2"):
            match = GAME_CONTENT.search(data.decode("utf-8"))
            if match:
                raise ValueError(f"Game content in Comet {name}: {match.group()}")


def check_apk(apk: Path, files: dict[str, bytes], flavor: str) -> None:
    with ZipFile(apk) as archive:
        prefix = "assets/ui/"
        names = [n for n in archive.namelist() if n.startswith(prefix) and not n.endswith("/")]
        if sorted(names) != sorted(prefix + n for n in files):
            raise ValueError(f"{apk}: bundled UI file list differs from web output")
        if flavor == "comet":
            check_comet(files)
        else:
            check_no_proof(files)
        for entry in archive.namelist():
            if entry.startswith(prefix) or entry.endswith("/"):
                continue
            # 빌트인 UI 밖의 자산, 이름을 바꾼 원시 데이터와 실행 파일도 검사한다.
            data = archive.read(entry)
            check_no_proof({entry: data})
            if flavor == "comet":
                check_world(entry, data)
                if GAME_PATH.search(entry) or any(s in data for s in (
                    b"ProGame", b"amgi-hatch", b"amgi-wardrobe", b"amgi-toy", b"amgi-buddy",
                    "동물키우기".encode(), "새김콩".encode(), "창가 책방".encode(),
                )):
                    raise ValueError(f"Unexpected Comet APK asset: {entry}")
                if entry.lower().endswith((".js", ".mjs", ".html", ".css")) and any(
                    not m.group().startswith("data:") for m in GAME_CONTENT.finditer(data.decode("utf-8", errors="replace"))
                ):
                    raise ValueError(f"Game content in Comet APK: {entry}")
        for name, data in files.items():
            if archive.read(prefix + name) != data:
                raise ValueError(f"{apk}: wrong UI asset {name}")


def package_ui(web: Path, dist: Path, build: str, apks: bool) -> None:
    dist.mkdir(parents=True, exist_ok=True)
    minimum = json.loads((web / "min-native-build.json").read_bytes())["minBuild"]
    if minimum < 65:
        raise ValueError("Builds through 64 share an OTA channel and need an APK first")
    for flavor, suffix in (("pro", ""), ("comet", "-comet")):
        root = web / ("dist" + suffix)
        files = {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}
        if not all(files.get(n) for n in REQUIRED):
            raise ValueError(f"{root}: incomplete UI")
        meta = files["ui-version.json"]
        if json.loads(meta) != {"version": f"2.0.{build}", "minBuild": minimum, "flavor": flavor}:
            raise ValueError(f"{root}: unexpected UI version or flavor: {meta!r}")
        if flavor == "comet":
            check_comet(files)
        else:
            check_no_proof(files)
            if not any(n.startswith("friends/") for n in files):
                raise ValueError("Pro is missing game assets")
        if apks:
            check_apk(dist / f"myAmgi-{flavor.title()}-{build}.apk", files, flavor)

        bundle = dist / f"ui-bundle{suffix}.zip"
        with ZipFile(bundle, "w", ZIP_DEFLATED, compresslevel=6) as archive:
            for name in files:
                archive.write(root / name, name)
        with ZipFile(bundle) as packaged:
            if sorted(packaged.namelist()) != sorted(files) or any(packaged.read(n) != b for n, b in files.items()):
                raise ValueError(f"{bundle}: contents differ from validated web output")
        size = bundle.stat().st_size
        expanded = sum(map(len, files.values()))
        if size > MAX_ZIP or expanded > 2 * MAX_ZIP:
            raise ValueError(f"{bundle} exceeds OTA limits: {size} compressed, {expanded} expanded")
        (dist / f"ui-version{suffix}.json").write_bytes(meta)
        print(f"{bundle}: {size} bytes, {expanded} expanded, {meta.decode().strip()}")


if __name__ == "__main__":
    package_ui(Path("web"), Path("dist"), sys.argv[1], apks=sys.argv[2] != "ota")
