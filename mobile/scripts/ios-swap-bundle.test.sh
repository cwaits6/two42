#!/usr/bin/env bash
# Checks that ios-swap-bundle.sh refuses a swap that left no new Hermes bundle
# in the app. Needs no Mac: it only runs the script's --verify check on
# made-up app folders.
# Usage: ios-swap-bundle.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

hermes_bytes() {
  printf '\xc6\x1f\xbc\x03\xc1\x03\x19\x1f'
  printf 'bytecode'
}

# expect pass|fail NAME: runs the check on $tmp/NAME against $tmp/NAME.marker.
expect() {
  local want=$1 name=$2 got=pass
  "$HERE/ios-swap-bundle.sh" --verify "$tmp/$name" "$tmp/$name.marker" 2>/dev/null || got=fail
  if [ "$got" = "$want" ]; then
    echo "ok: $name"
  else
    echo "FAILED: $name should $want, but it ${got}ed"
    failures=$((failures + 1))
  fi
}

# An app folder whose marker is older than anything written after this call.
app() {
  mkdir -p "$tmp/$1"
  touch -t 202001010000 "$tmp/$1.marker"
}

app new-hermes-bundle
hermes_bytes >"$tmp/new-hermes-bundle/main.jsbundle"
expect pass new-hermes-bundle

app missing-bundle
expect fail missing-bundle

app empty-bundle
: >"$tmp/empty-bundle/main.jsbundle"
expect fail empty-bundle

app plain-javascript-bundle
echo 'var __BUNDLE_START_TIME__=0;' >"$tmp/plain-javascript-bundle/main.jsbundle"
expect fail plain-javascript-bundle

app bundle-older-than-the-swap
hermes_bytes >"$tmp/bundle-older-than-the-swap/main.jsbundle"
touch -t 201901010000 "$tmp/bundle-older-than-the-swap/main.jsbundle"
expect fail bundle-older-than-the-swap

app bundle-as-old-as-the-swap
hermes_bytes >"$tmp/bundle-as-old-as-the-swap/main.jsbundle"
touch -t 202001010000 "$tmp/bundle-as-old-as-the-swap/main.jsbundle"
expect fail bundle-as-old-as-the-swap

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
