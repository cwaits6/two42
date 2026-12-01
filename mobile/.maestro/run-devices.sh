#!/usr/bin/env bash
# Installs the simulator build on each screen shape and runs the tab flow at
# the default and the largest accessibility text size. Screenshots land in
# $OUT; devices.txt records the simulator each shape ran on.
set -euo pipefail

APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2/screenshots"
OUT="$(cd "$2" && pwd)"
FLOW="$(cd "$(dirname "$0")" && pwd)/tabs.yaml"
# A whole flow takes about three minutes once the driver is up.
FLOW_LIMIT=600

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')
echo "iOS runtime: $runtime" | tee "$OUT/devices.txt"

# The newest device type whose name matches, among those the runtime supports.
pick() {
  xcrun simctl list runtimes -j | jq -r --arg rt "$runtime" --arg re "$1" \
    '.runtimes[] | select(.identifier == $rt) | [.supportedDeviceTypes[] | select(.name | test($re))] | sort_by(.name) | last | .name // empty'
}

declare -a shapes=(
  "iphone-standard|^iPhone 1[0-9]$|^iPhone 1[0-9]$"
  "ipad|^iPad Pro 13|^iPad Air 13"
)

failed=0
declare -a slugs=() names=()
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
  slugs+=("$slug")
  names+=("$name")
done

# A fresh simulator shows the keyboard's swipe-typing introduction the first
# time a field takes focus, and that swallows the text Maestro types.
quiet_keyboard() {
  local key
  for key in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool true
  done
  for key in KeyboardAutocorrection KeyboardPrediction KeyboardContinuousPathEnabled; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool false
  done
}

# Runs a command in its own process group and kills the whole group once
# FLOW_LIMIT seconds pass: when the Maestro driver fails mid-flow the CLI can
# report the error and never exit.
bounded() {
  local pid watchdog status=0
  set -m
  "$@" &
  pid=$!
  (sleep "$FLOW_LIMIT"; kill -TERM -- "-$pid"; sleep 15; kill -KILL -- "-$pid") 2>/dev/null &
  watchdog=$!
  set +m
  wait "$pid" || status=$?
  kill -- "-$watchdog" 2>/dev/null || true
  wait "$watchdog" 2>/dev/null || true
  return "$status"
}

start_sim() {
  xcrun simctl boot "$1"
  xcrun simctl bootstatus "$1" -b >/dev/null
}

# Simulators run one at a time: booting the next one alongside left the
# Maestro driver too little of the runner to start in time. A flow that fails
# or overruns is run once more on a freshly rebooted simulator, since the
# driver still sometimes misses its start or stops answering.
run_flow() {
  local udid=$1 label=$2 size=$3 attempt
  for attempt in 1 2; do
    xcrun simctl ui "$udid" content_size "$size"
    if bounded maestro --device "$udid" test --test-output-dir "$OUT/maestro-$label" -e SHOT="$label" "$FLOW"; then
      return 0
    fi
    echo "$label: attempt $attempt failed or ran past ${FLOW_LIMIT}s" | tee -a "$OUT/devices.txt"
    xcrun simctl shutdown "$udid" || true
    start_sim "$udid"
  done
  return 1
}

for i in "${!slugs[@]}"; do
  slug=${slugs[$i]}
  udid=$(xcrun simctl create "ci-$slug" "${names[$i]}" "$runtime")
  start_sim "$udid"
  quiet_keyboard "$udid"
  xcrun simctl install "$udid" "$APP"
  for size in large accessibility-extra-extra-extra-large; do
    label="$slug-$([ "$size" = large ] && echo default || echo largest-text)"
    if ! run_flow "$udid" "$label" "$size"; then
      echo "$label: flow failed" | tee -a "$OUT/devices.txt"
      failed=1
    fi
    # Maestro keeps takeScreenshot output under the run's own output folder.
    find "$OUT/maestro-$label" -path '*/takeScreenshot/*.png' -exec cp {} "$OUT/screenshots/" \;
  done
  xcrun simctl shutdown "$udid" || true
  xcrun simctl delete "$udid" || true
done

exit "$failed"
