#!/usr/bin/env bash
# Runs tabs.yaml once on a booted simulator at one text size and copies its
# screenshots to OUT/screenshots. Usage: run-flow.sh UDID LABEL SIZE OUT
# SIZE is a simctl content size: large is the default,
# accessibility-extra-extra-extra-large the largest.
set -euo pipefail

udid=$1 label=$2 size=$3 out=$4
flow="$(cd "$(dirname "$0")" && pwd)/tabs.yaml"
# A whole flow takes about three minutes once the driver is up, plus about two
# for its opening clearState launch, which reinstalls the app, and a sign-in
# retry. When the driver stops answering, the CLI can report the error and
# never exit.
limit=600

mkdir -p "$out/screenshots"
xcrun simctl ui "$udid" content_size "$size"
status=0
perl -e "alarm $limit; exec @ARGV or die \"cannot run \$ARGV[0]: \$!\\n\"" \
  maestro --device "$udid" test --test-output-dir "$out/maestro-$label" -e SHOT="$label" "$flow" || status=$?
if [ "$status" -ne 0 ]; then
  echo "$label: flow failed or ran past ${limit}s (status $status)" | tee -a "$out/devices.txt"
  # The XCTest driver outlives a killed CLI on the simulator.
  pkill -f "maestro-driver-ios" 2>/dev/null || true
fi
# Maestro keeps takeScreenshot output under the run's own output folder.
shots=$(find "$out/maestro-$label" -path '*/takeScreenshot/*.png' 2>/dev/null || true)
if [ -n "$shots" ]; then
  while IFS= read -r shot; do cp "$shot" "$out/screenshots/"; done <<<"$shots"
elif [ "$status" -eq 0 ]; then
  echo "$label: flow passed but left no screenshots" | tee -a "$out/devices.txt"
  status=1
fi
exit "$status"
