#!/usr/bin/env bash
# Checks that android-swap-bundle.sh refuses a swap that left no new Hermes
# bundle in the APK, and that it tells a checkout whose images are the saved
# APK's from one whose are not, and that a swap puts the new bundle in the APK.
# Needs no Android SDK: the files are made up, and the swap runs with stand-ins
# for zipalign and apksigner that copy the APK.
# Usage: android-swap-bundle.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

hermes_bytes() {
  printf '\xc6\x1f\xbc\x03\xc1\x03\x19\x1f'
  printf 'bytecode'
}

# expect pass|fail NAME: runs the check on $tmp/NAME.apk against $tmp/NAME.marker.
expect() {
  local want=$1 name=$2 got=pass
  "$HERE/android-swap-bundle.sh" --verify "$tmp/$name.apk" "$tmp/$name.marker" 2>/dev/null || got=fail
  if [ "$got" = "$want" ]; then
    echo "ok: $name"
  else
    echo "FAILED: $name should $want, but it ${got}ed"
    failures=$((failures + 1))
  fi
}

# apk NAME: zips $tmp/NAME into $tmp/NAME.apk, with a marker older than it.
apk() {
  mkdir -p "$tmp/$1/assets"
  : >"$tmp/$1/AndroidManifest.xml"
  (cd "$tmp/$1" && zip -q -r "$tmp/$1.apk" .)
  touch -t 202001010000 "$tmp/$1.marker"
}

mkdir -p "$tmp/new-hermes-bundle/assets"
hermes_bytes >"$tmp/new-hermes-bundle/assets/index.android.bundle"
apk new-hermes-bundle
expect pass new-hermes-bundle

touch -t 202001010000 "$tmp/missing-apk.marker"
expect fail missing-apk

apk missing-bundle
expect fail missing-bundle

mkdir -p "$tmp/empty-bundle/assets"
: >"$tmp/empty-bundle/assets/index.android.bundle"
apk empty-bundle
expect fail empty-bundle

mkdir -p "$tmp/plain-javascript-bundle/assets"
echo 'var __BUNDLE_START_TIME__=0;' >"$tmp/plain-javascript-bundle/assets/index.android.bundle"
apk plain-javascript-bundle
expect fail plain-javascript-bundle

mkdir -p "$tmp/apk-older-than-the-swap/assets"
hermes_bytes >"$tmp/apk-older-than-the-swap/assets/index.android.bundle"
apk apk-older-than-the-swap
touch -t 201901010000 "$tmp/apk-older-than-the-swap.apk"
expect fail apk-older-than-the-swap

mkdir -p "$tmp/apk-as-old-as-the-swap/assets"
hermes_bytes >"$tmp/apk-as-old-as-the-swap/assets/index.android.bundle"
apk apk-as-old-as-the-swap
touch -t 202001010000 "$tmp/apk-as-old-as-the-swap.apk"
expect fail apk-as-old-as-the-swap

# same WANT NAME: compares the list saved for $tmp/res with $tmp/NAME; WANT is
# the exit status, 3 when the images differ.
same() {
  local want=$1 name=$2 got=0
  "$HERE/android-swap-bundle.sh" --same-assets "$tmp/assets.txt" "$tmp/$name" 2>/dev/null || got=$?
  if [ "$got" = "$want" ]; then
    echo "ok: $name"
  else
    echo "FAILED: $name should end with $want, but it ended with $got"
    failures=$((failures + 1))
  fi
}

mkdir -p "$tmp/res/drawable-mdpi" "$tmp/res/raw"
echo logo >"$tmp/res/drawable-mdpi/assets_logo.png"
echo font >"$tmp/res/raw/assets_font.ttf"
"$HERE/android-swap-bundle.sh" --assets "$tmp/res" >"$tmp/assets.txt"
if [ "$(wc -l <"$tmp/assets.txt" | tr -d ' ')" = 2 ] && grep -q ' drawable-mdpi/assets_logo.png$' "$tmp/assets.txt"; then
  echo "ok: the list has a line for each file"
else
  echo "FAILED: the list should have a line for each file"
  failures=$((failures + 1))
fi

cp -R "$tmp/res" "$tmp/same-images"
same 0 same-images

cp -R "$tmp/res" "$tmp/changed-image"
echo new-logo >"$tmp/changed-image/drawable-mdpi/assets_logo.png"
same 3 changed-image

cp -R "$tmp/res" "$tmp/added-image"
echo more >"$tmp/added-image/drawable-mdpi/assets_more.png"
same 3 added-image

cp -R "$tmp/res" "$tmp/removed-image"
rm "$tmp/removed-image/raw/assets_font.ttf"
same 3 removed-image

cp -R "$tmp/res" "$tmp/renamed-image"
mv "$tmp/renamed-image/raw/assets_font.ttf" "$tmp/renamed-image/raw/assets_other.ttf"
same 3 renamed-image

# A swap needs the folder --bundle left, with a compiled bundle in it.
cp "$tmp/new-hermes-bundle.apk" "$tmp/app-release.apk"
: >"$tmp/debug.keystore"
if said=$("$HERE/android-swap-bundle.sh" "$tmp/app-release.apk" "$tmp/res" 2>&1); then said=passed; fi
if [ "$said" = "bundle swap: no compiled bundle in $tmp/res" ]; then
  echo "ok: a folder with no compiled bundle is refused"
else
  echo "FAILED: a folder with no compiled bundle should be refused, but: $said"
  failures=$((failures + 1))
fi

# A whole swap. The first stand-in waits, because bash 3.2's -nt compares whole
# seconds and the swapped APK has to be newer than the start of the swap.
tools="$tmp/sdk/build-tools/1.0.0"
mkdir -p "$tools"
cat >"$tools/zipalign" <<'EOF'
#!/usr/bin/env bash
sleep 1.2
cp "$4" "$5"
EOF
cat >"$tools/apksigner" <<'EOF'
#!/usr/bin/env bash
while [ "$1" != --out ]; do shift; done
cp "${SIGN_INSTEAD:-$3}" "$2"
EOF
chmod +x "$tools/zipalign" "$tools/apksigner"
mkdir -p "$tmp/old/assets" "$tmp/new/apk/assets"
{ hermes_bytes; echo OLD; } >"$tmp/old/assets/index.android.bundle"
{ hermes_bytes; echo NEW; } >"$tmp/new/apk/assets/index.android.bundle"
apk old
cp -R "$tmp/res" "$tmp/new/res"

# swap NAME: swaps $tmp/new into a copy of the old APK in $tmp/swap-NAME; its
# exit status is in $got and what it said is in $said.
swap() {
  mkdir "$tmp/swap-$1"
  cp "$tmp/old.apk" "$tmp/swap-$1/app-release.apk"
  cp "$tmp/assets.txt" "$tmp/debug.keystore" "$tmp/swap-$1/"
  got=0
  said=$(ANDROID_HOME="$tmp/sdk" "$HERE/android-swap-bundle.sh" "$tmp/swap-$1/app-release.apk" "$tmp/new" 2>&1) || got=$?
}

swap new-bundle
if [ "$got" = 0 ] && unzip -p "$tmp/swap-new-bundle/app-release.apk" assets/index.android.bundle |
  cmp -s - "$tmp/new/apk/assets/index.android.bundle"; then
  echo "ok: a swap puts the new bundle in the APK"
else
  echo "FAILED: a swap should put the new bundle in the APK, but it ended with $got: $said"
  failures=$((failures + 1))
fi

export SIGN_INSTEAD="$tmp/old.apk"
swap old-bundle-left
unset SIGN_INSTEAD
if [ "$got" = 1 ] && grep -q 'does not hold the new' <<<"$said"; then
  echo "ok: a swap that leaves the old bundle is refused"
else
  echo "FAILED: a swap that leaves the old bundle should be refused, but it ended with $got: $said"
  failures=$((failures + 1))
fi

echo more >"$tmp/new/res/drawable-mdpi/assets_more.png"
swap other-images
if [ "$got" = 3 ] && cmp -s "$tmp/old.apk" "$tmp/swap-other-images/app-release.apk"; then
  echo "ok: a swap with other images ends with 3 and leaves the APK as it was"
else
  echo "FAILED: a swap with other images should end with 3 and leave the APK as it was, but it ended with $got: $said"
  failures=$((failures + 1))
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
