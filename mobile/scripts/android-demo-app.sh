#!/usr/bin/env bash
# Makes the demo app for the Android emulator from this checkout: OUT/app-release.apk,
# a release build signed with the debug key, for this machine's emulator only.
# The app is built once per native fingerprint and kept in SAVED. When SAVED
# holds one for this checkout's fingerprint, it is copied and only its
# JavaScript is replaced (scripts/android-swap-bundle.sh); otherwise, or when
# this checkout's images are not the saved app's, the Android project is
# generated and Gradle builds it, for this machine's emulator architecture
# only. OUT/build-path.txt says which, on a line the caller can print again,
# and OUT/built exists when Gradle ran.
# The calling shell's EXPO_PUBLIC_* values are compiled in. Needs ANDROID_HOME,
# and a JDK 17 in JAVA_HOME.
# Usage: android-demo-app.sh SAVED OUT
set -euo pipefail

[ $# -eq 2 ] || {
  echo "usage: android-demo-app.sh SAVED OUT" >&2
  exit 2
}
mkdir -p "$1" "$2"
SAVED="$(cd "$1" && pwd)"
OUT="$(cd "$2" && pwd)"
cd "$(dirname "$0")/.."
: "${ANDROID_HOME:?ANDROID_HOME names the Android SDK}"

# Raise it when the Gradle arguments below change, so an APK built the old
# way is never reused. Keep in step with ANDROID_APP_RECIPE in
# .github/workflows/mobile.yml.
recipe=1
# The distribution the generated project's wrapper downloads, checked against
# this hash; the template names none. A new Gradle version needs its hash here.
# shellcheck disable=SC2034 # read by name below
gradle_sha256_9_4_1=2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb

case "$(uname -m)" in
  arm64 | aarch64) abi=arm64-v8a ;;
  *) abi=x86_64 ;;
esac
hash=$(node_modules/.bin/fingerprint fingerprint:generate --platform android | node -pe "JSON.parse(require('fs').readFileSync(0, 'utf8')).hash")
echo "native fingerprint: $hash"
saved="$SAVED/$recipe-$abi-$hash"

rm -f "$OUT/built" "$OUT/app-release.apk"
say() {
  echo "build path: $1"
  echo "$1" >"$OUT/build-path.txt"
}

if [ -f "$saved/app-release.apk" ] && [ -f "$saved/assets.txt" ] && [ -f "$saved/debug.keystore" ]; then
  cp "$saved/app-release.apk" "$saved/assets.txt" "$saved/debug.keystore" "$OUT/"
  status=0
  scripts/android-swap-bundle.sh "$OUT/app-release.apk" || status=$?
  if [ "$status" = 0 ]; then
    say "bundle swap (the saved APK matches this native fingerprint)"
    exit 0
  fi
  # 3 is the swap's "the images differ".
  [ "$status" = 3 ] || exit "$status"
  say "full native build (this change's images are not the saved APK's)"
else
  say "full native build (no APK is saved for this native fingerprint)"
fi

npx expo prebuild --platform android --clean
wrapper=android/gradle/wrapper/gradle-wrapper.properties
if ! grep -q '^distributionSha256Sum=' "$wrapper"; then
  version=$(sed -n 's/^distributionUrl=.*gradle-\(.*\)-bin\.zip$/\1/p' "$wrapper")
  name="gradle_sha256_${version//./_}"
  [ -n "${!name:-}" ] || {
    echo "android-demo-app.sh: no SHA-256 is recorded here for Gradle ${version:-of an unknown version}" >&2
    exit 1
  }
  echo "distributionSha256Sum=${!name}" >>"$wrapper"
fi
# No daemon, so no Gradle process outlives the build.
(cd android && ./gradlew assembleRelease --no-daemon --console=plain "-PreactNativeArchitectures=$abi") | tail -n 200

apk=android/app/build/outputs/apk/release/app-release.apk
res=android/app/build/generated/res/react/release
[ -f "$apk" ] || {
  echo "android-demo-app.sh: Gradle left no $apk" >&2
  exit 1
}
[ -d "$res" ] || {
  echo "android-demo-app.sh: Gradle left no $res, so the APK's images can't be listed" >&2
  exit 1
}
cp "$apk" "$OUT/app-release.apk"
cp android/app/debug.keystore "$OUT/debug.keystore"
scripts/android-swap-bundle.sh --assets "$res" >"$OUT/assets.txt"
# Written beside the final folder and then moved, so an interrupted copy is
# never taken for a saved APK.
rm -rf "$saved.partial"
mkdir -p "$saved.partial"
cp "$OUT/app-release.apk" "$OUT/assets.txt" "$OUT/debug.keystore" "$saved.partial/"
rm -rf "$saved"
mv "$saved.partial" "$saved"
: >"$OUT/built"
