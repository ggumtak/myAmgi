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
from study import shared_seeds, result, validate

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
            if side != "central":
                require(libs == expected, f"unexpected {side} libraries: {libs}")
            for member in expected:
                path = work / ("arm64.so" if member == ANDROID else member)
                path.write_bytes(archive.read(member))
                found[member] = exports(path)
    return found


def differences(file, sides=("central", "stock")):
    left, right = [REPORT / f"{side}-{file}" for side in sides]
    a, b = left.read_text().splitlines(True), right.read_text().splitlines(True)
    return "".join(difflib.unified_diff(a, b, left.name, right.name))


def expected_v1_api(lines):
    # Mirror the existing int/long lite and Kotlin DSL accessors.
    request = "anki/scheduler/GetQueuedCardsRequest"
    expected = list(lines)
    expected.extend(line.replace("FetchLimit", "MyamgiModeV1") for line in lines
                    if line.startswith("method " + request) and "FetchLimit" in line)
    for owner, template in [(request, "FetchLimit"), ("anki/scheduler/CardAnswer", "CardId")]:
        for line in lines:
            if line.startswith("method " + owner) and template in line:
                expected.append(line.replace(template, "MyamgiSessionV1")
                                .replace("()I ", "()J ").replace("(I)", "(J)"))
        expected.append(f"number {owner}.MYAMGI_SESSION_V1_FIELD_NUMBER=1002")
    expected.extend([
        f"number {request}.MYAMGI_MODE_V1_FIELD_NUMBER=1001",
        "method anki/backend/GeneratedBackend.getQueuedCards(IZIJ)Lanki/scheduler/QueuedCards; 1",
        "method net/ankiweb/rsdroid/NativeMethods.todayReviewsFirstV1()I 273",
    ])
    # Lite message metadata is regenerated. descriptors.py independently
    # verifies all fields, numbers, types and services against the stock set.
    return sorted(expected)


def v1_surfaces():
    for side in ("stock", "v1"):
        lines = (REPORT / f"{side}-api.txt").read_text().splitlines()
        for owner in ("GetQueuedCardsRequest", "CardAnswer"):
            info, = [line for line in lines if line.startswith(f"proto anki/scheduler/{owner}.")]
            lines.remove(info)
        if side == "stock":
            lines = expected_v1_api(lines)
        (REPORT / f"{side}-checked.txt").write_text("\n".join(lines) + "\n")
    stock = json.loads((REPORT / "stock-jni.json").read_text())
    marker = "Java_net_ankiweb_rsdroid_NativeMethods_todayReviewsFirstV1"
    save("expected-jni.json", {key: sorted([*names, marker]) for key, names in stock.items()})
    return differences("checked.txt", ("stock", "v1")) + differences("jni.json", ("expected", "v1"))


def check_marker(path, expected):
    # JNI can redirect both JVM streams. Require fresh, exact file evidence.
    require(path.is_file() and path.read_bytes() == (expected + "\n").encode(),
            f"missing or incorrect {path.name}: expected {expected}")
    print(expected)


def study(side, seed, label, *args):
    directory = ROOT / "work" / label
    marker = REPORT / f"{label}-transition.txt"
    java(side, "Study", seed, directory, marker, *args, label=label + "-study" if args else "study")
    check_marker(marker, f"transition OK mode={args[0] if args else -1}")
    runs = [result(directory, mix) for mix in range(3)]
    save(f"{label}-study.json", runs)
    return runs


def compare(variant="stock"):
    seed = ROOT / "work" / "seed"
    seed.mkdir(parents=True)  # never reuse a previous run's databases
    java("central", "Study", seed, label="seed")
    shared_seeds(seed)
    sides = ("central", "stock") if variant == "stock" else ("stock", "v1")
    summary = {"warnings": []}
    chunks = {}
    traces = {}
    for side in sides:
        counts = surface(side)
        chunks[side] = {}
        manifest = assets(ROOT / side / AAR, chunks=chunks[side])
        save(f"{side}-assets.json", manifest)
        save(f"{side}-jni.json", natives(side))
        runs = traces[side] = study(side, seed, side)
        summary[side] = dict(counts, assets=len(manifest),
                             answers=[len(r["revlog"]) for r in runs])
    # Keep the full manifest diff fatal. List identifier-only changes separately.
    left, right = sides
    for name in sorted(chunks[left].keys() & chunks[right].keys()):
        before, after = chunks[left][name], chunks[right][name]
        if before.source != after.source and before.canonical == after.canonical:
            warning = (f"WARNING: {name} local identifiers differ "
                       f"({left} {before.filename} -> {right} {after.filename})")
            summary["warnings"].append(warning)
            print("::warning::" + warning)
    diff = differences("assets.json", sides) + differences("study.json", sides)
    if variant == "stock":
        diff += differences("api.txt") + differences("jni.json")
    else:
        diff += v1_surfaces()
        # Source-file mode compiles this probe against the generated v1 API.
        # Study.java stays binary-compatible with Central and stock.
        marker = REPORT / "v1-session.txt"
        java("v1", HERE / "V1Session.java", seed / "2" / "collection.anki2",
             ROOT / "work" / "v1" / "session.anki2", marker, label="session")
        check_marker(marker, "session OK 4294967303")
        stock = traces["stock"]
        # Compare all persisted bytes of each preset against stock of the same
        # mix. Everything else in Today must equal the stock mix=1 run.
        save("expected-study.json", [dict(stock[1], presets=r["presets"]) for r in stock])
        for mode, label, baseline in [("0", "zero", "stock"), ("1", "today", "expected")]:
            runs = traces[label] = study("v1", seed, label, mode)
            summary[label] = dict(answers=[len(r["revlog"]) for r in runs])
            diff += differences("study.json", (baseline, label))
    (REPORT / "comparison.diff").write_text(diff)
    require(not diff, "differences found, see comparison.diff\n" + diff[:1500])
    for label, runs in traces.items():
        for mix, run in enumerate(runs):
            validate(run, 1 if label == "today" else mix)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true")
    parser.add_argument("variant", nargs="?", choices=["stock", "v1"], default="stock")
    args = parser.parse_args()
    REPORT.mkdir(parents=True, exist_ok=True)
    try:
        if args.prepare:
            prepare()
        else:
            summary = compare(args.variant)
            save("result.json", {"status": "PASS", **summary})
            print("PASS", summary)
    except Exception as exc:
        save("result.json", {"status": "FAIL", "error": str(exc)})
        raise
