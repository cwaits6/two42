#!/usr/bin/env bash
# Puts this checkout's JavaScript into a release APK made earlier from the
# same native code, so a change to screens alone needs no Gradle build. It
# takes two calls. "--bundle DIR" bundles into DIR the way the Gradle build's
# createBundleReleaseJsAndAssets task does: Expo's export:embed for Android
# with dev off and no minifying, then the Hermes compiler over the bundle. The
# EXPO_PUBLIC_* variables of the calling shell are compiled in, so they must
# be the ones the build had. "APK DIR" then puts that bundle into the APK.
# Only assets/index.android.bundle is replaced. An image the JavaScript
# requires is compiled into the APK's resource table and cannot be swapped, so
# the swap first compares the files export:embed wrote for this checkout,
# DIR/res, with the list saved beside the APK when it was built (assets.txt), and
# exits 3, changing nothing, when they differ: the caller then builds.
# The APK is aligned and signed again with the debug key saved beside it
# (debug.keystore).
# It exits non-zero unless the APK ends up with DIR's Hermes bundle; whether
# the app starts is for the first emulator flow to show.
# With --verify, it only checks the bundle in APK against MARKER, a file
# created before the swap began. With --assets, it prints the list for a
# folder export:embed wrote. With --same-assets, it compares a saved list
# with such a folder, and exits 3 when they differ.
# The swap needs ANDROID_HOME, and a JDK for apksigner.
# Usage: android-swap-bundle.sh --bundle DIR
#        android-swap-bundle.sh APK DIR
#        android-swap-bundle.sh --verify APK MARKER
#        android-swap-bundle.sh --assets DIR
#        android-swap-bundle.sh --same-assets LIST DIR
set -euo pipefail

# The first eight bytes of a Hermes bytecode file.
HERMES_MAGIC=c61fbc03c103191f
BUNDLE=assets/index.android.bundle
DIFFERENT_ASSETS=3

fail() {
  echo "bundle swap: $1" >&2
  exit 1
}

verify() {
  local apk=$1 marker=$2 size
  [ -f "$apk" ] || fail "$apk is missing"
  [ "$apk" -nt "$marker" ] || fail "$apk is not newer than the start of the swap"
  unzip -l "$apk" "$BUNDLE" >/dev/null 2>&1 || fail "$apk has no $BUNDLE"
  size=$(unzip -p "$apk" "$BUNDLE" | wc -c | tr -d ' ')
  [ "$size" -gt 0 ] || fail "$BUNDLE in $apk is empty"
  [ "$(unzip -p "$apk" "$BUNDLE" | od -An -tx1 -N8 | tr -d ' \n')" = "$HERMES_MAGIC" ] ||
    fail "$BUNDLE in $apk is not Hermes bytecode"
}

# One line per file under DIR: its SHA-256 and its path from DIR, in path order.
assets() {
  local sum="shasum -a 256"
  ! command -v sha256sum >/dev/null || sum=sha256sum
  [ -d "$1" ] || return 0
  (cd "$1" && find . -type f | LC_ALL=C sort | while IFS= read -r file; do
    echo "$($sum "$file" | cut -d' ' -f1) ${file#./}"
  done)
}

same_assets() {
  [ -f "$1" ] || fail "no asset list at $1"
  [ "$(cat "$1")" = "$(assets "$2")" ] || return "$DIFFERENT_ASSETS"
}

# Leaves the images in $1/res and the compiled bundle in $1/apk/$BUNDLE.
bundle() {
  local dir entry cli hermes_bin hermesc
  rm -rf "$1"
  mkdir -p "$1/res" "$1/apk/assets"
  dir="$(cd "$1" && pwd)"
  cd "$(dirname "$0")/.."
  entry=$(node -e "require('expo/scripts/resolveAppEntry')" "$PWD" android absolute | tail -n 1)
  cli=$(node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")
  # The compiler the Gradle build uses: React Native pins its version to the
  # Hermes inside the app, and another version's bytecode stops the app at
  # launch.
  case "$(uname -s)" in
    Darwin) hermes_bin=osx-bin ;;
    *) hermes_bin=linux64-bin ;;
  esac
  hermesc=$(node --print "require('path').join(require('path').dirname(require.resolve('hermes-compiler/package.json', { paths: [require.resolve('react-native/package.json')] })), 'hermesc', '$hermes_bin', 'hermesc')")
  [ -x "$hermesc" ] || fail "no Hermes compiler at $hermesc"
  node "$cli" export:embed \
    --entry-file "$entry" \
    --platform android \
    --dev false \
    --reset-cache \
    --bundle-output "$dir/index.android.bundle" \
    --assets-dest "$dir/res" \
    --minify false
  "$hermesc" -w -emit-binary -max-diagnostic-width=80 -O -out "$dir/apk/$BUNDLE" "$dir/index.android.bundle"
}

case "${1:-}" in
  --bundle)
    bundle "$2"
    exit 0
    ;;
  --verify)
    verify "$2" "$3"
    exit 0
    ;;
  --assets)
    assets "$2"
    exit 0
    ;;
  --same-assets)
    same_assets "$2" "$3"
    exit $?
    ;;
esac

[ $# -eq 2 ] || fail "usage: android-swap-bundle.sh APK DIR"
[ -f "$1" ] || fail "$1 is not a built APK"
APK="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
saved="$(dirname "$APK")"
[ -f "$saved/debug.keystore" ] || fail "no debug.keystore beside $APK"
[ -f "$2/apk/$BUNDLE" ] || fail "no compiled bundle in $2"
bundled="$(cd "$2" && pwd)"

: "${ANDROID_HOME:?ANDROID_HOME names the Android SDK}"
tools=
for dir in "$ANDROID_HOME"/build-tools/*/; do
  [ -x "$dir/zipalign" ] && [ -x "$dir/apksigner" ] || continue
  tools=${dir%/}
done
[ -n "$tools" ] || fail "no build-tools with zipalign and apksigner under $ANDROID_HOME"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
marker="$tmp/marker"
touch "$marker"
started=$(date +%s)

status=0
same_assets "$saved/assets.txt" "$bundled/res" || status=$?
if [ "$status" -ne 0 ]; then
  echo "bundle swap: the images and fonts this JavaScript requires are not the ones in the APK" >&2
  exit "$status"
fi

# Kept the way the build stored it: React Native reads an uncompressed bundle
# straight from the APK.
level=-9
if grep -q ' Stored ' <<<"$(unzip -v "$APK" "$BUNDLE")"; then level=-0; fi
(cd "$bundled/apk" && zip -q -X "$level" "$APK" "$BUNDLE")
"$tools/zipalign" -f -p 4 "$APK" "$tmp/aligned.apk"
"$tools/apksigner" sign --ks "$saved/debug.keystore" --ks-pass pass:android \
  --ks-key-alias androiddebugkey --key-pass pass:android --out "$APK" "$tmp/aligned.apk"
rm -f "$APK.idsig"

verify "$APK" "$marker"
unzip -p "$APK" "$BUNDLE" | cmp -s - "$bundled/apk/$BUNDLE" || fail "$APK does not hold the new $BUNDLE"
echo "bundle swap: new index.android.bundle ($(unzip -p "$APK" "$BUNDLE" | wc -c | tr -d ' ') bytes) in $(($(date +%s) - started)) seconds"
