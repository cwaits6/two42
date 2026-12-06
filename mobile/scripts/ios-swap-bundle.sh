#!/usr/bin/env bash
# Puts this checkout's JavaScript into a Release simulator build made earlier
# from the same native code, so a change to screens alone needs no native
# build. It bundles the way the Xcode build's "Bundle React Native code and
# images" phase does (react-native/scripts/react-native-xcode.sh): Expo's
# export:embed for iOS with dev off and no minifying, assets written into the
# .app, then the Hermes compiler over the bundle. The EXPO_PUBLIC_* variables
# of the calling shell are compiled in, so they must be the ones the build had.
# It exits non-zero unless the .app ends up with a new Hermes bundle; whether
# the app starts is for the first simulator flow to show.
# With --verify, it only checks the bundle in APP against MARKER, a file
# created before the swap began.
# Usage: ios-swap-bundle.sh APP
#        ios-swap-bundle.sh --verify APP MARKER
set -euo pipefail

# The first eight bytes of a Hermes bytecode file.
HERMES_MAGIC=c61fbc03c103191f

fail() {
  echo "bundle swap: $1" >&2
  exit 1
}

verify() {
  local bundle="$1/main.jsbundle" marker=$2
  [ -f "$bundle" ] || fail "$bundle is missing"
  [ -s "$bundle" ] || fail "$bundle is empty"
  [ "$bundle" -nt "$marker" ] || fail "$bundle is not newer than the start of the swap"
  [ "$(od -An -tx1 -N8 "$bundle" | tr -d ' \n')" = "$HERMES_MAGIC" ] ||
    fail "$bundle is not Hermes bytecode"
}

if [ "${1:-}" = --verify ]; then
  verify "$2" "$3"
  exit 0
fi

[ $# -eq 1 ] || fail "usage: ios-swap-bundle.sh APP"
[ -f "$1/Info.plist" ] || fail "$1 is not a built app"
APP="$(cd "$1" && pwd)"
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
marker="$tmp/marker"
touch "$marker"
started=$(date +%s)

entry=$(node -e "require('expo/scripts/resolveAppEntry')" "$PWD" ios absolute | tail -n 1)
cli=$(node --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")
# The compiler the hermes-engine pod points the Xcode build at: React Native
# pins its version to the Hermes inside the app, and another version's
# bytecode stops the app at launch.
hermesc=$(node --print "require('path').join(require('path').dirname(require.resolve('hermes-compiler/package.json', { paths: [require.resolve('react-native/package.json')] })), 'hermesc', 'osx-bin', 'hermesc')")
[ -x "$hermesc" ] || fail "no Hermes compiler at $hermesc"

rm -f "$APP/main.jsbundle"
node "$cli" export:embed \
  --entry-file "$entry" \
  --platform ios \
  --dev false \
  --reset-cache \
  --bundle-output "$tmp/main.jsbundle" \
  --assets-dest "$APP" \
  --minify false
"$hermesc" -emit-binary -max-diagnostic-width=80 -O -out "$APP/main.jsbundle" "$tmp/main.jsbundle"

verify "$APP" "$marker"
echo "bundle swap: new main.jsbundle ($(wc -c <"$APP/main.jsbundle" | tr -d ' ') bytes) in $(($(date +%s) - started)) seconds"
