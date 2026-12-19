"""같은 방식으로 묶은 기준판과 실제 배포 파일의 크기를 확인한다."""
import json
import os
from pathlib import Path
from zipfile import ZipFile

WEB = Path(__file__).resolve().parents[1]
OUT = WEB.parent / ".proof"


def production(control):
    release = Path(os.environ.get("UI_PROOF_DIST", WEB.parent / "dist"))
    baseline = OUT / "main"
    if control:
        root = baseline / "pro"
        path = baseline / "pro.zip"
        apk = baseline / "Pro.apk"
    else:
        root = WEB / "dist"
        path = release / "ui-bundle.zip"
        build = json.loads((root / "ui-version.json").read_bytes())["version"].split(".")[-1]
        apk = release / f"myAmgi-Pro-{build}.apk"
    files = {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
    with ZipFile(path) as archive:
        if sorted(archive.namelist()) != sorted(files) or any(archive.read(n) != b for n, b in files.items()):
            raise ValueError(f"다시 패키징해 주세요. {path.name}")
    size = None
    if apk.is_file():
        with ZipFile(apk) as archive:
            if all("assets/ui/" + n in archive.namelist() and archive.read("assets/ui/" + n) == b
                   for n, b in files.items()):
                size = apk.stat().st_size
    return dict(zip=path.stat().st_size, expanded=sum(map(len, files.values())), apk=size)


if __name__ == "__main__":
    print(json.dumps({"before": production(True), "after": production(False)}))
