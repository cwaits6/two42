#!/usr/bin/env bash
# Installs the file app the flows save shared files with on the emulator
# SERIAL: Material Files, an open-source app that offers itself in the share
# sheet for any file. The emulator's own Files app only browses, and its Drive
# needs an account. run-android.sh runs this when a chosen flow uses
# steps/save-shared-file.yaml. The download is kept in the user's cache folder
# and checked against its SHA-256 every time.
# Usage: android-file-app.sh SERIAL
set -euo pipefail

serial=$1
version=v1.7.5
sha256=f2e7f028fbddf51d7ee90ace27a1ae4b247511e12514d1def6c9e52435feac40
package=me.zhanghai.android.files
apk="${XDG_CACHE_HOME:-$HOME/.cache}/two42-android-file-app/$version.apk"

matches() { echo "$sha256  $1" | shasum -a 256 -c - >/dev/null 2>&1; }
if ! matches "$apk"; then
  mkdir -p "$(dirname "$apk")"
  # Under another name until it is checked, as another run may be reading it.
  part="$apk.$$"
  trap 'rm -f "$part"' EXIT
  curl -fsSL --retry 3 -o "$part" \
    "https://github.com/zhanghai/MaterialFiles/releases/download/$version/app-release-universal.apk"
  matches "$part" || {
    echo "android-file-app.sh: the download is not Material Files $version" >&2
    exit 1
  }
  mv "$part" "$apk"
fi

adb() { "${ADB:-adb}" -s "$serial" "$@" </dev/null; }
# -g and the all-files access answer the questions the app asks when it opens.
adb install -r -g "$apk"
adb shell appops set --uid "$package" MANAGE_EXTERNAL_STORAGE allow
