#!/usr/bin/env bash
# Installs the demo APK on a new Pixel 8 emulator (1080 x 2400 at 420 dpi) and
# runs the flows in this folder on it: the runs run-devices.sh makes on a pull
# request, each group as its "pr" and "largest" lines say, once, in light mode,
# at the default text size, or for a "largest" line the largest one. A run
# android-extra-runs.txt names is made again as it says there, as on a phone of
# the Small Phone's size.
# Screenshots land in OUT/screenshots; devices.txt records the emulator, the
# list of skipped steps and held groups, the flows chosen and the seconds each
# try took.
# The runs are run-devices.sh's own: this script asks it for its --dry-run
# list with the same selection and relabels each line for the Pixel 8, so a
# group, a path row or a role is written once, for both phones.
# - With --changed FILE [--added FILE], the groups a pull request's changed
#   paths call for.
# - With --groups "NAME ...", the tab flow and the named groups.
# - With neither, every group, as --groups all.
# - With --shard K/N, part K of N of those runs, cut so each part takes about
#   as long: by the seconds in android-minutes.txt, the longest run first, each
#   to the part with the least so far. Together the N parts make every run
#   once.
# With --parts N, it prints how many jobs those runs are worth: 1 when they
# come to 25 minutes or less, otherwise N, and never more than there are runs.
# Two things are left out: the Reduce Transparency run, which sets an iPhone
# setting, and every run of a group android-holds.txt holds. Holds are taken
# out before the runs are cut into parts, so a held group leaves no part short.
# android-holds.txt is the one list of what Android leaves out:
#   hold|GROUP|reason            the group does not run on Android
#   skip|FLOW.yaml|ID|reason     the flow's steps under "# android-skip: ID"
#                                run on the iPhone only
# Blank and # lines are skipped. Each reason is one sentence. tabs and setup
# cannot be held, a skip row needs its marker in the flow and a marker its
# row; any of those missing stops the run before the emulator starts. The list
# is printed first on every run.
# Before each try of a flow, the files in downloads/FLOW/, when there is such a
# folder, are put in the emulator's Downloads, where its file picker lists them.
# After a flow passes, checks/android/FLOW.sh, when there is one, is run with
# the emulator's serial and the time the flow started, as checks/FLOW.sh is on
# the iPhone, and with the run's KEY=VALUE pairs in its environment.
# A flow that runs steps/save-shared-file.yaml needs a file app, so
# android-file-app.sh installs one when such a flow is chosen, and the
# emulator's Downloads are emptied before each try of one.
# android-extra-runs.txt has the runs only Android makes, beside a run above:
#   LABEL|NEW|PHONE|TEXT   the run LABEL again, named NEW, on PHONE (pixel-8 or
#                          small-phone) at the text size TEXT (default or largest)
# Blank and # lines are skipped. A held group's extra runs are held with it.
# Before each try, a system box saying that a program isn't responding is
# closed with Wait: it covers the app, and stays when the app is started again.
# A change of phone can bring one up some seconds later, so the script then
# watches for one for ANDROID_SETTLE seconds, 20 unless set.
# small-phone is the same emulator drawn at Android Studio's Small Phone size,
# 720 x 1280 at 320 dpi, which is 360 x 640 dp.
# The emulator is this run's own: a hand-written Pixel 8 definition in
# OUT.avd, beside OUT so that it is never uploaded with the screenshots,
# named ANDROID_PREFIX-pixel-8 (ANDROID_PREFIX is ci unless set),
# started without a window and deleted when the run ends, passes, fails or is
# stopped. No emulator in ~/.android/avd is read, started or changed. One left
# by a killed run with the same prefix is stopped first.
# With --dry-run, it prints one line per flow run it would make (label, text
# size, flow, then each KEY=VALUE) and touches no SDK tool. With --holds, it
# checks and prints the list.
# Needs ANDROID_HOME with the emulator, platform-tools and the system image
# named below, and maestro on PATH.
# Usage: run-android.sh [--changed FILE [--added FILE] | --groups NAMES] [--shard K/N] APK OUT
#        run-android.sh [--changed FILE [--added FILE] | --groups NAMES] [--shard K/N] --dry-run
#        run-android.sh [--changed FILE [--added FILE] | --groups NAMES] --parts N
#        run-android.sh --holds
#        run-android.sh --image
set -euo pipefail

# The one system image level the flows run on. Keep in step with the README's
# sdkmanager line; the workflow and the local check ask for it with --image.
API=33
case "$(uname -m)" in
  arm64 | aarch64) ABI=arm64-v8a ;;
  *) ABI=x86_64 ;;
esac
IMAGE="system-images;android-$API;google_apis;$ABI"

selection=()
shard=
parts=
dry_run=false
holds_only=false
while [ $# -gt 0 ]; do
  case "$1" in
    --changed | --added | --groups) selection+=("$1" "$2"); shift 2 ;;
    --shard) shard=$2; shift 2 ;;
    --parts) parts=$2; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    --holds) holds_only=true; shift ;;
    --image) echo "$IMAGE"; exit 0 ;;
    *) break ;;
  esac
done
[ ${#selection[@]} -gt 0 ] || selection=(--groups all)
HERE="$(cd "$(dirname "$0")" && pwd)"
HOLDS="$HERE/android-holds.txt"
SECONDS_LIST="$HERE/android-minutes.txt"
EXTRA="$HERE/android-extra-runs.txt"
slug=pixel-8

fail() {
  echo "run-android.sh: $1" >&2
  exit 2
}

if [ -n "$shard" ]; then
  case "$shard" in
    [1-9]/[1-9]) ;;
    *) fail "--shard takes K/N, part K of N, such as 2/6" ;;
  esac
  [ "${shard%/*}" -le "${shard#*/}" ] || fail "--shard $shard: there is no part ${shard%/*} of ${shard#*/}"
fi
if [ -n "$parts" ]; then
  case "$parts" in
    [1-9]) ;;
    *) fail "--parts takes the number of parts to split into, 1 to 9" ;;
  esac
  [ -z "$shard" ] || fail "--parts and --shard can't be given together"
fi
[ -f "$SECONDS_LIST" ] || fail "$SECONDS_LIST is missing"

# "group label" for every run a group file names, then tabs and setup.
labels=$(awk -F'|' '
  FNR == 1 { name = FILENAME; sub(/.*\//, "", name); sub(/\.txt$/, "", name); sub(/^[0-9]+-/, "", name) }
  $1 == "pr" || $1 == "full" || $1 == "largest" { print name, $2 }' "$HERE"/groups/*.txt 2>/dev/null || true)
group_names=$(awk '!seen[$1]++ { print $1 }' <<<"$labels")

# Checks android-holds.txt and sets $held to the held groups.
held=
read_holds() {
  local kind a b c rest line=0 marker
  [ -f "$HOLDS" ] || fail "$HOLDS is missing"
  while IFS='|' read -r kind a b c rest || [ -n "$kind" ]; do
    line=$((line + 1))
    [ -n "${kind//[[:space:]]/}" ] || continue
    case "$kind" in \#*) continue ;; esac
    case "$kind" in
      hold)
        [ -z "$c$rest" ] || fail "android-holds.txt line $line: a hold line is hold|GROUP|reason"
        [ -n "${b//[[:space:]]/}" ] || fail "android-holds.txt line $line: the hold of $a gives no reason"
        case "$a" in
          tabs | setup) fail "android-holds.txt line $line: the $a group is never held" ;;
        esac
        grep -qxF -- "$a" <<<"$group_names" || fail "android-holds.txt line $line: no flow group is named $a"
        held="$held $a"
        ;;
      skip)
        [ -z "$rest" ] || fail "android-holds.txt line $line: a skip line is skip|FLOW.yaml|ID|reason"
        [ -n "${c//[[:space:]]/}" ] || fail "android-holds.txt line $line: the skip of $b in $a gives no reason"
        [ -f "$HERE/$a" ] || fail "android-holds.txt line $line: there is no flow $a"
        grep -qE "^[[:space:]]*# android-skip: $b\$" "$HERE/$a" ||
          fail "android-holds.txt line $line: $a has no \"# android-skip: $b\" line"
        ;;
      *) fail "android-holds.txt line $line is not a hold or skip line: $kind" ;;
    esac
  done <"$HOLDS"
  # A step a flow marks as skipped has to be on the list.
  while IFS=: read -r file marker; do
    [ -n "$file" ] || continue
    grep -qE "^skip\|$(basename "$file")\|$marker\|" "$HOLDS" ||
      fail "$(basename "$file") marks a step \"# android-skip: $marker\" that android-holds.txt does not list"
  done <<<"$(grep -HoE '^[[:space:]]*# android-skip: [A-Za-z0-9-]+$' "$HERE"/*.yaml 2>/dev/null |
    sed -E 's/:[[:space:]]*# android-skip: /:/' || true)"
  held=${held# }
}

# The list as the log and the pull request show it.
print_holds() {
  echo "Android leaves out (mobile/.maestro/android-holds.txt):"
  awk -F'|' '
    $1 == "hold" { print "- held group " $2 ": " $3; n++ }
    $1 == "skip" { print "- skipped step " $3 " in " $2 ": " $4; n++ }
    END { if (!n) print "- nothing" }' "$HOLDS"
  echo "- the Reduce Transparency run of the tabs flow: it sets an iPhone setting."
}

# Checks android-extra-runs.txt and sets $extra_runs to its lines.
extra_runs=
read_extra() {
  local label new phone text rest line=0 seen=" "
  [ -f "$EXTRA" ] || return 0
  while IFS='|' read -r label new phone text rest || [ -n "$label" ]; do
    line=$((line + 1))
    [ -n "${label//[[:space:]]/}" ] || continue
    case "$label" in \#*) continue ;; esac
    grep -q " $label\$" <<<"$labels" || fail "android-extra-runs.txt line $line: no flow group makes the run $label"
    [[ "$new" =~ ^[a-z0-9-]+$ ]] || fail "android-extra-runs.txt line $line: a line is LABEL|NEW|PHONE|TEXT"
    case "$phone|$text|$rest" in
      "pixel-8|default|" | "pixel-8|largest|" | "small-phone|default|" | "small-phone|largest|") ;;
      *) fail "android-extra-runs.txt line $line: the phone is pixel-8 or small-phone and the text default or largest" ;;
    esac
    case "$seen" in *" $phone-$new "*) fail "android-extra-runs.txt line $line: there is already a run $phone-$new" ;; esac
    if [ "$phone" = pixel-8 ] && grep -q " $new\$" <<<"$labels"; then
      fail "android-extra-runs.txt line $line: there is already a run $phone-$new"
    fi
    seen="$seen$phone-$new "
    extra_runs="$extra_runs$label $phone-$new $([ "$text" = default ] && echo large || echo largest)
"
  done <"$EXTRA"
}

read_holds
read_extra
if $holds_only; then
  print_holds
  exit 0
fi

# The group that makes the run with this iPhone label, or nothing for a flow
# no group names.
group_of() {
  case "$1" in
    iphone-standard-default) echo tabs ;;
    iphone-standard-default-setup) echo setup ;;
    iphone-standard-reduce-transparency) echo reduce-transparency ;;
    *) awk -v label="${1#iphone-standard-}" '$2 == label { print $1; exit }' <<<"$labels" ;;
  esac
}

# run-devices.sh's own runs for the selection, less the ones Android leaves
# out, relabelled. Its notes come on standard error and are passed on.
runs=
left_out=
list=$("$HERE/run-devices.sh" "${selection[@]}" --dry-run) || exit $?
while IFS= read -r line; do
  [ -n "$line" ] || continue
  label=${line%% *}
  group=$(group_of "$label")
  if [ "$group" = reduce-transparency ]; then
    continue
  fi
  # A flow no group names has no group to hold.
  if [ -n "$group" ]; then
    case " $held " in
      *" $group "*)
        left_out="$left_out$slug-${label#iphone-standard-}: not run, the $group group is held
"
        continue
        ;;
    esac
  fi
  runs="$runs$slug-${label#iphone-standard-}${line#"$label"}
"
  # The same flow and person, with the extra run's own name and text size.
  rest=${line#"$label" }
  while read -r from new size; do
    [ "$from" = "${label#iphone-standard-}" ] || continue
    runs="$runs$new $size ${rest#* }
"
  done <<<"$extra_runs"
done <<<"$list"

# Reads the runs with the seconds each takes in front: android-minutes.txt's,
# or 180 for a run it does not name.
timed_runs() {
  printf '%s' "$runs" | awk -F'|' '
    FNR == NR { if ($1 !~ /^#/ && $2 ~ /^[1-9][0-9]*$/) seconds[$1] = $2; next }
    { split($0, word, " "); sub(/^pixel-8-/, "", word[1]); print ((word[1] in seconds) ? seconds[word[1]] : 180) " " $0 }' "$SECONDS_LIST" -
}

if [ -n "$parts" ]; then
  timed_runs | awk -v n="$parts" '
    { total += $1 }
    END { print ((total <= 25 * 60) ? 1 : (NR < n ? NR : n)) }'
  exit 0
fi

if [ -n "$shard" ]; then
  runs=$(timed_runs | awk -v k="${shard%/*}" -v n="${shard#*/}" '
    { seconds[NR] = $1; sub(/^[0-9]+ /, ""); run[NR] = $0 }
    END {
      for (done = 0; done < NR; done++) {
        longest = 0
        for (i = 1; i <= NR; i++) if (!(i in part) && (!longest || seconds[i] > seconds[longest])) longest = i
        least = 1
        for (p = 2; p <= n; p++) if (load[p] + 0 < load[least] + 0) least = p
        part[longest] = least
        load[least] += seconds[longest]
      }
      for (i = 1; i <= NR; i++) if (part[i] == k) print run[i]
    }')
  runs="$runs${runs:+
}"
fi

if $dry_run; then
  printf '%s' "$runs"
  exit 0
fi

[ $# -eq 2 ] || fail "usage: run-android.sh [--changed FILE [--added FILE] | --groups NAMES] [--shard K/N] APK OUT"
[ -f "$1" ] || fail "there is no APK at $1"
APK="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"
OUT="$(cd "$2" && pwd)"
: "${ANDROID_HOME:?ANDROID_HOME names the Android SDK}"
adb="$ANDROID_HOME/platform-tools/adb"
emulator="$ANDROID_HOME/emulator/emulator"
sysdir="system-images/android-$API/google_apis/$ABI"
[ -x "$adb" ] || fail "no adb at $adb"
[ -x "$emulator" ] || fail "no emulator at $emulator"
[ -d "$ANDROID_HOME/$sysdir" ] || fail "the system image $IMAGE is not installed in $ANDROID_HOME"

print_holds | tee "$OUT/devices.txt"
if [ -n "$shard" ]; then
  echo "part $shard of the chosen flows: $(grep -c . <<<"$runs" || true) flow runs, about $(timed_runs | awk '{ total += $1 } END { print int(total / 60 + 0.5) }') minutes" | tee -a "$OUT/devices.txt"
fi
printf '%s' "$left_out" | tee -a "$OUT/devices.txt"
echo "flows:" | tee -a "$OUT/devices.txt"
printf '%s' "$runs" | sed 's/^/  /' | tee -a "$OUT/devices.txt"
if [ -z "$runs" ]; then
  echo "no flow run is left for this part" | tee -a "$OUT/devices.txt"
  exit 0
fi

avd="${ANDROID_PREFIX:-ci}-$slug"
export ANDROID_AVD_HOME="$OUT.avd"
serial=
emulator_pid=
flow_pid=

# Stops this run's emulator and deletes its definition.
cleanup() {
  # A second signal must not end the cleanup half-way.
  trap '' HUP INT TERM
  trap - EXIT
  [ -z "$flow_pid" ] || kill "$flow_pid" 2>/dev/null || true
  if [ -n "$serial" ]; then
    "$adb" -s "$serial" emu kill >/dev/null 2>&1 || true
  fi
  if [ -n "$emulator_pid" ]; then
    for _ in $(seq 1 30); do
      kill -0 "$emulator_pid" 2>/dev/null || break
      sleep 1
    done
    kill -9 "$emulator_pid" 2>/dev/null || true
    wait "$emulator_pid" 2>/dev/null || true
  fi
  rm -rf "$ANDROID_AVD_HOME"
}
trap 'status=$?; cleanup; exit "$status"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

"$adb" start-server >/dev/null 2>&1 || true
# An emulator a killed run with this prefix left behind, known by the name of
# its definition; any other emulator is somebody else's.
while read -r device _; do
  case "$device" in emulator-*) ;; *) continue ;; esac
  name=$("$adb" -s "$device" emu avd name 2>/dev/null | head -n 1 | tr -d '\r') || continue
  if [ "$name" = "$avd" ]; then
    echo "stopping $device, left by an earlier run"
    "$adb" -s "$device" emu kill >/dev/null 2>&1 || true
    for _ in $(seq 1 30); do
      grep -q "^${device}[[:space:]]" <<<"$("$adb" devices)" || break
      sleep 1
    done
  fi
done <<<"$("$adb" devices | tail -n +2)"

# The first free pair of ports: the console's, and adb's beside it.
port=
for candidate in $(seq 5580 2 5680); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$candidate") 2>/dev/null &&
    ! (exec 3<>"/dev/tcp/127.0.0.1/$((candidate + 1))") 2>/dev/null; then
    port=$candidate
    break
  fi
done
[ -n "$port" ] || fail "no free emulator port from 5580 to 5680"
serial="emulator-$port"

# A Pixel 8, written out so no tool's device list is needed: the SDK's
# avdmanager differs by version, and an SDK without the command-line tools has
# none.
rm -rf "$ANDROID_AVD_HOME"
mkdir -p "$ANDROID_AVD_HOME/$avd.avd"
cat >"$ANDROID_AVD_HOME/$avd.ini" <<INI
avd.ini.encoding=UTF-8
path=$ANDROID_AVD_HOME/$avd.avd
target=android-$API
INI
cat >"$ANDROID_AVD_HOME/$avd.avd/config.ini" <<INI
AvdId=$avd
PlayStore.enabled=false
abi.type=$ABI
avd.ini.displayname=$avd
avd.ini.encoding=UTF-8
disk.dataPartition.size=4G
fastboot.forceColdBoot=yes
hw.accelerometer=yes
hw.audioInput=no
hw.battery=yes
hw.camera.back=emulated
hw.camera.front=emulated
hw.cpu.arch=$([ "$ABI" = arm64-v8a ] && echo arm64 || echo x86_64)
hw.cpu.ncore=4
hw.dPad=no
hw.device.manufacturer=Google
hw.device.name=pixel_8
hw.gps=yes
hw.gpu.enabled=yes
hw.gpu.mode=$([ "$(uname -s)" = Darwin ] && echo auto || echo swiftshader_indirect)
hw.initialOrientation=Portrait
hw.keyboard=yes
hw.lcd.density=420
hw.lcd.height=2400
hw.lcd.width=1080
hw.mainKeys=no
hw.ramSize=4096
hw.sdCard=no
hw.sensors.orientation=yes
hw.sensors.proximity=yes
hw.trackBall=no
image.sysdir.1=$sysdir/
runtime.network.latency=none
runtime.network.speed=full
showDeviceFrame=no
skin.dynamic=no
skin.name=1080x2400
tag.display=Google APIs
tag.id=google_apis
vm.heapSize=384
INI

"$emulator" -avd "$avd" -port "$port" -no-window -no-audio -no-boot-anim -no-snapshot \
  >"$OUT/emulator.log" 2>&1 &
emulator_pid=$!

device() { "$adb" -s "$serial" shell "$@" </dev/null | tr -d '\r'; }

# A first boot takes a minute or two on a Mac and several on a shared runner.
booted=false
for _ in $(seq 1 300); do
  kill -0 "$emulator_pid" 2>/dev/null || break
  if [ "$(device getprop sys.boot_completed 2>/dev/null || true)" = 1 ]; then
    booted=true
    break
  fi
  sleep 3
done
if ! $booted; then
  echo "$slug: the emulator did not boot; see emulator.log" | tee -a "$OUT/devices.txt"
  tail -n 20 "$OUT/emulator.log" || true
  exit 1
fi

size=$(device wm size | sed -n 's/^Physical size: //p')
density=$(device wm density | sed -n 's/^Physical density: //p')
echo "$slug: Android $(device getprop ro.build.version.release) (API $(device getprop ro.build.version.sdk)), $size at $density dpi, $serial" |
  tee -a "$OUT/devices.txt"
if [ "$size" != 1080x2400 ] || [ "$density" != 420 ]; then
  echo "$slug: the emulator is not a Pixel 8's 1080x2400 at 420 dpi" | tee -a "$OUT/devices.txt"
  exit 1
fi

# Light mode, whatever the image starts with; each run sets its text size. The
# system's animations stay on: with them off the app behaves as it does under
# Reduce Motion, where a message takes no swipe.
device cmd uimode night no >/dev/null
if ! "$adb" -s "$serial" install -r "$APK" >"$OUT/install.log" 2>&1; then
  cat "$OUT/install.log"
  echo "$slug: the APK did not install" | tee -a "$OUT/devices.txt"
  exit 1
fi

saves_files() { grep -q 'file: steps/save-shared-file\.yaml' "$HERE/$1"; }
while read -r _ _ flow _; do
  if [ -n "$flow" ] && saves_files "$flow"; then
    if ! ADB="$adb" bash "$HERE/android-file-app.sh" "$serial" >"$OUT/install-file-app.log" 2>&1; then
      cat "$OUT/install-file-app.log"
      echo "$slug: the file app the flows save files with did not install" | tee -a "$OUT/devices.txt"
      exit 1
    fi
    break
  fi
done <<<"$runs"

# One flow, once: 15 minutes at most, as on the iPhone. When the driver stops
# answering, the CLI can report the error and never exit.
limit=900
phone=pixel-8
# Closes each system box saying that a program isn't responding, and names the
# program in devices.txt. One that stays open is left for the flow to fail on.
close_boxes() {
  local label=$1 name node bounds left top right bottom
  for _ in 1 2 3 4 5; do
    name=$(device dumpsys window windows | sed -n 's/.*Application Not Responding: \([^ }]*\).*/\1/p') || return 0
    name=${name%%$'\n'*}
    [ -n "$name" ] || return 0
    device uiautomator dump /sdcard/window.xml >/dev/null 2>&1 || true
    node=$(device cat /sdcard/window.xml 2>/dev/null | grep -o '<node[^>]*resource-id="android:id/aerr_wait"[^>]*>') || node=
    bounds=$(sed -n 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/p' <<<"${node%%$'\n'*}")
    device rm -f /sdcard/window.xml || true
    if [ -n "$bounds" ]; then
      read -r left top right bottom <<<"$bounds"
      echo "$label: closing the box that says $name isn't responding" | tee -a "$OUT/devices.txt"
      device input tap "$(((left + right) / 2))" "$(((top + bottom) / 2))" || true
    fi
    sleep 1
  done
  echo "$label: the box that says $name isn't responding may still be open" | tee -a "$OUT/devices.txt"
}
# Draws the emulator as the phone the run LABEL names.
use_phone() {
  local want=pixel-8 until
  case "$1" in small-phone-*) want=small-phone ;; esac
  [ "$want" != "$phone" ] || return 0
  phone=changing
  if [ "$want" = small-phone ]; then
    device wm size 720x1280 && device wm density 320 || return 1
    grep -qx 'Override size: 720x1280' <<<"$(device wm size)" || return 1
    grep -qx 'Override density: 320' <<<"$(device wm density)" || return 1
  else
    device wm size reset && device wm density reset || return 1
    ! grep -q '^Override' <<<"$(device wm size; device wm density)" || return 1
  fi
  phone=$want
  until=$(($(date +%s) + ${ANDROID_SETTLE:-20}))
  while [ "$(date +%s)" -lt "$until" ]; do
    close_boxes "$1"
    sleep 2
  done
}
run_once() {
  local label=$1 size=$2 flow=$3 status=0 started shots check files pair scale=1.0 extra=()
  shift 3
  # The largest size newer Android versions offer; this one takes it too.
  [ "$size" = large ] || scale=2.0
  # Said here, as the caller's `if` turns off `set -e` in this function.
  if ! use_phone "$label"; then
    echo "$label: could not set the size of the screen" | tee -a "$OUT/devices.txt"
    return 1
  fi
  if ! device settings put system font_scale "$scale"; then
    echo "$label: could not set the text size" | tee -a "$OUT/devices.txt"
    return 1
  fi
  close_boxes "$label"
  for pair in "$@"; do extra+=(-e "$pair"); done
  if saves_files "$flow"; then device rm -rf '/sdcard/Download/*'; fi
  files="$HERE/downloads/$(basename "$flow" .yaml)"
  if [ -d "$files" ] && ! "$adb" -s "$serial" push "$files/." /sdcard/Download/ </dev/null >/dev/null; then
    echo "$label: could not put the flow's files in Downloads" | tee -a "$OUT/devices.txt"
    return 1
  fi
  started=$(date +%s)
  # In the background and waited for, so a signal to this script is acted on
  # at once and not when the flow ends.
  perl -e "alarm $limit; exec @ARGV or die \"cannot run \$ARGV[0]: \$!\\n\"" \
    maestro --device "$serial" test --test-output-dir "$OUT/maestro-$label" -e SHOT="$label" \
    ${extra[@]+"${extra[@]}"} "$HERE/$flow" </dev/null &
  flow_pid=$!
  wait "$flow_pid" || status=$?
  flow_pid=
  if [ "$status" -ne 0 ]; then
    echo "$label: flow failed or ran past ${limit}s (status $status)" | tee -a "$OUT/devices.txt"
    # The driver on the emulator outlives a killed CLI.
    device am force-stop dev.mobile.maestro.test >/dev/null 2>&1 || true
    device am force-stop dev.mobile.maestro >/dev/null 2>&1 || true
  fi
  shots=$(find "$OUT/maestro-$label" -path '*/takeScreenshot/*.png' 2>/dev/null || true)
  if [ -n "$shots" ]; then
    while IFS= read -r shot; do cp "$shot" "$OUT/screenshots/"; done <<<"$shots"
  elif [ "$status" -eq 0 ]; then
    echo "$label: flow passed but left no screenshots" | tee -a "$OUT/devices.txt"
    status=1
  fi
  check="$HERE/checks/android/$(basename "$flow" .yaml).sh"
  if [ "$status" -eq 0 ] && [ -f "$check" ] && ! env ADB="$adb" "$@" bash "$check" "$serial" "$started"; then
    echo "$label: the flow passed but checks/android/$(basename "$check") failed" | tee -a "$OUT/devices.txt"
    status=1
  fi
  echo "$label: $(($(date +%s) - started)) seconds" | tee -a "$OUT/devices.txt"
  return "$status"
}

mkdir -p "$OUT/screenshots"
failed=0
# On descriptor 3, so a flow that reads its input cannot eat the list.
while read -r label size flow pairs <&3; do
  [ -n "$label" ] || continue
  # shellcheck disable=SC2086 # the pairs are KEY=VALUE words
  if ! run_once "$label" "$size" "$flow" $pairs; then
    # One more attempt, as on the iPhone: the driver on a shared runner stalls
    # now and then. The first attempt's Maestro output is kept.
    echo "$label: retrying" | tee -a "$OUT/devices.txt"
    rm -rf "$OUT/maestro-$label-first-try"
    mv "$OUT/maestro-$label" "$OUT/maestro-$label-first-try" 2>/dev/null || true
    # shellcheck disable=SC2086
    run_once "$label" "$size" "$flow" $pairs || failed=1
  fi
done 3<<<"$runs"

exit "$failed"
