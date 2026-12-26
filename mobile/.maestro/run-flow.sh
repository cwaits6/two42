#!/usr/bin/env bash
# Runs one flow once on a booted simulator at one text size and copies its
# screenshots to OUT/screenshots. Each KEY=VALUE after FLOW is passed to the flow.
# Usage: run-flow.sh UDID LABEL SIZE OUT [FLOW [KEY=VALUE...]]
# SIZE is a simctl content size: large is the default,
# accessibility-extra-extra-extra-large the largest. FLOW is a file beside
# this script, tabs.yaml unless given; LABEL names the run's output folder and
# its screenshots, so each flow run on a simulator needs its own.
set -euo pipefail

udid=$1 label=$2 size=$3 out=$4
flow="$(cd "$(dirname "$0")" && pwd)/${5:-tabs.yaml}"
extra=()
if [ $# -gt 5 ]; then
  for pair in "${@:6}"; do extra+=(-e "$pair"); done
fi
# A whole flow takes about three minutes once the driver is up, plus about two
# for its opening clearState launch, which reinstalls the app, and a sign-in
# retry. The leader's events flow takes over ten on a slow GitHub Mac. When the
# driver stops answering, the CLI can report the error and never exit.
limit=900

mkdir -p "$out/screenshots"
xcrun simctl ui "$udid" content_size "$size"
# A browser page opened by an earlier flow leaves SafariViewService suspended,
# and the driver then spends about a minute on each attempt to read its
# hierarchy, which uses up a step's whole timeout.
xcrun simctl terminate "$udid" com.apple.SafariViewService 2>/dev/null || true
status=0
started=$(date +%s)
perl -e "alarm $limit; exec @ARGV or die \"cannot run \$ARGV[0]: \$!\\n\"" \
  maestro --device "$udid" test --test-output-dir "$out/maestro-$label" -e SHOT="$label" ${extra[@]+"${extra[@]}"} "$flow" || status=$?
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
# What a flow leaves on the simulator outside the app, where Maestro cannot
# read it, is checked by checks/FLOW.sh, given the simulator and the time the
# flow started.
check="$(dirname "$flow")/checks/$(basename "$flow" .yaml).sh"
if [ "$status" -eq 0 ] && [ -f "$check" ] && ! bash "$check" "$udid" "$started"; then
  echo "$label: the flow passed but $(basename "$check") failed" | tee -a "$out/devices.txt"
  status=1
fi
exit "$status"
