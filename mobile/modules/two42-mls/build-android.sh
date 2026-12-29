#!/usr/bin/env bash
# Builds the Rust library for Android phones (arm64-v8a) and the emulator on
# Intel (x86_64) into android/src/main/jniLibs. Needs rustup and the one
# Android NDK named below, under $ANDROID_HOME/ndk or in ANDROID_NDK_HOME.
#
# Two builds of one source come out byte for byte the same, whatever folder
# they run in; compare-checksums.sh relies on it. Another NDK, or the same one
# on a Mac instead of Linux, writes other bytes.
# Usage: build-android.sh [--print-ndk]
set -euo pipefail

ndk_version=28.2.13676358
if [ "${1:-}" = --print-ndk ]; then
  echo "$ndk_version"
  exit 0
fi

cd "$(dirname "$0")"

sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
is_pinned_ndk() {
  [ -n "$1" ] && grep -q "^Pkg\.Revision *= *${ndk_version//./\\.} *$" "$1/source.properties" 2>/dev/null
}
if is_pinned_ndk "$sdk/ndk/$ndk_version"; then
  ndk="$sdk/ndk/$ndk_version"
elif is_pinned_ndk "${ANDROID_NDK_HOME:-}"; then
  ndk=$ANDROID_NDK_HOME
else
  echo "Android NDK $ndk_version is not installed. Install it with:" >&2
  echo "  sdkmanager --install \"ndk;$ndk_version\"" >&2
  exit 1
fi
host=$(find "$ndk/toolchains/llvm/prebuilt" -mindepth 1 -maxdepth 1 -type d | head -n 1)
# The app's minimum Android version.
api=24

cargo_home="${CARGO_HOME:-$HOME/.cargo}"
remap="--remap-path-prefix=$PWD/rust=/two42-mls --remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup"
# 16 KB pages, which new Android phones require of every library.
export RUSTFLAGS="$remap -C link-arg=-Wl,-z,max-page-size=16384 -C link-arg=-Wl,--build-id=none"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$host/bin/aarch64-linux-android$api-clang"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$host/bin/x86_64-linux-android$api-clang"

# OpenSSL writes its build date into the library. Fixed, not the commit's
# date, which would change the library on every commit.
export SOURCE_DATE_EPOCH=0

# SQLCipher and the OpenSSL it encrypts with are C, compiled with the crate
# by the NDK's own compiler. OpenSSL also writes the compiler's name and flags
# and two folders under its install prefix into the library, and openssl-src
# always sets that prefix to the build folder. So the compiler is a wrapper
# with a bare name, found on PATH, that adds what must not be recorded.
wrappers="$PWD/rust/target/android-cc"
rm -rf "$wrappers"
mkdir -p "$wrappers"
for target in aarch64-linux-android x86_64-linux-android; do
  compiler="$target$api-clang"
  {
    echo '#!/usr/bin/env bash'
    printf 'exec %q "$@"' "$host/bin/$compiler"
    printf ' %q' -Qunused-arguments \
      "-ffile-prefix-map=$PWD/rust=/two42-mls" "-ffile-prefix-map=$cargo_home=/cargo" \
      -UENGINESDIR '-DENGINESDIR="/usr/local/lib/engines-3"' \
      -UMODULESDIR '-DMODULESDIR="/usr/local/lib/ossl-modules"'
    echo
  } >"$wrappers/$compiler"
  chmod +x "$wrappers/$compiler"
  name=${target//-/_}
  export "CC_$name=$compiler"
  export "AR_$name=llvm-ar"
  export "RANLIB_$name=llvm-ranlib"
  unset "CFLAGS_$name"
done
unset CFLAGS TARGET_CFLAGS
export ANDROID_NDK_ROOT="$ndk"
export PATH="$wrappers:$host/bin:$PATH"

# cargo does not see a change of the compiler behind that bare name, so C built
# by another NDK or wrapper is cleared here.
built_with="$PWD/rust/target/android-cc.txt"
compilers=$(echo "NDK $ndk_version" && cat "$wrappers"/*)
if [ "$(cat "$built_with" 2>/dev/null)" != "$compilers" ]; then
  rm -rf rust/target/aarch64-linux-android rust/target/x86_64-linux-android
  echo "$compilers" >"$built_with"
fi

# OpenMLS embeds its SQL migrations through refinery-core, which lists their
# folder in the order the disk returns, and on Linux that differs from disk to
# disk. The copy that runs inside the compiler (built with no --target) is
# compiled from edited source that sorts the list. Can go once OpenMLS uses a
# refinery that sorts it.
export RUSTC_WRAPPER="$PWD/rust/target/android-rustc"
cat >"$RUSTC_WRAPPER" <<'SH'
#!/usr/bin/env bash
set -euo pipefail
case " $* " in
  *" --target "* | *" --target="*) exec "$@" ;;
  *" --crate-name refinery_core "*) ;;
  *) exec "$@" ;;
esac
sorted="$(dirname "$0")/refinery-core-sorted"
args=()
for arg in "$@"; do
  case "$arg" in
    */src/lib.rs)
      rm -rf "$sorted"
      cp -R "${arg%/src/lib.rs}" "$sorted"
      sed 's/WalkDir::new(location)/&.sort_by_file_name()/' "${arg%/lib.rs}/util.rs" >"$sorted/src/util.rs.new"
      mv -f "$sorted/src/util.rs.new" "$sorted/src/util.rs"
      if ! grep -qF 'WalkDir::new(location).sort_by_file_name()' "$sorted/src/util.rs"; then
        echo "refinery-core changed how it lists migrations: update build-android.sh" >&2
        exit 1
      fi
      arg="$sorted/src/lib.rs"
      ;;
  esac
  args+=("$arg")
done
exec "${args[@]}"
SH
chmod +x "$RUSTC_WRAPPER"
# cargo would keep a copy that another build compiled without the wrapper.
rm -rf rust/target/release/.fingerprint/refinery-core-*

(cd rust && cargo build --release --locked --lib --target aarch64-linux-android)
(cd rust && cargo build --release --locked --lib --target x86_64-linux-android)

# Emptied only now, so a failed build leaves the old libraries, and a file the
# build no longer makes does not stay behind.
libs=android/src/main/jniLibs
rm -rf "$libs"
mkdir -p "$libs/arm64-v8a" "$libs/x86_64"
cp rust/target/aarch64-linux-android/release/libtwo42_mls_core.so "$libs/arm64-v8a/"
cp rust/target/x86_64-linux-android/release/libtwo42_mls_core.so "$libs/x86_64/"

./write-checksums.sh
