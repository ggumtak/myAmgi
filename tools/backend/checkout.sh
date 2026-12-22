#!/usr/bin/env bash
# Run before restoring anything under droid/anki. Git requires an empty
# submodule directory. The fast lane only needs the two translation repos.
set -euo pipefail
tools="$PWD/tools/backend"
out="$PWD/build/backend"
pin() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$tools/pins.json" "$1"; }

backend=$(pin backend)
anki=$(pin anki)
ndk=$(pin ndk)
rust=$(pin rust)
mkdir -p "$out/report"
git init -q "$out/droid"
cd "$out/droid"
git remote add origin https://github.com/ankidroid/Anki-Android-Backend.git
git fetch --depth=1 origin "$backend"
git checkout --detach FETCH_HEAD
if [[ ${1:-} == fast ]]; then
    git submodule update --init --depth=1 anki
    git -C anki submodule update --init --depth=1 --jobs=2 ftl/core-repo ftl/qt-repo
else
    git submodule update --init --recursive --depth=1 --jobs=4
fi
test "$(git rev-parse HEAD)" = "$backend"
test "$(git -C anki rev-parse HEAD)" = "$anki"
git diff --exit-code --ignore-submodules=untracked HEAD
git submodule foreach --recursive 'git diff --exit-code HEAD'
grep -Fx "VERSION_NAME=$(pin version)" gradle.properties
grep -F "$(pin n2)" anki/tools/install-n2
grep -Fx "ndk = \"$ndk\"" gradle/libs.versions.toml
grep -Fx "channel = \"$rust\"" rust-toolchain.toml
