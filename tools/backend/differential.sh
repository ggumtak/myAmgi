#!/usr/bin/env bash
# Git Bash on the Windows GNU run.sh host. Arguments: number of seeds, first seed.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
W=/c/Users/percy/myamgi-tools/local-engine
T=/c/Users/percy/dev-tools/rust
export RUSTUP_HOME='C:\Users\percy\dev-tools\rust\rustup' CARGO_HOME='C:\Users\percy\dev-tools\rust\cargo'
export PATH="$T/w64devkit/bin:$T/cargo/bin:$PATH"
export RUSTUP_TOOLCHAIN=1.97.1-x86_64-pc-windows-gnu CARGO_TARGET_DIR='C:\Users\percy\myamgi-tools\local-engine\target'
export RUSTFLAGS='-L C:\Users\percy\myamgi-tools\local-engine\shim'
export CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0 TZ=UTC LC_ALL=C.UTF-8
export SEEDS="${1:-3000}" FIRST_SEED="${2:-0}"
src="$W/anki-pristine"
pin=$(sed -n 's/^  "anki": "\(.*\)",/\1/p' "$tools/pins.json")
git_src=(git -c "safe.directory=$(cygpath -m "$src")" -C "$src")
test "$("${git_src[@]}" rev-parse HEAD)" = "$pin"
"${git_src[@]}" diff --quiet HEAD
work=$(mktemp -d "$W/diff.XXXXXXXX")
echo "Traces and builds: $work"
cp "$tools/differential.rs" "$tools/patches/26.09.4/v1/anki.patch" "$work/"
for engine in stock v1; do
    cp -a "$src" "$work/$engine"
    cd "$work/$engine"
    if [[ $engine == v1 ]]; then
        git apply "$work/anki.patch"
    fi
    mkdir -p out/extracted/protoc out/rslib/proto
    cp -r "$T/protoc/bin" "$T/protoc/include" out/extracted/protoc/
    (cd proto && ../out/extracted/protoc/bin/protoc.exe -I . --include_imports --include_source_info \
        --descriptor_set_out=../out/rslib/proto/descriptors.bin anki/*.proto)

    # Expose both history stacks for observation and control the clock.
    /usr/bin/sed -i -E 's/^    (undo_steps|redo_steps):/    pub(crate) \1:/' rslib/src/undo/mod.rs
    /usr/bin/sed -i 's/^fn elapsed() -> time::Duration {/thread_local! { pub static NOW: std::cell::Cell<u64> = const { std::cell::Cell::new(0) }; }\nfn elapsed() -> time::Duration { time::Duration::from_millis(NOW.get()) }\n#[allow(dead_code)] fn real_elapsed() -> time::Duration {/' rslib/src/timestamp.rs
    # Keep interval fuzz and the load balancer on in test builds (stock skips them under cfg!(test)).
    /usr/bin/sed -i 's/^    if \*crate::PYTHON_UNIT_TESTS || cfg!(test) {$/    if *crate::PYTHON_UNIT_TESTS {/' rslib/src/scheduler/answering/mod.rs
    grep -q '^    if \*crate::PYTHON_UNIT_TESTS {$' rslib/src/scheduler/answering/mod.rs
    queue=rslib/src/scheduler/queue
    cp "$work/differential.rs" "$queue/differential.rs"
    if [[ $engine == stock ]]; then
        /usr/bin/sed -i '/\/\/ v1$/d' "$queue/differential.rs"
    fi
    printf '\n#[cfg(test)]\nmod differential;\n' >> "$queue/mod.rs"
    patched=false; [[ $engine == v1 ]] && patched=true
    verbose=false; [[ $SEEDS == 1 ]] && verbose=true
    printf '\nconst ENGINE: &str = "%s";\nconst PATCHED: bool = %s;\nconst VERBOSE: bool = %s;\n' \
        "$engine" "$patched" "$verbose" >> "$queue/differential.rs"
    cargo test --locked --offline -p anki --lib --config 'profile.test.package."*".opt-level=0' \
        scheduler::queue::differential::sequences -- --exact --nocapture
done
cd "$work"
"$W/venv/Scripts/python" - "$SEEDS" <<'PY'
from itertools import groupby, product, zip_longest
import sys

def traces(path):
    with open(path) as f:
        for seed, lines in groupby(f, lambda line: int(line.split(" ", 1)[0])):
            yield seed, list(lines)

failed = False
for mix, fsrs, variant in product(range(3), range(2), ("mixed", "off")):
    mode = f"mix{mix}-fsrs{fsrs}-{variant}"
    seeds = steps = errors = 0
    for (seed, ref), (other, test) in zip_longest(traces(f"stock-{mode}.trace"), traces(f"v1-{mode}.trace")):
        assert seed == other
        seeds += 1
        steps += len(ref)
        if ref != test:
            errors += 1
            if errors <= 5:
                for i, (a, b) in enumerate(zip_longest(ref, test), 1):
                    if a != b:
                        print(f"{mode} seed {seed} step {i}\nstock {a}patch {b}")
                        break
    assert seeds == int(sys.argv[1])
    print(f"{mode}: {seeds} seeds, {steps} steps, {errors} divergent seeds")
    failed |= bool(errors)
sys.exit(failed)
PY
