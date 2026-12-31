#!/usr/bin/env bash
# Checks when android-demo-app.sh reuses a saved APK and when it builds one,
# with stand-ins for the fingerprint tool, the bundle swap, Expo and Gradle,
# and the key a cache keeps the saved APK under.
# A swap that fails must end the script: the saved APK holds another
# checkout's JavaScript.
# Usage: android-demo-app.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

app="$tmp/app"
mkdir -p "$app/scripts" "$app/node_modules/.bin" "$tmp/bin"
cp "$HERE/android-demo-app.sh" "$app/scripts/"
printf '%s\n' '#!/usr/bin/env bash' 'echo "{\"hash\":\"${NATIVE:-abc}\"}"' >"$app/node_modules/.bin/fingerprint"
cat >"$app/scripts/android-swap-bundle.sh" <<'SWAP'
#!/usr/bin/env bash
case "$1" in
  --assets) echo "${IMAGES:-listed}"; exit 0 ;;
  --bundle)
    echo "bundler output"
    mkdir -p "$2/res"
    echo bundled >>"$BUNDLED"
    exit "${BUNDLE:-0}"
    ;;
esac
[ -d "$2/res" ] || exit 9
echo swapped >"$1"
exit "${SWAP:-0}"
SWAP
# "expo prebuild" makes a project whose Gradle wrapper builds the APK.
cat >"$tmp/bin/npx" <<'NPX'
#!/usr/bin/env bash
mkdir -p android/gradle/wrapper android/app/build/outputs/apk/release android/app/build/generated/res/react/release
echo 'distributionSha256Sum=0' >android/gradle/wrapper/gradle-wrapper.properties
echo key >android/app/debug.keystore
printf '%s\n' '#!/usr/bin/env bash' '[ -z "${GRADLE:-}" ] || exit "$GRADLE"' \
  'echo gradle >app/build/outputs/apk/release/app-release.apk' >android/gradlew
chmod +x android/gradlew
NPX
chmod +x "$app/node_modules/.bin/fingerprint" "$app/scripts/android-swap-bundle.sh" "$tmp/bin/npx"

# Runs the script: its status in $status. $tmp/bundled has a line for each
# time the JavaScript was bundled.
export BUNDLED="$tmp/bundled"
run() {
  rm -rf "$tmp/out" "$app/android"
  : >"$BUNDLED"
  again
}
# The same with what an earlier call left in OUT.
again() {
  status=0
  PATH="$tmp/bin:$PATH" ANDROID_HOME="$tmp" "$app/scripts/android-demo-app.sh" "$tmp/saved" "$tmp/out" >"$tmp/log" 2>&1 || status=$?
}
result() {
  echo "$status $(cat "$tmp/out/app-release.apk" 2>/dev/null || echo "no APK")" \
    "$(cut -d' ' -f1-2 "$tmp/out/build-path.txt" 2>/dev/null || echo "no path")" "$([ -f "$tmp/out/built" ] && echo built || echo "not built")"
}

GRADLE=1 run
check "a failed Gradle build fails and saves no APK" "1 0" "$status $(find "$tmp/saved" -name '*.apk' | wc -l | tr -d ' ')"
run
check "with nothing saved the APK is built" "0 gradle full native built" "$(result)"
run
check "a saved APK gets this checkout's JavaScript" "0 swapped bundle swap not built" "$(result)"
SWAP=3 run
check "other images than the saved APK's mean a build" "0 gradle full native built" "$(result)"
SWAP=1 run
check "a swap that fails fails the script and builds nothing" "1 no path not built" \
  "$status $(cat "$tmp/out/build-path.txt" 2>/dev/null || echo "no path") $([ -f "$tmp/out/built" ] && echo built || echo "not built")"
for file in assets.txt debug.keystore; do
  rm "$(find "$tmp/saved" -name "$file")"
  run
  check "a saved APK without its $file is not reused" "0 gradle full native built" "$(result)"
done

# What makes a saved APK another checkout's.
NATIVE=def run
check "other native code means a build" "0 gradle full native built" "$(result)"
IMAGES=other run
check "other images mean a build" "0 gradle full native built" "$(result)"
run
check "the APK saved before them is still reused" "0 swapped bundle swap not built" "$(result)"
IMAGES=other run
check "the APK saved for the other images is reused for them" "0 swapped bundle swap not built" "$(result)"

# key: what --key prints for a cache, its status in $status.
key() {
  rm -rf "$tmp/out"
  : >"$BUNDLED"
  status=0
  printed=$("$app/scripts/android-demo-app.sh" --key "$tmp/out" 2>"$tmp/log") || status=$?
}
recipe=$(sed -n 's/^recipe=//p' "$HERE/android-demo-app.sh")
key
first=$printed
check "the key is one line that names the recipe and the native code" "0 1 1" \
  "$status $(grep -cE "^android-app-$recipe-(x86_64|arm64-v8a)-abc-[0-9a-f]{16}\$" <<<"$printed" || true) $(grep -c '' <<<"$printed")"
key
check "the same checkout has the same key" "$first" "$printed"
NATIVE=def key
check "other native code has another key" yes "$([ "$printed" != "$first" ] && echo yes || echo no)"
IMAGES=other key
check "other images have another key" yes "$([ "$printed" != "$first" ] && echo yes || echo no)"
BUNDLE=1 key
check "a bundle that fails has no key" "1 " "$status $printed"

key
again
check "the APK is made from the bundle the key was read from" "0 swapped bundle swap not built, bundled once" \
  "$(result), bundled $(grep -c . "$BUNDLED" | sed 's/^1$/once/')"
again
check "a bundle is used once" "0 swapped bundle swap not built, bundled 2" "$(result), bundled $(grep -c . "$BUNDLED")"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
