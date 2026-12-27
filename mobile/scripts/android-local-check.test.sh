#!/usr/bin/env bash
# Checks what npm run android:check and npm run ios:check do before they build
# anything: an unknown group, a missing tool and a turn someone else holds
# each stop them. Then what android:check runs, says and ends with after its
# build, and that stopping it stops the flows. Uses stand-ins for the Android SDK and the JDK and a lock
# file of its own, so it builds nothing and starts no device.
# Usage: android-local-check.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
holder=
trap '[ -z "$holder" ] || kill "$holder" "$(cat "$tmp/holding")" 2>/dev/null || true; rm -rf "$tmp"' EXIT
failures=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

# A copy, so a check that wrongly goes on finds stand-ins and not the build.
mkdir -p "$tmp/app/scripts" "$tmp/cache" "$tmp/app/node_modules"
cp -R "$HERE/../.maestro" "$tmp/app/.maestro"
cp "$HERE/android-local-check.sh" "$HERE/ios-local-check.sh" "$HERE/phone-check-turn.sh" "$HERE/stop-tree.sh" "$tmp/app/scripts/"
for file in scripts/android-demo-app.sh scripts/ios-swap-bundle.sh; do
  printf '%s\n' '#!/usr/bin/env bash' "echo built >>'$tmp/built'" 'exit 1' >"$tmp/app/$file"
  chmod +x "$tmp/app/$file"
done
version=$(sed -n 's/^maestro_version=//p' "$HERE/android-local-check.sh")
mkdir -p "$tmp/cache/two42-maestro/$version/maestro/bin"
printf '%s\n' '#!/usr/bin/env bash' >"$tmp/cache/two42-maestro/$version/maestro/bin/maestro"
chmod +x "$tmp/cache/two42-maestro/$version/maestro/bin/maestro"

image=$("$HERE/../.maestro/run-android.sh" --image)
# The SDK and JDK as the check needs them.
tools() {
  rm -rf "$tmp/sdk" "$tmp/jdk"
  mkdir -p "$tmp/sdk/platform-tools" "$tmp/sdk/emulator" "$tmp/sdk/build-tools/36.0.0" "$tmp/sdk/${image//;//}" "$tmp/jdk/bin"
  for tool in sdk/platform-tools/adb sdk/emulator/emulator sdk/build-tools/36.0.0/apksigner; do
    printf '%s\n' '#!/usr/bin/env bash' >"$tmp/$tool"
    chmod +x "$tmp/$tool"
  done
  printf '%s\n' '#!/usr/bin/env bash' 'echo "openjdk version \"${JAVA:-17.0.6}\" 2026-01-01" >&2' >"$tmp/jdk/bin/java"
  chmod +x "$tmp/jdk/bin/java"
}

# Runs a check script: its status in $status, its output, whose last line is the message, in $tmp/out.
run() {
  local script=$1
  shift
  rm -f "$tmp/built"
  status=0
  ANDROID_HOME="$tmp/sdk" JAVA_HOME="$tmp/jdk" XDG_CACHE_HOME="$tmp/cache" PHONE_CHECK_LOCK="$tmp/lockfile" \
    DEVELOPER_DIR="$tmp" "$tmp/app/scripts/$script" "$@" >"$tmp/out" 2>&1 || status=$?
}
built() { if [ -f "$tmp/built" ]; then echo built; else echo "not built"; fi; }
hold() {
  rm -f "$tmp/holding"
  PHONE_CHECK_LOCK="$tmp/lockfile" "$HERE/phone-check-turn.sh" 0 bash -c "echo \$\$ >'$tmp/holding'; exec sleep 60" &
  holder=$!
  for _ in $(seq 1 100); do
    [ -s "$tmp/holding" ] && return 0
    sleep 0.1
  done
  echo "the stand-in check never started" >&2
  exit 1
}
release() {
  kill "$holder" "$(cat "$tmp/holding")" 2>/dev/null || true
  wait "$holder" 2>/dev/null || true
  holder=
}
BUSY="Another phone check is running. Wait for it to finish, or set how long to wait in line."
needs() { echo "Android check needs $1. See \"Check it on the Android emulator before pushing\" in mobile/README.md."; }

tools
run android-local-check.sh tabs
check "with every tool and the turn free, the check goes on to the build" built "$(built)"

hold
# With the turn held, a check that refuses at once never waited for it.
run android-local-check.sh nope
check "android:check refuses an unknown group before its turn and any build" "2 not built" "$status $(built)"
ANDROID_CHECK_WAIT=0 run android-local-check.sh tabs
check "android:check that does not wait stops at once" "75 not built $BUSY" "$status $(built) $(tail -n 1 "$tmp/out")"
run ios-local-check.sh tabs
check "ios:check does not wait unless told to" "75 not built $BUSY" "$status $(built) $(tail -n 1 "$tmp/out")"
IOS_CHECK_WAIT=1 run ios-local-check.sh tabs
check "ios:check waits as long as it is told" \
  "75 not built Another phone check is still running after 1 minutes. Run this again when it finishes." "$status $(built) $(tail -n 1 "$tmp/out")"

missing() {
  run android-local-check.sh tabs
  check "$1" "1 not built $(needs "$2")" "$status $(built) $(tail -n 1 "$tmp/out")"
}
rm "$tmp/sdk/platform-tools/adb"
missing "no adb is named before the turn" "the Android SDK"
tools
rm "$tmp/sdk/emulator/emulator"
missing "no emulator is named before the turn" "the Android SDK"
tools
rm "$tmp/jdk/bin/java"
missing "no JDK is named before the turn" "a JDK 17"
tools
JAVA=11.0.2 missing "an old JDK is named before the turn" "a JDK 17"
rm -rf "${tmp:?}/sdk/${image//;//}"
missing "no system image is named before the turn" "the emulator system image $image"
release

# From here the stand-in build succeeds, and so do or do not the flows: the
# stand-in runner notes its arguments and ends with FLOWS, or waits to be
# stopped when FLOWS is "wait". Its other uses, before the build, are real.
tools
printf '%s\n' '#!/usr/bin/env bash' 'echo "a stand-in build" >"$2/build-path.txt"; : >"$2/app-release.apk"' \
  >"$tmp/app/scripts/android-demo-app.sh"
mv "$tmp/app/.maestro/run-android.sh" "$tmp/app/.maestro/real-run-android.sh"
cat >"$tmp/app/.maestro/run-android.sh" <<'RUNNER'
#!/usr/bin/env bash
case " $* " in *" --image "* | *" --dry-run "*) exec "$(dirname "$0")/real-run-android.sh" "$@" ;; esac
echo "$ANDROID_PREFIX $*" >"$STAND_IN/runner"
[ "$FLOWS" = wait ] || exit "$FLOWS"
trap 'sleep 1; echo cleaned >"$STAND_IN/cleaned"; exit 143' TERM
sleep 60 &
wait
RUNNER
chmod +x "$tmp/app/.maestro/run-android.sh"
export STAND_IN="$tmp"
git() { command git -C "$tmp/app" -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false "$@"; }
printf '%s\n' build node_modules >"$tmp/app/.gitignore"
git init -q
git add -A
git commit -qm base
git update-ref refs/remotes/origin/main HEAD
mkdir -p "$tmp/app/src"
: >"$tmp/app/src/added.ts"

out=build/android-check
FLOWS=0 run android-local-check.sh events people
check "the named groups are run, in the folder the check prints" \
  "android-check --groups events people $out/app/app-release.apk $out/run" "$(cat "$tmp/runner")"
check "flows that pass pass the check" "0 result: passed Screenshots: $out/run/screenshots" \
  "$status $(tail -n 2 "$tmp/out" | tr '\n' ' ' | sed 's/ $//')"
FLOWS=1 run android-local-check.sh events
check "flows that fail fail the check" "1 result: failed; Maestro's output is in $out/run Screenshots: $out/run/screenshots" \
  "$status $(tail -n 2 "$tmp/out" | tr '\n' ' ' | sed 's/ $//')"
FLOWS=0 run android-local-check.sh
check "with no group named, the changed paths choose" \
  "android-check --changed $out/changed-paths --added $out/added-paths $out/app/app-release.apk $out/run" "$(cat "$tmp/runner")"
check "a file not committed yet is a changed and an added path" "src/added.ts src/added.ts" \
  "$(cat "$tmp/app/$out/changed-paths") $(cat "$tmp/app/$out/added-paths")"

rm -f "$tmp/runner" "$tmp/cleaned"
FLOWS=wait ANDROID_HOME="$tmp/sdk" JAVA_HOME="$tmp/jdk" XDG_CACHE_HOME="$tmp/cache" PHONE_CHECK_LOCK="$tmp/other-lock" \
  "$tmp/app/scripts/android-local-check.sh" tabs >"$tmp/out" 2>&1 &
stopped=$!
for _ in $(seq 1 200); do
  [ ! -s "$tmp/runner" ] || break
  sleep 0.1
done
kill -TERM "$(pgrep -P "$stopped" -f '^bash scripts/android-local-check.sh')"
status=0
wait "$stopped" || status=$?
check "stopping the check itself, below its turn, stops the flows and waits for their cleanup" "143 cleaned" \
  "$status $(cat "$tmp/cleaned" 2>/dev/null || echo "not cleaned")"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
