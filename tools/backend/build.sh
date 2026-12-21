#!/usr/bin/env bash
# Run from the myAmgi root on a clean GitHub Ubuntu runner.
set -euo pipefail
tools="$PWD/tools/backend"
out="$PWD/build/backend"
pin() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$tools/pins.json" "$1"; }

backend=$(pin backend)
anki=$(pin anki)
ndk=$(pin ndk)
rust=$(pin rust)
mkdir -p "$out/stock" "$out/bin"
git init -q "$out/droid"
cd "$out/droid"
git remote add origin https://github.com/ankidroid/Anki-Android-Backend.git
git fetch --depth=1 origin "$backend"
git checkout --detach FETCH_HEAD
git submodule update --init --recursive --depth=1
check_source() {
    test "$(git rev-parse HEAD)" = "$backend"
    test "$(git -C anki rev-parse HEAD)" = "$anki"
    git diff --exit-code --ignore-submodules=untracked HEAD
    git submodule foreach --recursive 'git diff --exit-code HEAD'
}
check_source
grep -Fx "VERSION_NAME=$(pin version)" gradle.properties
grep -F "$(pin n2)" anki/tools/install-n2
grep -Fx "ndk = \"$ndk\"" gradle/libs.versions.toml
grep -Fx "channel = \"$rust\"" rust-toolchain.toml

export ANDROID_NDK_HOME="$ANDROID_HOME/ndk/$ndk"
export ANDROID_NDK_ROOT="$ANDROID_NDK_HOME"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --install "platforms;android-36" "ndk;$ndk"
export RUSTUP_TOOLCHAIN="$rust"
rustup toolchain install "$rust" --profile minimal
rustup target add aarch64-linux-android x86_64-pc-windows-gnu
bash anki/tools/install-n2
cargo build --locked -p build_rust

# Reuse the complete upstream web stage (including the tree-sitter imports
# query), bindings, STRINGS_JSON, output paths and 16 KiB linker flags.
# Only adapt build_rust's two native cargo calls. Its Linux default is x86_64
# Android, and ALL_ARCHS requires macOS. Never edit either checkout.
cat > "$out/bin/cargo" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
    'install cargo-ndk@4.1.2') unset CARGO_PROFILE_RELEASE_LTO; exec "$P1_CARGO" "$@" --locked ;;
    'ndk -o rsdroid-android/build/generated/jniLibs -t x86_64 build -p rsdroid --release')
        test -s anki/out/rslib/proto/descriptors.bin
        exec "$P1_CARGO" ndk -o "$3" -t arm64-v8a build --locked -p rsdroid --release ;;
    ndk\ *) echo "Unexpected upstream Android command: $*" >&2; exit 1 ;;
    'build -p rsdroid --release')
        test -s anki/out/strings.json
        exec "$P1_CARGO" "$@" --locked ;;
    *) exec "$P1_CARGO" "$@" ;;
esac
SH
chmod +x "$out/bin/cargo"
export RELEASE=1 CARGO_PROFILE_RELEASE_LTO=fat
unset ALL_ARCHS
df -h .
export P1_CARGO
P1_CARGO=$(command -v cargo)
PATH="$out/bin:$PATH" RUNNING_FROM_GRADLE=1 ./target/debug/build_rust
test -s rsdroid-android/build/generated/jniLibs/arm64-v8a/librsdroid.so
test -s rsdroid-testing/build/generated/jniLibs/librsdroid.so

CARGO_TARGET_DIR=anki/out/rust STRINGS_JSON="$PWD/anki/out/strings.json" \
    cargo build --locked --release -p rsdroid --target x86_64-pc-windows-gnu
cp anki/out/rust/x86_64-pc-windows-gnu/release/rsdroid.dll rsdroid-testing/build/generated/jniLibs/
df -h .
RUNNING_FROM_BUILD_SCRIPT=1 ./gradlew --no-daemon --max-workers=2 \
    :rsdroid:jar :rsdroid-android:assembleRelease :rsdroid-testing:jar
check_source

# Require one output per task. cp to a file fails on ambiguous glob matches.
cp rsdroid/build/libs/*.jar "$out/stock/anki-backend-core.jar"
cp rsdroid-android/build/outputs/aar/*-release.aar "$out/stock/anki-backend-android.aar"
cp rsdroid-testing/build/libs/*.jar "$out/stock/anki-android-backend-testing.jar"
cp anki/out/rslib/proto/descriptors.bin "$out/stock/"
(cd "$out/stock" && sha256sum ./*.jar ./*.aar descriptors.bin > SHA256SUMS)
