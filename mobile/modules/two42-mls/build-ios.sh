#!/usr/bin/env bash
# Builds the Rust library for iPhones and for the Simulator on both Mac
# chips, and packs it into ios/Frameworks/Two42MlsCore.xcframework. Needs
# the Xcode named below and rustup; rust/rust-toolchain.toml names the compiler
# and targets.
set -euo pipefail

# The Xcode whose build is committed. Another one writes other bytes, so CI
# stops; elsewhere its build still serves for trying a change.
xcode_name=27.3
xcode_build=27C47
installed=$(xcodebuild -version | sed -n 's/^Build version //p')
if [ "$installed" != "$xcode_build" ]; then
  echo "This is Xcode build ${installed:-(unknown)}; the committed library is built with Xcode $xcode_name ($xcode_build)." >&2
  if [ -n "${CI:-}" ]; then exit 1; fi
  echo "Warning: the library will differ from the committed one." >&2
fi

cd "$(dirname "$0")"
out=ios/Frameworks/Two42MlsCore.xcframework
work=rust/target/xcframework
lib=libtwo42_mls_core.a

# The phone app's own minimum, so the linker never warns about a newer object.
export IPHONEOS_DEPLOYMENT_TARGET=16.4
# Keeps this machine's folders out of the library, so two machines can build
# the same bytes.
cargo_home="${CARGO_HOME:-$HOME/.cargo}"
export RUSTFLAGS="--remap-path-prefix=$PWD/rust=/two42-mls --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup"
# The same for SQLCipher, the one part of the library that is C.
export CFLAGS="-ffile-prefix-map=$PWD/rust=/two42-mls -ffile-prefix-map=$cargo_home=/cargo"

# SQLCipher picks OpenSSL over CommonCrypto whenever an OpenSSL location is
# set, and a Mac's OpenSSL cannot link into an iPhone build.
unset OPENSSL_DIR OPENSSL_LIB_DIR OPENSSL_INCLUDE_DIR
for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
  prefix=$(echo "$target" | tr '[:lower:]-' '[:upper:]_')
  unset "${prefix}_OPENSSL_DIR" "${prefix}_OPENSSL_LIB_DIR" "${prefix}_OPENSSL_INCLUDE_DIR"
  (cd rust && cargo build --release --locked --lib --target "$target")
done

rm -rf "$work" "$out"
mkdir -p "$work/headers"

# cargo's archive holds every crate's objects and their compiler bitcode,
# some forty megabytes a target. Linking it into one object keeps only what
# the two exported functions reach, and hides every other symbol, so the
# library cannot clash with another Rust library in the app.
prelink() {
  local target=$1 arch=$2 platform=$3 sdk=$4
  mkdir -p "$work/$target"
  xcrun ld -r -arch "$arch" \
    -platform_version "$platform" "$IPHONEOS_DEPLOYMENT_TARGET" "$(xcrun --sdk "$sdk" --show-sdk-version)" \
    -u _two42_mls_call -u _two42_mls_free \
    -exported_symbol _two42_mls_call -exported_symbol _two42_mls_free \
    -x "rust/target/$target/release/$lib" -o "$work/$target/two42_mls_core.o"
  xcrun libtool -static -D -o "$work/$target/$lib" "$work/$target/two42_mls_core.o"
}
prelink aarch64-apple-ios arm64 ios iphoneos
prelink aarch64-apple-ios-sim arm64 ios-simulator iphonesimulator
prelink x86_64-apple-ios x86_64 ios-simulator iphonesimulator

mkdir -p "$work/simulator"
lipo -create "$work/aarch64-apple-ios-sim/$lib" "$work/x86_64-apple-ios/$lib" -output "$work/simulator/$lib"
cp rust/include/two42_mls.h "$work/headers/"
cat >"$work/headers/module.modulemap" <<'MAP'
module Two42MlsCore {
  header "two42_mls.h"
  export *
}
MAP

xcodebuild -create-xcframework \
  -library "$work/aarch64-apple-ios/$lib" -headers "$work/headers" \
  -library "$work/simulator/$lib" -headers "$work/headers" \
  -output "$out"

# xcodebuild lists the two libraries in either order.
python3 - "$out/Info.plist" <<'PY'
import plistlib
import sys

path = sys.argv[1]
with open(path, "rb") as file:
    info = plistlib.load(file)
info["AvailableLibraries"].sort(key=lambda library: library["LibraryIdentifier"])
with open(path, "wb") as file:
    plistlib.dump(info, file, sort_keys=True)
PY

./write-checksums.sh
