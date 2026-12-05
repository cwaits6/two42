#!/usr/bin/env bash
# Installs the simulator build on a standard iPhone, or with --all on every
# screen shape, and runs the tab flow and then the first-time setup flow at
# the default and the largest accessibility text size. The standard iPhone
# also runs the roles flow as a leader and as the church admin, the directory
# flow as a member, the groups flow and the Serving and Supper club flow as a
# member, a leader and the church admin, the tab flow once more with Reduce
# Transparency on, and then, with the simulator in dark mode, the tab flow at
# the default text size and the roles flows again, and with --all the groups and
# Serving and Supper club flows too. Screenshots land in OUT/screenshots; devices.txt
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

# One more attempt when a flow fails: the driver on a shared runner stalls now
# and then. The first attempt's Maestro output is kept beside the second's.
run_flow() {
  local udid=$1 label=$2 size=$3
  shift 3
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" "$@" && return 0
  echo "$label: retrying" | tee -a "$OUT/devices.txt"
  rm -rf "$OUT/maestro-$label-first-try"
  mv "$OUT/maestro-$label" "$OUT/maestro-$label-first-try" 2>/dev/null || true
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" "$@"
}

# The roles flow as a leader and as the church admin. The suffix marks the
# labels of a run in another mode, such as -dark.
run_roles() {
  local status=0
  run_flow "$1" "$2-leader$3" large roles.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  run_flow "$1" "$2-church-admin$3" large roles.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# The groups flow: About, Edit About for the two who lead, Find a group and the
# Add or Request a group form, as a member, a leader and the church admin.
run_groups() {
  local status=0
  run_flow "$1" "$2-groups-member$3" large groups.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-groups-leader$3" large groups.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  run_flow "$1" "$2-groups-church-admin$3" large groups.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Serving and Supper club as the member, a leader and the church admin.
run_areas() {
  local status=0
  run_flow "$1" "$2-areas-member$3" large serving-supper.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-areas-leader$3" large serving-supper.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  run_flow "$1" "$2-areas-church-admin$3" large serving-supper.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# simctl has no switch for Reduce Transparency; this is the setting the
# Settings app writes. The flow's clean launch starts the app after it.
reduce_transparency() {
  xcrun simctl spawn "$1" defaults write com.apple.Accessibility EnhancedBackgroundContrastEnabled -bool "$2"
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
  # the shapes after it still run. A first boot takes about ten minutes, and a
  # stalled one never returns.
  if [ -z "$udid" ] ||
    ! perl -e 'alarm 900; exec @ARGV or die' xcrun simctl bootstatus "$udid" -b >/dev/null ||
    ! quiet_keyboard "$udid" ||
    ! xcrun simctl install "$udid" "$APP"; then
    echo "$slug: simulator setup failed" | tee -a "$OUT/devices.txt"
    failed=1
  else
    for size in large accessibility-extra-extra-extra-large; do
      label="$slug-$([ "$size" = large ] && echo default || echo largest-text)"
      run_flow "$udid" "$label" "$size" || failed=1
      run_flow "$udid" "$label-setup" "$size" setup.yaml || failed=1
    done
    if [ "$slug" = iphone-standard ]; then
      run_roles "$udid" "$slug" "" || failed=1
      run_flow "$udid" "$slug-directory" large directory.yaml || failed=1
      run_groups "$udid" "$slug" "" || failed=1
      run_areas "$udid" "$slug" "" || failed=1
      if reduce_transparency "$udid" true; then
        run_flow "$udid" "$slug-reduce-transparency" large || failed=1
        reduce_transparency "$udid" false || true
      else
        echo "$slug: Reduce Transparency could not be switched on" | tee -a "$OUT/devices.txt"
        failed=1
      fi
      # Last, so a failed switch back cannot darken the light runs.
      if xcrun simctl ui "$udid" appearance dark; then
        run_flow "$udid" "$slug-dark" large || failed=1
        run_roles "$udid" "$slug" -dark || failed=1
        # Weekly and by hand only: with them a pull request's run outgrows its time limit.
        if [ "$all" = true ]; then
          run_groups "$udid" "$slug" -dark || failed=1
          run_areas "$udid" "$slug" -dark || failed=1
        fi
        xcrun simctl ui "$udid" appearance light || true
      else
        echo "$slug: dark mode could not be switched on" | tee -a "$OUT/devices.txt"
        failed=1
      fi
    fi
  fi
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" || true
    xcrun simctl delete "$udid" || true
  fi
done

exit "$failed"
