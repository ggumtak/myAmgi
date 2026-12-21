#!/usr/bin/env python3
"""Put the locked engine build into tools/backend/repo, a local Maven repository.

The engine is our patched build of Anki's backend. lock.json names the GitHub release and the
SHA-256 of every file, so neither a download nor a cached copy can change unnoticed.

  python tools/backend/fetch.py              download the release named in lock.json
  python tools/backend/fetch.py --from DIR   take the files from a CI artifact instead
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.request
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def properties(path: Path) -> dict[str, str]:
    lines = (line.strip() for line in path.read_text(encoding="utf-8").splitlines())
    pairs = (line.split("=", 1) for line in lines if line and not line.startswith("#") and "=" in line)
    return {key.strip(): value.strip() for key, value in pairs}


def pom(lock: dict, name: str) -> str:
    artifact, packaging = name.rsplit(".", 1)

    def dependency(coordinate: str, scope: str) -> str:
        parts = coordinate.split(":")
        group, module, version = parts if len(parts) == 3 else (lock["group"], coordinate, lock["version"])
        return (f"    <dependency><groupId>{escape(group)}</groupId><artifactId>{escape(module)}</artifactId>"
                f"<version>{escape(version)}</version><scope>{scope}</scope></dependency>\n")

    spec = lock["files"][name]
    dependencies = "".join(dependency(c, scope) for scope in ("compile", "runtime") for c in spec[scope])
    return ('<?xml version="1.0" encoding="UTF-8"?>\n'
            '<project xmlns="http://maven.apache.org/POM/4.0.0">\n  <modelVersion>4.0.0</modelVersion>\n'
            f"  <groupId>{escape(lock['group'])}</groupId>\n  <artifactId>{escape(artifact)}</artifactId>\n"
            f"  <version>{escape(lock['version'])}</version>\n  <packaging>{packaging}</packaging>\n"
            f"  <dependencies>\n{dependencies}  </dependencies>\n</project>\n")


def obtain(lock: dict, name: str, source: Path | None, target: Path) -> None:
    """Copy or download one file. It only takes its final name after the hash matched."""
    wanted = lock["files"][name]["sha256"]
    if target.is_file():
        if sha256(target) == wanted:
            return
        target.unlink()
    target.parent.mkdir(parents=True, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=target.parent, suffix=".part")
    part = Path(temporary)
    try:
        with os.fdopen(handle, "wb") as out:
            if source is not None:
                with (source / name).open("rb") as f:
                    shutil.copyfileobj(f, out)
            else:
                url = f"https://github.com/{lock['repository']}/releases/download/{lock['tag']}/{name}"
                with urllib.request.urlopen(url, timeout=120) as response:
                    shutil.copyfileobj(response, out)
        actual = sha256(part)
        if actual != wanted:
            raise ValueError(f"{name}: SHA-256 is {actual}, lock.json says {wanted}")
        os.replace(part, target)
    finally:
        part.unlink(missing_ok=True)


def fetch(lock_path: Path, repo: Path, gradle: Path, source: Path | None = None) -> bool:
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    selected = properties(gradle)
    if selected.get("engineGroup") != lock["group"]:
        print(f"gradle.properties selects {selected.get('engineGroup')}; the locked engine is not used")
        return False
    if selected.get("engineVersion") != lock["version"]:
        raise ValueError(f"gradle.properties has engineVersion={selected.get('engineVersion')}, "
                         f"lock.json has {lock['version']}")
    for name in lock["files"]:
        artifact, extension = name.rsplit(".", 1)
        folder = repo.joinpath(*lock["group"].split("."), artifact, lock["version"])
        obtain(lock, name, source, folder / f"{artifact}-{lock['version']}.{extension}")
        (folder / f"{artifact}-{lock['version']}.pom").write_text(pom(lock, name), encoding="utf-8", newline="\n")
    print(f"Engine {lock['version']} is ready in {repo}")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--lock", type=Path, default=HERE / "lock.json")
    parser.add_argument("--repo", type=Path, default=HERE / "repo")
    parser.add_argument("--gradle", type=Path, default=ROOT / "gradle.properties")
    parser.add_argument("--from", dest="source", type=Path, help="folder with the three files of a CI artifact")
    args = parser.parse_args()
    try:
        fetch(args.lock, args.repo, args.gradle, args.source)
    except (OSError, ValueError) as error:
        print(f"Engine not ready: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
