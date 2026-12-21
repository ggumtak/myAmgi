#!/usr/bin/env bash
# Standalone Linux queue tests, without build_rust, the web bundle or Gradle.
set -euo pipefail
tools="$PWD/tools/backend"
out="$PWD/build/backend"
report="$out/report"
cd "$out/droid"
case "$1" in
    patch)
        # Same archive and digest as the pinned Anki ninja build.
        config=anki/build/ninja_gen/src/protobuf.rs
        url=https://github.com/protocolbuffers/protobuf/releases/download/v31.1/protoc-31.1-linux-x86_64.zip
        sha=96553041f1a91ea0efee963cb16f462f5985b4d65365f3907414c360044d8065
        grep -F "$url" "$config"
        grep -F "$sha" "$config"
        curl -fsSL --retry 3 "$url" -o "$out/protoc.zip"
        echo "$sha  $out/protoc.zip" | sha256sum --check
        mkdir -p anki/out/extracted/protoc
        unzip -q "$out/protoc.zip" -d anki/out/extracted/protoc
        chmod +x anki/out/extracted/protoc/bin/protoc
        bash "$tools/apply-v1.sh" fast
        ;;
    test)
        export RUSTUP_TOOLCHAIN
        RUSTUP_TOOLCHAIN=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["rust"])' "$tools/pins.json")
        rustup toolchain install "$RUSTUP_TOOLCHAIN" --profile minimal
        cd anki
        export CARGO_PROFILE_TEST_DEBUG=0 CARGO_TARGET_DIR="$PWD/out/rust"
        # Upstream optimizes third-party dependencies even for tests.
        # Compile those at O0 here. Leave release profiles untouched.
        cargo test --locked -p anki --lib --config 'profile.test.package."*".opt-level=0' \
            scheduler::queue -- --format pretty --color never \
            2>&1 | tee "$report/rust.log"
        passed=$(grep -cE '^test scheduler::queue::myamgi::[[:alnum:]_]+ \.\.\. ok$' "$report/rust.log" || true)
        echo "Passed $passed of 16 myamgi queue tests"
        test "$passed" -eq 16
        python3 "$tools/descriptors.py" "$report/upstream.bin" out/rslib/proto/descriptors.bin
        ;;
    *) exit 2 ;;
esac
