#!/usr/bin/env bash
# Checks what the encryption library's build scripts
# (modules/two42-mls/build-android.sh and build-ios.sh) clear, keep and sort.
# Runs them on a copy with stand-ins for cargo, the NDK and Xcode; compiles
# nothing.
# Usage: build-libraries.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MODULE="$HERE/../modules/two42-mls"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

check() {
  local what=$1
  shift
  if "$@"; then
    echo "ok: $what"
  else
    echo "FAILED: $what"
    cat "$tmp/out"
    failures=$((failures + 1))
  fi
}
absent() { [ ! -e "$1" ]; }
has() { [ "$(cat "$1" 2>/dev/null)" = "$2" ]; }

mod="$tmp/two42-mls"
mkdir -p "$mod/rust/include" "$tmp/bin"
cp "$MODULE"/build-*.sh "$MODULE/write-checksums.sh" "$mod/"
echo header >"$mod/rust/include/two42_mls.h"

# Writes a library for the target, unless the target is $FAIL_TARGET.
cat >"$tmp/bin/cargo" <<'SH'
#!/usr/bin/env bash
target=${!#}
if [ "$target" = "${FAIL_TARGET:-}" ]; then exit 101; fi
mkdir -p "target/$target/release"
echo "new $target" >"target/$target/release/libtwo42_mls_core.so"
echo "new $target" >"target/$target/release/libtwo42_mls_core.a"
SH

# -version, and -create-xcframework, which lists the libraries in $PLIST_ORDER.
cat >"$tmp/bin/xcodebuild" <<'SH'
#!/usr/bin/env bash
if [ "$1" = -version ]; then
  echo "Build version $XCODE_BUILD"
  exit
fi
mkdir -p "${!#}"
python3 - "${!#}/Info.plist" "$PLIST_ORDER" <<'PY'
import plistlib
import sys

libraries = [{"LibraryIdentifier": name} for name in sys.argv[2].split()]
with open(sys.argv[1], "wb") as file:
    plistlib.dump({"AvailableLibraries": libraries}, file)
PY
SH
printf '#!/usr/bin/env bash\n' >"$tmp/bin/xcrun"
cp "$tmp/bin/xcrun" "$tmp/bin/lipo"
chmod +x "$tmp/bin"/*
export PATH="$tmp/bin:$PATH"

ndk="$tmp/sdk/ndk/$("$mod/build-android.sh" --print-ndk)"
mkdir -p "$ndk/toolchains/llvm/prebuilt/host/bin"
echo "Pkg.Revision = ${ndk##*/}" >"$ndk/source.properties"
export ANDROID_HOME="$tmp/sdk"
unset ANDROID_NDK_HOME

libs="$mod/android/src/main/jniLibs"
android() { "$mod/build-android.sh" >"$tmp/out" 2>&1; }
android_fails() { ! FAIL_TARGET=$1 android; }

mkdir -p "$libs/arm64-v8a" "$libs/old-abi"
echo old >"$libs/arm64-v8a/libtwo42_mls_core.so"
echo old >"$libs/old-abi/libtwo42_mls_core.so"
for target in aarch64-linux-android x86_64-linux-android; do
  check "the Android build fails when $target does" android_fails "$target"
  check "it then keeps the old libraries" has "$libs/arm64-v8a/libtwo42_mls_core.so" old
done
check "the Android build passes" android
check "it replaces the arm64-v8a library" has "$libs/arm64-v8a/libtwo42_mls_core.so" "new aarch64-linux-android"
check "it writes the x86_64 library" has "$libs/x86_64/libtwo42_mls_core.so" "new x86_64-linux-android"
check "it leaves no library it did not build" absent "$libs/old-abi"

arm="$mod/rust/target/aarch64-linux-android/compiled-c"
intel="$mod/rust/target/x86_64-linux-android/compiled-c"
touch "$arm" "$intel"
check "the Android build passes again" android
check "the same NDK keeps the compiled C" test -e "$arm" -a -e "$intel"
sed 's/^ndk_version=.*/ndk_version=99.0.1/' "$mod/build-android.sh" >"$tmp/moved"
cat "$tmp/moved" >"$mod/build-android.sh"
mv "$ndk" "$tmp/sdk/ndk/99.0.1"
echo "Pkg.Revision = 99.0.1" >"$tmp/sdk/ndk/99.0.1/source.properties"
check "the Android build passes with another NDK" android
check "another NDK clears the arm64-v8a C" absent "$arm"
check "another NDK clears the x86_64 C" absent "$intel"
touch "$arm"
sed 's/-Qunused-arguments/& -O1/' "$mod/build-android.sh" >"$tmp/moved"
cat "$tmp/moved" >"$mod/build-android.sh"
check "the Android build passes with another compiler flag" android
check "another compiler flag clears the C" absent "$arm"

# The wrapper cargo compiles through, run with echo as the compiler.
wrapper="$mod/rust/target/android-rustc"
crate="$tmp/registry/refinery-core-0.9.2"
mkdir -p "$crate/src"
touch "$crate/src/lib.rs"
echo 'let files = WalkDir::new(location)' >"$crate/src/util.rs"
wrapped() { "$wrapper" echo "$@" "$crate/src/lib.rs" >"$tmp/out" 2>&1; }
wrapped_fails() { ! wrapped "$@"; }
sorted="$mod/rust/target/refinery-core-sorted/src"
check "refinery-core compiles for the build machine" wrapped --crate-name refinery_core
check "from the sorted copy" has "$tmp/out" "--crate-name refinery_core $sorted/lib.rs"
check "which sorts the migrations" has "$sorted/util.rs" "let files = WalkDir::new(location).sort_by_file_name()"
check "the downloaded crate is left alone" has "$crate/src/util.rs" "let files = WalkDir::new(location)"
check "refinery-core compiles for a phone" wrapped --crate-name refinery_core --target x86_64-linux-android
check "from its own source" has "$tmp/out" "--crate-name refinery_core --target x86_64-linux-android $crate/src/lib.rs"
check "another crate compiles" wrapped --crate-name walkdir
check "from its own source too" has "$tmp/out" "--crate-name walkdir $crate/src/lib.rs"
echo 'let files = walk(location)' >"$crate/src/util.rs"
check "a refinery-core the edit no longer fits stops the build" wrapped_fails --crate-name refinery_core

XCODE_BUILD=$(sed -n 's/^xcode_build=//p' "$mod/build-ios.sh")
export XCODE_BUILD
plist="$mod/ios/Frameworks/Two42MlsCore.xcframework/Info.plist"
ios() { PLIST_ORDER=$1 "$mod/build-ios.sh" >"$tmp/out" 2>&1; }
check "the iPhone build passes" ios "ios-arm64 ios-arm64_x86_64-simulator"
cp "$plist" "$tmp/first.plist"
check "the iPhone build passes with its libraries listed the other way" ios "ios-arm64_x86_64-simulator ios-arm64"
check "both orders give the same Info.plist" cmp -s "$plist" "$tmp/first.plist"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
