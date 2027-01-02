#!/usr/bin/env bash
# npm run android:check -- [--small] [GROUP ...]: the pull request's Android emulator
# check on this Mac, the Android form of npm run ios:check. Builds the demo
# APK once per native fingerprint, as CI does, and after that only replaces
# its JavaScript (scripts/android-demo-app.sh). Then .maestro/run-android.sh
# makes a new Pixel 8 emulator, runs the tab flow and the named flow groups,
# each as its pull request runs, at the default text size in light mode, and
# deletes it. With no group named, the paths this branch changes against
# origin/main, committed or not, choose them, by the same table as a pull
# request. With --small, given first, the flows run on a small phone
# (360 x 640 dp) instead, and what it leaves is in build/android-check-small.
# It uses and changes no emulator made in Android Studio.
# One phone check runs at a time on a Mac, this one or npm run ios:check:
# ANDROID_CHECK_WAIT is how many seconds to wait in line for another to
# finish, 3600 when unset; 0 stops at once.
# Needs the Android SDK (ANDROID_HOME, ~/Library/Android/sdk when unset) with
# the system image run-android.sh --image names, and a JDK 17 (JAVA_HOME,
# Android Studio's when unset). Screenshots land in
# build/android-check/run/screenshots.
set -euo pipefail

cd "$(dirname "$0")/.."
started=$(date +%s)
step_started=$started
steps=
# Records how long the step just finished took.
step() {
  local now
  now=$(date +%s)
  steps="$steps$(printf '%-28s %d:%02d' "$1" $(((now - step_started) / 60)) $(((now - step_started) % 60)))
"
  step_started=$now
}

given=("$@")
phone=()
out=build/android-check
if [ "${1:-}" = --small ]; then
  phone=(--small)
  out=build/android-check-small
  shift
fi

groups=
if [ $# -gt 0 ]; then
  groups="$*"
  # Refuses an unknown group before anything is built.
  .maestro/run-android.sh --groups "$groups" --dry-run >/dev/null
fi

export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
needs() {
  echo "Android check needs $1. See \"Check it on the Android emulator before pushing\" in mobile/README.md." >&2
  exit 1
}
image=$(.maestro/run-android.sh --image)
if [ ! -x "$ANDROID_HOME/platform-tools/adb" ] || [ ! -x "$ANDROID_HOME/emulator/emulator" ] ||
  ! compgen -G "$ANDROID_HOME/build-tools/*/apksigner" >/dev/null; then
  needs "the Android SDK"
fi
# "17.0.6" and "21" both start with the major version.
java_major=$("$JAVA_HOME/bin/java" -version 2>&1 | sed -n 's/.* version "\([0-9]*\).*/\1/p' | head -n 1) || java_major=
[ "${java_major:-0}" -ge 17 ] || needs "a JDK 17"
[ -d "$ANDROID_HOME/${image//;//}" ] || needs "the emulator system image $image"

if [ -z "${ANDROID_CHECK_LOCKED:-}" ]; then
  ANDROID_CHECK_LOCKED=1 exec scripts/phone-check-turn.sh "${ANDROID_CHECK_WAIT:-3600}" bash scripts/android-local-check.sh ${given[@]+"${given[@]}"}
fi

# shellcheck source=mobile/scripts/stop-tree.sh
. scripts/stop-tree.sh

cache_root="${XDG_CACHE_HOME:-$HOME/.cache}"

# Keep in step with MAESTRO_VERSION and MAESTRO_SHA256 in .github/workflows/mobile.yml.
maestro_version=cli-2.13.0
maestro_sha256=ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff
maestro_home="$cache_root/two42-maestro/$maestro_version"
if [ ! -x "$maestro_home/maestro/bin/maestro" ]; then
  mkdir -p "$maestro_home"
  curl -fsSL -o "$maestro_home/maestro.zip" \
    "https://github.com/mobile-dev-inc/maestro/releases/download/$maestro_version/maestro.zip"
  echo "$maestro_sha256  $maestro_home/maestro.zip" | shasum -a 256 -c -
  unzip -q -o "$maestro_home/maestro.zip" -d "$maestro_home"
fi
export PATH="$maestro_home/maestro/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_DRIVER_STARTUP_TIMEOUT="${MAESTRO_DRIVER_STARTUP_TIMEOUT:-120000}"

# The same values as the workflow's android job: they are part of the
# fingerprint and compiled into the JavaScript. The Supabase values are never
# called in demo mode.
export EXPO_PUBLIC_DEMO_MODE=1
export EXPO_PUBLIC_NO_KEYCHAIN=1
export EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co
export EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=ci-placeholder
export EXPO_PUBLIC_API_URL=https://two42.io

[ -d node_modules ] || npm ci
step "npm ci"

rm -rf "$out"
mkdir -p "$out/app"
scripts/android-demo-app.sh "$cache_root/two42-android-check" "$out/app" <&0 &
wait_or_stop $!
path=$(cat "$out/app/build-path.txt")
step "$([ -f "$out/app/built" ] && echo "native build" || echo "bundle swap")"

if [ -n "$groups" ]; then
  selection=(--groups "$groups")
else
  # Paths from the repository root, as a pull request lists them: quotePath is
  # git's default, which this Mac's own settings may turn off.
  root=$(git rev-parse --show-toplevel)
  base=$(git -C "$root" merge-base origin/main HEAD)
  {
    git -c core.quotePath=true -C "$root" diff --name-only --no-renames "$base"
    git -c core.quotePath=true -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$out/changed-paths"
  {
    git -c core.quotePath=true -C "$root" diff --name-only --no-renames --diff-filter=A "$base"
    git -c core.quotePath=true -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$out/added-paths"
  echo "changed paths against origin/main:"
  sed 's/^/  /' "$out/changed-paths"
  selection=(--changed "$out/changed-paths" --added "$out/added-paths")
fi

failed=0
ANDROID_PREFIX=android-check .maestro/run-android.sh ${phone[@]+"${phone[@]}"} "${selection[@]}" "$out/app/app-release.apk" "$out/run" <&0 &
wait_or_stop $! || failed=1
step "emulator flows"

total=$(($(date +%s) - started))
echo
echo "build path: $path"
printf '%s' "$steps"
printf '%-28s %d:%02d\n' total $((total / 60)) $((total % 60))
sed -n '/^flows:/,$p' "$out/run/devices.txt" 2>/dev/null | grep -E '^flows:|^  |retrying|failed' || true
if [ "$failed" = 0 ]; then
  echo "result: passed"
else
  echo "result: failed; Maestro's output is in $out/run"
fi
echo "Screenshots: $out/run/screenshots"
exit "$failed"
