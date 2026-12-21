#!/usr/bin/env bash
# Called from the fast job and after the full build's pristine web stage.
set -euo pipefail
tools=$(cd "$(dirname "$0")" && pwd)
patches="$tools/patches/26.09.4/v1"
report="$PWD/../report"
descriptor=anki/out/rslib/proto/descriptors.bin
# Match anki/rslib/proto/rust.rs (sorted paths, imports and source info).
# The fast job starts without web outputs. JNI also needs the updated
# descriptor before its bindings are generated, independently of cargo test.
generate() {
    (cd anki/proto && export LC_ALL=C && ../out/extracted/protoc/bin/protoc \
        -I . --include_imports --include_source_info \
        --descriptor_set_out=../out/rslib/proto/descriptors.bin anki/*.proto)
}
if [[ ${1:-} == fast ]]; then
    mkdir -p "$(dirname "$descriptor")"
    generate
fi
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

generate
python3 "$tools/descriptors.py" "$report/upstream.bin" "$descriptor"
