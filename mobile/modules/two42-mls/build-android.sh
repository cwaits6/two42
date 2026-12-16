#!/usr/bin/env bash
# Builds the Rust library for Android phones (arm64-v8a) and the emulator on
# Intel (x86_64) into android/src/main/jniLibs. Needs rustup and the Android
# NDK: set ANDROID_NDK_HOME, or have one under $ANDROID_HOME/ndk.
set -euo pipefail

cd "$(dirname "$0")"

ndk="${ANDROID_NDK_HOME:-}"
if [ -z "$ndk" ]; then
  sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  ndk=$(find "$sdk/ndk" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort | tail -n 1)
fi
[ -n "$ndk" ] && [ -d "$ndk" ] || { echo "No Android NDK found; set ANDROID_NDK_HOME." >&2; exit 1; }
host=$(find "$ndk/toolchains/llvm/prebuilt" -mindepth 1 -maxdepth 1 -type d | head -n 1)
# The app's minimum Android version.
api=24

cargo_home="${CARGO_HOME:-$HOME/.cargo}"
remap="--remap-path-prefix=$PWD/rust=/two42-mls --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup"
# 16 KB pages, which new Android phones require of every library.
export RUSTFLAGS="$remap -C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,--build-id=none"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$host/bin/aarch64-linux-android$api-clang"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$host/bin/x86_64-linux-android$api-clang"
# SQLCipher and the OpenSSL it encrypts with are C, compiled with the crate
# by the NDK's own compiler. OpenSSL's build finds that compiler on PATH.
export ANDROID_NDK_ROOT="$ndk"
export PATH="$host/bin:$PATH"
c_remap="-ffile-prefix-map=$PWD/rust=/two42-mls -ffile-prefix-map=$cargo_home=/cargo"
for target in aarch64-linux-android x86_64-linux-android; do
  name=${target//-/_}
  export "CC_$name=$host/bin/$target$api-clang"
  export "AR_$name=$host/bin/llvm-ar"
  export "RANLIB_$name=$host/bin/llvm-ranlib"
  export "CFLAGS_$name=$c_remap"
done

build() {
  local target=$1 abi=$2
  (cd rust && cargo build --release --locked --lib --target "$target")
  mkdir -p "android/src/main/jniLibs/$abi"
  cp "rust/target/$target/release/libtwo42_mls_core.so" "android/src/main/jniLibs/$abi/"
}
build aarch64-linux-android arm64-v8a
build x86_64-linux-android x86_64

./write-checksums.sh
