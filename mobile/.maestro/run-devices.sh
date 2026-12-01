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
  "ipad-mini|^iPad mini|^iPad mini"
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

# A new simulator's first boot spends minutes migrating data, so the next
# shape boots while the flows run on the current one.
declare -a udids=()
start() {
  udids[$1]=$(xcrun simctl create "ci-${slugs[$1]}" "${names[$1]}" "$runtime")
  xcrun simctl boot "${udids[$1]}"
}

[ "${#slugs[@]}" -gt 0 ] && start 0
for i in "${!slugs[@]}"; do
  [ $((i + 1)) -lt "${#slugs[@]}" ] && start $((i + 1))
  slug=${slugs[$i]}
  udid=${udids[$i]}
  xcrun simctl bootstatus "$udid" -b >/dev/null
  xcrun simctl install "$udid" "$APP"
  for size in default accessibility-extra-extra-extra-large; do
    if [ "$size" = default ]; then xcrun simctl ui "$udid" content_size large; else xcrun simctl ui "$udid" content_size "$size"; fi
    label="$slug-$([ "$size" = default ] && echo default || echo largest-text)"
    if ! maestro --device "$udid" test --test-output-dir "$OUT/maestro-$label" -e SHOT="$label" "$FLOW"; then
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
