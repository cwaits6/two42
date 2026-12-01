#!/usr/bin/env bash
# Installs the simulator build on a standard iPhone, or with --all on every
# screen shape, and runs the tab flow at the default and the largest
# accessibility text size. Screenshots land in OUT/screenshots; devices.txt
# records the simulator each shape ran on.
# Usage: run-devices.sh [--all] APP OUT
set -euo pipefail

all=false
if [ "${1:-}" = --all ]; then
  all=true
  shift
fi
APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
mkdir -p "$2"
OUT="$(cd "$2" && pwd)"
HERE="$(cd "$(dirname "$0")" && pwd)"

runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')
echo "iOS runtime: $runtime" | tee "$OUT/devices.txt"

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
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool true
  done
  for key in KeyboardAutocorrection KeyboardPrediction KeyboardContinuousPathEnabled; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool false
  done
}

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
  udid=$(xcrun simctl create "ci-$slug" "$name" "$runtime")
  xcrun simctl boot "$udid"
  xcrun simctl bootstatus "$udid" -b >/dev/null
  quiet_keyboard "$udid"
  xcrun simctl install "$udid" "$APP"
  for size in large accessibility-extra-extra-extra-large; do
    label="$slug-$([ "$size" = large ] && echo default || echo largest-text)"
    "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" || failed=1
  done
  xcrun simctl shutdown "$udid" || true
  xcrun simctl delete "$udid" || true
done

exit "$failed"
