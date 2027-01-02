#!/usr/bin/env bash
# Checks what run-android.sh does with its emulator and its flows, with
# stand-ins for adb, emulator and maestro, so it needs no Android SDK and
# starts no emulator: what passes and fails a run, the one retry, that every
# run --dry-run lists is made with its own flow and role, that the log and
# devices.txt list what Android leaves out, and that no emulator or definition
# is left behind. Which flows it chooses is run-android.test.sh's.
# Usage: run-android-device.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap '[ ! -f "$tmp/emulator.pid" ] || kill "$(cat "$tmp/emulator.pid")" 2>/dev/null || true; rm -rf "$tmp"' EXIT
failures=0

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

cp -R "$HERE" "$tmp/maestro"
rm -rf "$tmp/maestro/checks/android"
mkdir -p "$tmp/maestro/checks/android" "$tmp/bin"
grep '^skip|' "$HERE/android-holds.txt" >"$tmp/maestro/android-holds.txt" || true

export ANDROID_HOME="$tmp/sdk"
image=$("$HERE/run-android.sh" --image)
mkdir -p "$ANDROID_HOME/platform-tools" "$ANDROID_HOME/emulator" "$ANDROID_HOME/${image//;//}"
: >"$tmp/app.apk"
export STAND_IN="$tmp"
# A change of phone is watched for a system box this long; the test that needs it sets it.
export ANDROID_SETTLE=0

# A phone that has booted, of the size SIZE and density DENSITY. "emu kill"
# ends the run's own emulator. $tmp/others lists emulators running before it,
# "serial name" a line; killing one takes it off the list.
: >"$tmp/others"
cat >"$ANDROID_HOME/platform-tools/adb" <<'ADB'
#!/usr/bin/env bash
other=$(grep "^$2 " "$STAND_IN/others" || true)
case "$*" in
  devices)
    echo "List of devices attached"
    sed 's/ .*/	device/' "$STAND_IN/others"
    ;;
  *"emu avd name"*) printf '%s\r\nOK\r\n' "${other#* }" ;;
  *"emu kill"*)
    if [ -n "$other" ]; then
      grep -vxF "$other" "$STAND_IN/others" >"$STAND_IN/others.left"
      mv "$STAND_IN/others.left" "$STAND_IN/others"
    else
      [ -z "${SLOW_KILL:-}" ] || { : >"$STAND_IN/killing"; sleep 2; }
      kill "$(cat "$STAND_IN/emulator.pid")"
    fi
    ;;
  *"getprop sys.boot_completed"*) echo 1 ;;
  *"wm size reset"*) rm -f "$STAND_IN/size" ;;
  *"wm density reset"*) rm -f "$STAND_IN/density" ;;
  *"wm size "*) [ -n "${NO_RESIZE:-}" ] || echo "Override size: ${!#}" >"$STAND_IN/size" ;;
  *"wm density "*)
    [ -z "${BOX_ON_RESIZE:-}" ] || : >"$STAND_IN/box"
    [ -z "${BOX_AFTER_RESIZE:-}" ] || : >"$STAND_IN/later"
    echo "Override density: ${!#}" >"$STAND_IN/density"
    ;;
  *"wm size") echo "Physical size: ${SIZE:-1080x2400}"; cat "$STAND_IN/size" 2>/dev/null || true ;;
  *"wm density") echo "Physical density: ${DENSITY:-420}"; cat "$STAND_IN/density" 2>/dev/null || true ;;
  *"dumpsys window windows"*)
    if [ -f "$STAND_IN/late" ]; then mv "$STAND_IN/late" "$STAND_IN/box"; elif [ -f "$STAND_IN/later" ]; then mv "$STAND_IN/later" "$STAND_IN/late"; fi
    echo "  Window #1 Window{1a2b u0 app.two42.mobile/app.two42.mobile.MainActivity}:"
    [ ! -f "$STAND_IN/box" ] || echo "  Window #2 Window{3c4d u0 Application Not Responding: system}:"
    ;;
  *"cat /sdcard/window.xml"*)
    [ ! -f "$STAND_IN/box" ] || echo '<hierarchy><node resource-id="android:id/aerr_close" bounds="[50,660][670,756]" /><node text="Wait" resource-id="android:id/aerr_wait" bounds="[50,756][670,852]" /></hierarchy>'
    ;;
  *"input tap "*)
    echo "${*: -2}" >>"$STAND_IN/taps"
    [ "${*: -2}" != "360 804" ] || [ -n "${BOX_STAYS:-}" ] || rm -f "$STAND_IN/box"
    ;;
  *"put system font_scale"*) echo "${!#}" >>"$STAND_IN/scales" ;;
  *" push "*) echo "$4 $5" >>"$STAND_IN/pushed"; exit "${PUSH_STATUS:-0}" ;;
  *" install "*) exit "${INSTALL_STATUS:-0}" ;;
esac
ADB
cat >"$ANDROID_HOME/emulator/emulator" <<'EMULATOR'
#!/usr/bin/env bash
echo $$ >"$STAND_IN/emulator.pid"
exec sleep 120
EMULATOR
# Ends with the next status in MAESTRO, and leaves a screenshot named for the
# run unless NO_SHOT is set. $tmp/tries has "FLOW KEY=VALUE..." for each call.
cat >"$tmp/bin/maestro" <<'MAESTRO'
#!/usr/bin/env bash
pairs= shot=
while [ $# -gt 0 ]; do
  case "$1" in
    --test-output-dir) dir=$2; shift ;;
    -e) pairs="$pairs $2"; case "$2" in SHOT=*) shot=${2#SHOT=} ;; esac; shift ;;
    *) flow=$1 ;;
  esac
  shift
done
echo "$(basename "$flow")$pairs" >>"$STAND_IN/tries"
echo "$(cat "$STAND_IN/size" "$STAND_IN/density" 2>/dev/null | sed 's/.*: //' | paste -sd @ -)" >>"$STAND_IN/screens"
if [ -z "${NO_SHOT:-}" ]; then
  mkdir -p "$dir/run/takeScreenshot"
  : >"$dir/run/takeScreenshot/$shot.png"
fi
[ -z "${HANG:-}" ] || exec sleep 60
[ ! -f "$STAND_IN/box" ] || { echo covered >>"$STAND_IN/covered"; exit 1; }
[ -z "${BOX_IN_TRY:-}" ] || [ "$(grep -c . "$STAND_IN/tries")" != "$BOX_IN_TRY" ] || : >"$STAND_IN/box"
set -- $MAESTRO
shift $(($(grep -c . "$STAND_IN/tries") - 1))
exit "$1"
MAESTRO
chmod +x "$ANDROID_HOME/platform-tools/adb" "$ANDROID_HOME/emulator/emulator" "$tmp/bin/maestro"
export PATH="$tmp/bin:$PATH"

# Stand-ins for the download of the file app and its SHA-256 check, which fails
# when SHA_STATUS is set and until there is a file.
printf '%s\n' '#!/usr/bin/env bash' 'while [ "$1" != -o ]; do shift; done' 'echo app >"$2"; echo x >>"$STAND_IN/downloads"' >"$tmp/bin/curl"
printf '%s\n' '#!/usr/bin/env bash' 'read -r _ file; [ -f "$file" ] && exit "${SHA_STATUS:-0}"; exit 1' >"$tmp/bin/shasum"
chmod +x "$tmp/bin/curl" "$tmp/bin/shasum"
export XDG_CACHE_HOME="$tmp/cache"

# Runs the tab flow and the groups in GROUPS_TOO with the stand-ins: the exit
# status in $status.
run() {
  rm -rf "$tmp/out" "$tmp/tries" "$tmp/scales" "$tmp/screens" "$tmp/size" "$tmp/density" "$tmp/emulator.pid" "$tmp/box" "$tmp/late" "$tmp/later" "$tmp/taps" "$tmp/covered"
  : >"$tmp/tries"
  status=0
  "$tmp/maestro/run-android.sh" --groups "tabs ${GROUPS_TOO:-}" "$tmp/app.apk" "$tmp/out" >"$tmp/output" 2>&1 || status=$?
}
tries() { grep -c . "$tmp/tries" || true; }
said() { grep -cF -- "$1" "$tmp/out/devices.txt" || true; }
clean() {
  local left=
  [ ! -e "$tmp/out.avd" ] || left="definition"
  ! kill -0 "$(cat "$tmp/emulator.pid")" 2>/dev/null || left="$left emulator"
  check "$1: no emulator and no definition is left" "" "$left"
}

MAESTRO="0" run
check "a flow that passes passes the run" "0 1" "$status $(tries)"
check "devices.txt has the seconds the flow took" 1 "$(grep -cE '^pixel-8-default: [0-9]+ seconds$' "$tmp/out/devices.txt" || true)"
check "its screenshot is kept" yes "$([ -f "$tmp/out/screenshots/pixel-8-default.png" ] && echo yes || echo no)"
clean "after a pass"

cp "$tmp/maestro/android-holds.txt" "$tmp/holds.txt"
echo 'hold|church-admin|A reason for the test.' >>"$tmp/maestro/android-holds.txt"
holds=$("$tmp/maestro/run-android.sh" --holds)
check "the list has the held group, with its reason" 1 "$(grep -cxF -- '- held group church-admin: A reason for the test.' <<<"$holds" || true)"
GROUPS_TOO=church-admin MAESTRO="0" run
check "a run with a held group makes the other runs" "0 1" "$status $(tries)"
# The lines of the list that a file lacks.
missing_from() { grep -vxFf "$1" <<<"$holds" || true; }
check "the log lists every skipped step and held group" "" "$(missing_from "$tmp/output")"
check "devices.txt lists every skipped step and held group" "" "$(missing_from "$tmp/out/devices.txt")"
mv "$tmp/holds.txt" "$tmp/maestro/android-holds.txt"

MAESTRO="1 0" run
check "a flow that passes on its second try passes the run" "0 2" "$status $(tries)"
check "the retry is named" 1 "$(said 'pixel-8-default: retrying')"

MAESTRO="1 1" run
check "a flow that fails twice fails the run" "1 2" "$status $(tries)"
check "the failed flow is named each time" 2 "$(said 'pixel-8-default: flow failed')"
check "a failed flow's screenshots are kept" yes "$([ -f "$tmp/out/screenshots/pixel-8-default.png" ] && echo yes || echo no)"
clean "after a failure"

MAESTRO="0 0" NO_SHOT=1 run
check "a flow that leaves no screenshots fails the run" "1 2" "$status $(said 'flow passed but left no screenshots')"

BOX_IN_TRY=1 MAESTRO="1 0" run
check "a system box that came up in the first try is closed before the second" "0 2 1" "$status $(tries) $(said "pixel-8-default: closing the box that says system isn't responding")"

# A run marked largest has the largest text size, and the run after it does not.
printf '%s\n' "largest|large-check|tabs.yaml|" "pr|after-large-check|tabs.yaml|" >"$tmp/maestro/groups/990-large-check.txt"
GROUPS_TOO=large-check MAESTRO="0 0 0" run
check "only a run marked largest has the largest text size" "0 1.0 2.0 1.0" "$status $(xargs <"$tmp/scales")"
rm "$tmp/maestro/groups/990-large-check.txt"

# A run on the small phone has that screen, and the runs beside it do not.
printf '%s\n' "pr|first|tabs.yaml|" "pr|second|tabs.yaml|" >"$tmp/maestro/groups/990-small-check.txt"
cp "$tmp/maestro/android-extra-runs.txt" "$tmp/extra.txt"
echo 'first|first|small-phone|default' >"$tmp/maestro/android-extra-runs.txt"
GROUPS_TOO=small-check MAESTRO="0 0 0 0" run
check "only a run on the small phone has its screen" "0 - - 720x1280@320 -" "$status $(sed 's/^$/-/' "$tmp/screens" | paste -sd ' ' -)"
GROUPS_TOO=small-check NO_RESIZE=1 MAESTRO="0 0 0" run
check "a screen that can't be set fails the run, its flow unstarted" "1 3 2" \
  "$status $(tries) $(said 'small-phone-first: could not set the size of the screen')"
# A box over the app, as the system shows when it stops answering.
closing="closing the box that says system isn't responding"
taps() { grep -c . "$tmp/taps" 2>/dev/null || true; }
GROUPS_TOO=small-check BOX_ON_RESIZE=1 MAESTRO="0 0 0 0" run
check "a system box a change of phone brings up is closed with Wait before the flow" "0 4 1 360 804" \
  "$status $(tries) $(said "small-phone-first: $closing") $(cat "$tmp/taps")"
# The box comes up at the second look after the change: the watch sees it, the one look before the flow does not.
GROUPS_TOO=small-check BOX_AFTER_RESIZE=1 ANDROID_SETTLE=6 MAESTRO="0 0 0 0" run
check "one that comes up some seconds after a change of phone is closed before the flow" "0 4 1" \
  "$status $(tries) $(said "small-phone-first: $closing")"
GROUPS_TOO=small-check BOX_ON_RESIZE=1 BOX_STAYS=1 MAESTRO="0 0 0 0" run
check "one that stays open fails the run and is named" "1 1" \
  "$status $([ "$(said "small-phone-first: the box that says system isn't responding may still be open")" -ge 2 ] && echo 1 || echo 0)"
mv "$tmp/extra.txt" "$tmp/maestro/android-extra-runs.txt"
rm "$tmp/maestro/groups/990-small-check.txt"

# The church admin group makes several runs of several flows, as two roles.
listed=$("$tmp/maestro/run-android.sh" --groups church-admin --dry-run 2>/dev/null |
  awk '{ line = $3 " SHOT=" $1; for (i = 4; i <= NF; i++) line = line " " $i; print line }')
check "the church admin group is five runs with the tab flow" 5 "$(grep -c . <<<"$listed" || true)"
GROUPS_TOO=church-admin MAESTRO="0 0 0 0 0" run
check "every listed run is made, with its own flow, name, role and account" "0 $listed" "$status $(cat "$tmp/tries")"
check "every run's screenshot is kept" "$(sed 's/.* SHOT=\([^ ]*\).*/\1.png/' <<<"$listed" | sort)" \
  "$(ls "$tmp/out/screenshots" | sort)"

GROUPS_TOO=church-admin MAESTRO="1 1 1 0 0 0 0" run
check "a flow that fails twice fails the run when later flows pass, one on its second try" 1 "$status"
check "each retry has the flow and role of its first try, and the other flows still run" \
  "$(awk 'NR <= 2 { print } { print }' <<<"$listed")" "$(cat "$tmp/tries")"
clean "after a failure among several flows"

SIZE=1080x2340 MAESTRO="0" run
check "another size of phone fails the run before any flow" "1 0" "$status $(tries)"
clean "after a wrong size"

DENSITY=480 MAESTRO="0" run
check "another density of phone fails the run before any flow" "1 0" "$status $(tries)"

printf '%s\n' 'emulator-5554 Pixel_8_API_33' 'emulator-5556 ci-pixel-8' >"$tmp/others"
MAESTRO="0" run
check "an emulator a killed run left is stopped, and a builder's own is not" "0 emulator-5554 Pixel_8_API_33" \
  "$status $(cat "$tmp/others")"
: >"$tmp/others"

INSTALL_STATUS=1 MAESTRO="0" run
check "an APK that does not install fails the run before any flow" "1 0" "$status $(tries)"

# A flow that saves a shared file needs the file app.
rm -rf "$tmp/downloads" "$XDG_CACHE_HOME"
downloads() { grep -c . "$tmp/downloads" 2>/dev/null || true; }
SHA_STATUS=1 GROUPS_TOO=event-messages MAESTRO="0 0" run
check "a file app that is not the pinned one stops the run before any flow" "1 0 1" \
  "$status $(tries) $(said 'the file app the flows save files with did not install')"
check "and is not kept" "" "$(find "$tmp/cache" -type f)"
clean "after a refused file app"
rm "$tmp/downloads"
GROUPS_TOO=event-messages MAESTRO="0 0" run
GROUPS_TOO=event-messages MAESTRO="0 0" run
check "the file app is downloaded once and kept" "0 2 1" "$status $(tries) $(downloads)"
rm "$tmp/downloads"
rm -r "$tmp/cache"
MAESTRO="0" run
check "a run with no flow that saves a file downloads none" "0 " "$status $(downloads)"

# shellcheck disable=SC2016 # the check's own variables
printf '%s\n' 'echo "$1 $2" >"$STAND_IN/checked"; exit "${CHECK_STATUS:-0}"' >"$tmp/maestro/checks/android/tabs.sh"
MAESTRO="0" run
check "a flow's check that passes passes the run" "0 1" "$status $(grep -cE '^emulator-[0-9]+ [0-9]+$' "$tmp/checked" || true)"
CHECK_STATUS=1 MAESTRO="0 0" run
check "a flow's check that fails fails the run" "1 2" "$status $(said 'the flow passed but checks/android/tabs.sh failed')"
rm "$tmp/maestro/checks/android/tabs.sh"

# shellcheck disable=SC2016 # the check's own variables
printf '%s\n' 'echo "${ROLE:-none}" >>"$STAND_IN/roles"' >"$tmp/maestro/checks/android/event-messages.sh"
GROUPS_TOO=event-messages MAESTRO="0 0 0" run
check "a flow's check is told its run's role" "0 leader" "$status $(paste -sd ' ' "$tmp/roles")"
rm "$tmp/maestro/checks/android/event-messages.sh"

mkdir -p "$tmp/maestro/downloads/tabs"
rm -f "$tmp/pushed"
MAESTRO="1 0" run
check "a flow's files are put in Downloads before each try" \
  "0 2 $tmp/maestro/downloads/tabs/. /sdcard/Download/" "$status $(grep -c . "$tmp/pushed") $(sort -u "$tmp/pushed")"
PUSH_STATUS=1 MAESTRO="0 0" run
check "a flow whose files can't be put there fails the run unstarted" "1 0" "$status $(tries)"
rm -r "$tmp/maestro/downloads/tabs"

rm -rf "$tmp/out" "$tmp/tries" "$tmp/emulator.pid"
: >"$tmp/tries"
HANG=1 SLOW_KILL=1 MAESTRO="0" "$tmp/maestro/run-android.sh" --groups tabs "$tmp/app.apk" "$tmp/out" >"$tmp/output" 2>&1 &
stopped=$!
for _ in $(seq 1 100); do
  [ ! -s "$tmp/tries" ] || break
  sleep 0.1
done
kill -TERM "$stopped"
for _ in $(seq 1 100); do
  [ ! -e "$tmp/killing" ] || break
  sleep 0.1
done
kill -TERM "$stopped"
status=0
wait "$stopped" || status=$?
check "a run told twice to stop ends with the signal's status" 143 "$status"
clean "after a second stop during the cleanup"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
