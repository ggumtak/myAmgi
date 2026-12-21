#!/usr/bin/env bash
# Called from build_rust's cargo wrapper after the pristine web stage, before JNI.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
patches="$tools/patches/26.09.4/v1"
report="$PWD/../report"
descriptor=anki/out/rslib/proto/descriptors.bin
cp "$descriptor" "$report/upstream.bin"
python3 "$tools/descriptors.py" "$report/upstream.bin"
git -C anki apply --index --check "$patches/anki.patch"
git apply --index --check "$patches/droid.patch"
git -C anki apply --index "$patches/anki.patch"
git apply --index "$patches/droid.patch"
git -C anki diff --cached --stat
git diff --cached --stat
git -C anki write-tree > "$report/anki.tree"
git write-tree > "$report/droid.tree"

# Regenerate descriptors from the patched proto before building the JNI bindings.
(
    cd anki
    CARGO_PROFILE_TEST_DEBUG=0 CARGO_TARGET_DIR="$PWD/out/rust" \
        "$P1_CARGO" test --locked -p anki --lib scheduler::queue -- --format pretty --color never
) 2>&1 | tee "$report/rust.log"
passed=$(grep -cE '^test scheduler::queue::myamgi::[[:alnum:]_]+ \.\.\. ok$' "$report/rust.log" || true)
echo "Passed $passed of 8 myamgi queue tests"
test "$passed" -eq 8
python3 "$tools/descriptors.py" "$report/upstream.bin" "$descriptor"
