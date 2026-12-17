"""다른 작업 폴더나 인덱스에 접근하지 않고 기준판 웹 자원만 임시 빌드한다."""
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

WEB = Path(__file__).resolve().parents[1]
OUT = WEB.parent / ".proof" / "main"


def baseline(ref):
    sha = subprocess.check_output(["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
                                  cwd=WEB.parent, text=True).strip()
    OUT.mkdir(parents=True, exist_ok=True)
    # 상위 node_modules의 설치본을 두 빌드에서 공유한다.
    with TemporaryDirectory(dir=WEB) as temp:
        package = Path(temp) / "source.zip"
        # Windows의 전역 자동 변환이 비교할 원본과 실제로 빌드하는 파일의 줄바꿈을 달리할 수 있다.
        endings = "true" if b"\r\n" in (WEB / "index.html").read_bytes() else "false"
        subprocess.run(["git", "-c", "core.autocrlf=" + endings, "archive", "--format=zip", "--output", package,
                        sha, "web/src", "web/public",
                        "web/index.html", "web/package.json", "web/vite.config.ts", "web/min-native-build.json",
                        "web/tsconfig*.json"], cwd=WEB.parent, check=True)
        with ZipFile(package) as archive:
            archive.extractall(temp)
        for flavor in ["pro", "comet"]:
            root = OUT / flavor
            command = ["node", WEB / "node_modules/vite/bin/vite.js", "build", "--configLoader", "native",
                       "--outDir", root, "--emptyOutDir", "--logLevel", "error"]
            if flavor == "comet":
                command += ["--mode", "comet"]
            subprocess.run(command, cwd=Path(temp) / "web", check=True,
                           env={**os.environ, "BUILD_NUMBER": os.environ.get("BUILD_NUMBER", "68")})
            with ZipFile(OUT / (flavor + ".zip"), "w", ZIP_DEFLATED, compresslevel=6) as bundle:
                for path in sorted(root.rglob("*")):
                    if path.is_file():
                        bundle.write(path, path.relative_to(root).as_posix())
    (OUT / "commit.txt").write_text(sha + "\n", encoding="ascii")


if __name__ == "__main__":
    baseline(sys.argv[1] if len(sys.argv) > 1 else "origin/main")
