#!/usr/bin/env bash
# Installs the simulator build on each screen shape and runs the tab flow at
# the default and the largest accessibility text size. Screenshots land in
# $OUT; devices.txt records the simulator each shape ran on.
set -euo pipefail

APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2/screenshots"
OUT="$(cd "$2" && pwd)"
FLOW="$(cd "$(dirname "$0")" && pwd)/tabs.yaml"

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')
echo "iOS runtime: $runtime" | tee "$OUT/devices.txt"

# The newest device type whose name matches, among those the runtime supports.
pick() {
  xcrun simctl list runtimes -j | jq -r --arg rt "$runtime" --arg re "$1" \
    '.runtimes[] | select(.identifier == $rt) | [.supportedDeviceTypes[] | select(.name | test($re))] | sort_by(.name) | last | .name // empty'
}

declare -a shapes=(
  "iphone-se|^iPhone SE|^iPhone 1[0-9]e$"
  "iphone-standard|^iPhone 1[0-9]$|^iPhone 1[0-9]$"
  "iphone-pro-max|Pro Max$|Pro Max$"
  "iphone-widest|^iPhone Air$|Plus$"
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

# Simulators run one at a time: booting the next one alongside left the
# Maestro driver too little of the runner to start in time. A flow that fails
# is run once more, since the driver still sometimes misses its start.
run_flow() {
  local udid=$1 label=$2 attempt
  for attempt in 1 2; do
    if maestro --device "$udid" test --test-output-dir "$OUT/maestro-$label" -e SHOT="$label" "$FLOW"; then
      return 0
    fi
    echo "$label: attempt $attempt failed" | tee -a "$OUT/devices.txt"
  done
  return 1
}

for i in "${!slugs[@]}"; do
  slug=${slugs[$i]}
  udid=$(xcrun simctl create "ci-$slug" "${names[$i]}" "$runtime")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null
  quiet_keyboard "$udid"
  xcrun simctl install "$udid" "$APP"
  for size in default accessibility-extra-extra-extra-large; do
    if [ "$size" = default ]; then xcrun simctl ui "$udid" content_size large; else xcrun simctl ui "$udid" content_size "$size"; fi
    label="$slug-$([ "$size" = default ] && echo default || echo largest-text)"
    if ! run_flow "$udid" "$label"; then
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
