"""Run --prepare before building, then compare.py on the same Ubuntu runner."""
import argparse
import difflib
import json
import os
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile

from assets import assets, digest
from study import populate, result, validate

HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "pins.json").read_text())
ROOT = Path("build/backend").absolute()
REPORT = ROOT / "report"
CORE, AAR, TESTING = "anki-backend-core.jar", "anki-backend-android.aar", "anki-android-backend-testing.jar"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def save(name, value):
    (REPORT / name).write_text(json.dumps(value, sort_keys=True, indent=2) + "\n")


def inputs():
    for file, checksum in PINS["artifacts"].items():
        name, ext = file.split(".")
        yield "central", "io.github.david-allison", name, PINS["version"], ext, checksum
    for coords, checksum in PINS["classpath"].items():
        yield "deps", *coords.split(":"), "jar", checksum


def prepare():
    for folder, group, name, version, ext, checksum in inputs():
        url = f"https://repo.maven.apache.org/maven2/{group.replace('.', '/')}/{name}/{version}/{name}-{version}.{ext}"
        dest = ROOT / folder / f"{name}.{ext}"
        dest.parent.mkdir(exist_ok=True)
        if not dest.is_file():
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", dest, url], check=True)
        require(digest(dest.read_bytes()) == checksum, f"checksum mismatch: {url}")
    classes = ROOT / "classes"
    classes.mkdir(exist_ok=True)
    run_java("javac", ["javac", "-cp", classpath("central"), "-d", classes,
                       HERE / "Study.java", HERE / "Surface.java"])
    surface("central", label="prepare-surface")
    save("inputs.json", PINS)


def classpath(side):
    return os.pathsep.join(str(ROOT / sub) for sub in ("classes", "deps/*", side + "/*"))


def run_java(label, command):
    # Stream directly to the artifact so timeouts and failed JVMs keep both logs.
    stdout = REPORT / f"{label}.stdout.log"
    stderr = REPORT / f"{label}.stderr.log"
    try:
        with stdout.open("wb") as out, stderr.open("wb") as err:
            subprocess.run(command, stdout=out, stderr=err, check=True, timeout=120)
    except (subprocess.SubprocessError, OSError) as exc:
        message = f"{label} failed: {exc}"
        for path in (stdout, stderr):
            if path.is_file():
                message += f"\nreport/{path.name}:\n" + path.read_bytes()[-2000:].decode(errors="replace")
        raise RuntimeError(message) from exc
    return stdout


def java(side, main, *args, label=None):
    tmp = ROOT / "work" / side
    tmp.mkdir(parents=True, exist_ok=True)
    return run_java(f"{side}-{label or main.lower()}",
                    ["java", f"-Djava.io.tmpdir={tmp}", "-cp", classpath(side), main, *args])


def surface(side, *, label="surface"):
    dist = ROOT / side
    android = ROOT / "work" / side / "classes.jar"
    android.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(dist / AAR) as aar:
        android.write_bytes(aar.read("classes.jar"))
    stdout = java(side, "Surface", dist / CORE, dist / TESTING, android, label=label)
    lines = stdout.read_text(encoding="utf-8").splitlines()
    for field, pin in (("ANKI_COMMIT_HASH", "anki"), ("BACKEND_GIT_COMMIT_HASH", "backend")):
        require(f"pin {field} {PINS[pin]}" in lines, f"{side} wrong {field}")
    counts = {k: sum(line.startswith(k + " ") for line in lines)
              for k in ("class", "method", "number", "proto", "rpc")}
    require(all(counts.values()), f"missing API metadata: {counts}")
    (REPORT / f"{side}-api.txt").write_text("\n".join(sorted(lines)) + "\n")
    return counts


ANDROID = "jni/arm64-v8a/librsdroid.so"
LINUX = "librsdroid.so"
WINDOWS = "rsdroid.dll"


def exports(path):
    # GNU binutils can read foreign ELF headers and the MinGW PE export table.
    if path.name == WINDOWS:
        output = subprocess.check_output(["x86_64-w64-mingw32-objdump", "-p", path], text=True)
        require("file format pei-x86-64" in output, "wrong DLL architecture")
    else:
        output = subprocess.check_output(["readelf", "-h", "--dyn-syms", "-W", path], text=True)
        machine = "AArch64" if path.name == "arm64.so" else "Advanced Micro Devices X86-64"
        require(machine in output, f"wrong ELF architecture: {path}")
        output = "\n".join(line for line in output.splitlines() if "GLOBAL" in line and " UND " not in line)
    symbols = sorted(set(re.findall(r"\b(?:Java_\w+|JNI_On\w+)", output)))
    require(len(symbols) >= 3, f"missing JNI exports: {path}")
    return symbols


def natives(side):
    dist = ROOT / side
    work = ROOT / "work" / side
    found = {}
    for file, expected in ((AAR, [ANDROID]), (TESTING, [LINUX, WINDOWS])):
        with ZipFile(dist / file) as archive:
            libs = sorted(n for n in archive.namelist() if n.endswith((".so", ".dll", ".dylib")))
            if side == "stock":
                require(libs == expected, f"unexpected stock libraries: {libs}")
            for member in expected:
                path = work / ("arm64.so" if member == ANDROID else member)
                path.write_bytes(archive.read(member))
                found[member] = exports(path)
    return found


def differences(file):
    left, right = [REPORT / f"{side}-{file}" for side in ("central", "stock")]
    a, b = left.read_text().splitlines(True), right.read_text().splitlines(True)
    return "".join(difflib.unified_diff(a, b, left.name, right.name))


def compare():
    seed = ROOT / "work" / "seed"
    seed.mkdir()  # never reuse a previous run's databases
    java("central", "Study", seed, label="seed")
    for mix in range(3):
        populate(seed / str(mix) / "collection.anki2")
    summary = {}
    for side in ("central", "stock"):
        counts = surface(side)
        manifest = assets(ROOT / side / AAR)
        save(f"{side}-assets.json", manifest)
        save(f"{side}-jni.json", natives(side))
        directory = ROOT / "work" / side
        java(side, "Study", seed, directory)
        runs = [result(directory, mix) for mix in range(3)]
        save(f"{side}-study.json", runs)
        summary[side] = dict(counts, assets=len(manifest),
                             answers=[len(r["revlog"]) for r in runs])
    diff = "".join(differences(name) for name in ("api.txt", "assets.json", "jni.json", "study.json"))
    (REPORT / "comparison.diff").write_text(diff)
    require(not diff, "differences found, see comparison.diff\n" + diff[:1500])
    for mix, run in enumerate(runs):
        validate(run, mix)  # identical but empty or incomplete traces must fail too
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true")
    args = parser.parse_args()
    REPORT.mkdir(parents=True, exist_ok=True)
    try:
        if args.prepare:
            prepare()
        else:
            summary = compare()
            save("result.json", {"status": "PASS", **summary})
            print("PASS", summary)
    except Exception as exc:
        save("result.json", {"status": "FAIL", "error": str(exc)})
        raise
