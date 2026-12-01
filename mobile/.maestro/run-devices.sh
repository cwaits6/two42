#!/usr/bin/env bash
# Installs the simulator build on a standard iPhone, or with --all on every
# screen shape, and runs the tab flow at the default and the largest
# accessibility text size. Screenshots land in OUT/screenshots; devices.txt
# records the simulator each shape ran on.
# With --boot, it only creates and starts booting the first shape's simulator
# and records it in STATE, so a run given --prebooted STATE skips that boot;
# the first boot of a new simulator takes about ten minutes, which then
# overlaps the app build.
# Usage: run-devices.sh [--all] --boot STATE
#        run-devices.sh [--all] [--prebooted STATE] APP OUT
set -euo pipefail

all=false
boot=
prebooted=
while [ $# -gt 0 ]; do
  case "$1" in
    --all) all=true; shift ;;
    --boot) boot=$2; shift 2 ;;
    --prebooted) prebooted=$2; shift 2 ;;
    *) break ;;
  esac
done
HERE="$(cd "$(dirname "$0")" && pwd)"
APP_ID=app.two42.mobile
WARM_UP_SECONDS=150

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')

# The newest device type whose name matches, among those the runtime supports.
pick() {
  xcrun simctl list runtimes -j | jq -r --arg rt "$runtime" --arg re "$1" \
    '.runtimes[] | select(.identifier == $rt) | [.supportedDeviceTypes[] | select(.name | test($re))] | sort_by(.name) | last | .name // empty'
}

# slug|wanted device name|fallback. The widest iPhone stands in for a phone
# that unfolds wider than a Pro Max.
if $all; then
  shapes=(
    "iphone-se|^iPhone SE|^iPhone 1[0-9]e$"
    "iphone-standard|^iPhone 17$|^iPhone 1[0-9]$"
    "iphone-pro-max|Pro Max$|Pro Max$"
    "iphone-widest|^iPhone Air$|Plus$"
    "ipad|^iPad Pro 13|^iPad Air 13"
  )
else
  shapes=("iphone-standard|^iPhone 17$|^iPhone 1[0-9]$")
fi

# A fresh simulator shows the keyboard's swipe-typing introduction the first
# time a field takes focus, and that swallows the text Maestro types.
quiet_keyboard() {
  local key
  for key in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool true || return 1
  done
  for key in KeyboardAutocorrection KeyboardPrediction KeyboardContinuousPathEnabled; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool false || return 1
  done
}

# The first launch after an install takes about two minutes on the runner.
# Spending it here keeps it out of the first flow's time limit.
warm_up() {
  xcrun simctl launch "$1" "$APP_ID" >/dev/null || return 1
  sleep "$WARM_UP_SECONDS"
  xcrun simctl terminate "$1" "$APP_ID" || true
}

# One more attempt when a flow fails: the driver on a shared runner stalls now
# and then. The first attempt's Maestro output is kept beside the second's.
run_flow() {
  local udid=$1 label=$2 size=$3
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" && return 0
  echo "$label: retrying" | tee -a "$OUT/devices.txt"
  rm -rf "$OUT/maestro-$label-first-try"
  mv "$OUT/maestro-$label" "$OUT/maestro-$label-first-try" 2>/dev/null || true
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT"
}

if [ -n "$boot" ]; then
  IFS='|' read -r slug want fallback <<<"${shapes[0]}"
  name=$(pick "$want")
  [ -n "$name" ] || name=$(pick "$fallback")
  [ -n "$name" ] || exit 0
  udid=$(xcrun simctl create "ci-$slug" "$name" "$runtime")
  xcrun simctl boot "$udid"
  echo "$slug $udid" >"$boot"
  echo "$slug: booting $name"
  exit 0
fi

APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"
OUT="$(cd "$2" && pwd)"
echo "iOS runtime: $runtime" | tee "$OUT/devices.txt"

ready_slug=
ready_udid=
if [ -n "$prebooted" ] && [ -s "$prebooted" ]; then
  read -r ready_slug ready_udid <"$prebooted"
fi

# Simulators run one at a time: booting the next one alongside left the
# Maestro driver too little of the runner to start in time.
failed=0
for shape in "${shapes[@]}"; do
  IFS='|' read -r slug want fallback <<<"$shape"
  name=$(pick "$want")
  [ -n "$name" ] || name=$(pick "$fallback")
  if [ -z "$name" ]; then
    echo "$slug: no simulator matches on $runtime" | tee -a "$OUT/devices.txt"
    failed=1
    continue
  fi
  echo "$slug: $name" | tee -a "$OUT/devices.txt"
  udid=
  if [ "$slug" = "$ready_slug" ]; then
    udid=$ready_udid
  elif udid=$(xcrun simctl create "ci-$slug" "$name" "$runtime"); then
    xcrun simctl boot "$udid" || true
  fi
  # A shape whose simulator will not boot or take the app fails on its own;
  # the shapes after it still run.
  if [ -z "$udid" ] ||
    ! xcrun simctl bootstatus "$udid" -b >/dev/null ||
    ! quiet_keyboard "$udid" ||
    ! xcrun simctl install "$udid" "$APP"; then
    echo "$slug: simulator setup failed" | tee -a "$OUT/devices.txt"
    failed=1
  else
    warm_up "$udid" || echo "$slug: warm-up launch failed" | tee -a "$OUT/devices.txt"
    for size in large accessibility-extra-extra-extra-large; do
      label="$slug-$([ "$size" = large ] && echo default || echo largest-text)"
      run_flow "$udid" "$label" "$size" || failed=1
    done
  fi
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" || true
    xcrun simctl delete "$udid" || true
  fi
done

exit "$failed"
