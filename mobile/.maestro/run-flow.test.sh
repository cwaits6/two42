#!/usr/bin/env bash
# Checks run-flow.sh's step that runs checks/FLOW.sh after a flow, with
# stand-ins for maestro, xcrun and pkill, so it needs no Mac and touches no
# simulator. Also checks, from run-devices.sh's dry run, that a change to what a
# check covers chooses the check's flow.
# Usage: run-flow.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

mkdir -p "$tmp/bin" "$tmp/maestro/checks"
cp "$HERE/run-flow.sh" "$tmp/maestro/"
# Leaves one screenshot where run-flow.sh looks for them and ends with
# MAESTRO_STATUS.
cat >"$tmp/bin/maestro" <<'MAESTRO'
#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  [ "$1" != --test-output-dir ] || dir=$2
  shift
done
mkdir -p "$dir/run/takeScreenshot"
: >"$dir/run/takeScreenshot/shot.png"
exit "${MAESTRO_STATUS:-0}"
MAESTRO
printf '%s\n' '#!/usr/bin/env bash' 'exit 0' >"$tmp/bin/xcrun"
cp "$tmp/bin/xcrun" "$tmp/bin/pkill"
chmod +x "$tmp/bin"/*

for flow in passes fails unchecked; do : >"$tmp/maestro/$flow.yaml"; done
# Each check records the simulator it was given, and the passing one the time.
printf '%s\n' 'echo "$1" >>"$CHECKED"' 'echo "$2" >"$CHECKED.since"' >"$tmp/maestro/checks/passes.sh"
printf '%s\n' 'echo "$1" >>"$CHECKED"' 'exit 1' >"$tmp/maestro/checks/fails.sh"

# Runs FLOW with the stand-ins: the exit status in $status, the output in
# $tmp/output, the simulators the checks were given in $tmp/checked.
run() {
  rm -rf "$tmp/out" "$tmp/checked"
  : >"$tmp/checked"
  status=0
  PATH="$tmp/bin:$PATH" CHECKED="$tmp/checked" "$tmp/maestro/run-flow.sh" SIM-1 label large "$tmp/out" "$1" \
    >"$tmp/output" 2>&1 || status=$?
}
check() {
  local title=$1 want=$2 got=$3
  if [ "$got" = "$want" ]; then
    echo "ok: $title"
  else
    echo "FAILED: $title (wanted '$want', got '$got')"
    failures=$((failures + 1))
  fi
}

before=$(date +%s)
run passes.yaml
since=$(cat "$tmp/checked.since")
check "a flow whose check passes passes" 0 "$status"
check "the check is given the simulator" SIM-1 "$(cat "$tmp/checked")"
check "the check is given when the flow started" yes \
  "$([ "$since" -ge "$before" ] && [ "$since" -le "$(date +%s)" ] && echo yes || echo no)"

run fails.yaml
check "a flow whose check fails fails" 1 "$status"
check "the check ran" SIM-1 "$(cat "$tmp/checked")"
check "the failed check is named in the output" 1 "$(grep -cF 'label: the flow passed but fails.sh failed' "$tmp/output" || true)"
check "the failed check is named in devices.txt" 1 \
  "$(grep -cF 'label: the flow passed but fails.sh failed' "$tmp/out/devices.txt" || true)"

run unchecked.yaml
check "a flow with no check passes" 0 "$status"
check "no check runs for it" "" "$(cat "$tmp/checked")"

MAESTRO_STATUS=1 run passes.yaml
check "a failed flow fails" 1 "$status"
check "a failed flow's check does not run" "" "$(cat "$tmp/checked")"

# A check whose flow was renamed or removed would never run, and nothing
# would say so.
for file in "$HERE"/checks/*.sh; do
  [ -f "$file" ] || continue
  name=$(basename "$file" .sh)
  check "checks/$name.sh has the flow $name.yaml" yes "$([ -f "$HERE/$name.yaml" ] && echo yes || echo no)"
done
check "the contact-form flow has its check" yes "$([ -f "$HERE/checks/contact-form.sh" ] && echo yes || echo no)"

# What builds a saved contact runs the flow that saves one through the
# phone's own form, beside the Directory's.
chosen() {
  "$HERE/run-devices.sh" "$@" --dry-run 2>/dev/null
}
for file in contactFromPerson.ts saveContact.ts; do
  printf '%s\n' "mobile/src/screens/$file" >"$tmp/paths"
  check "$file runs the directory and contact-form flows" "$(chosen --groups "directory contact-form")" \
    "$(chosen --changed "$tmp/paths")"
done
printf '%s\n' mobile/.maestro/checks/contact-form.sh >"$tmp/paths"
check "the contact-form check runs the contact-form flow" "$(chosen --groups contact-form)" "$(chosen --changed "$tmp/paths")"
check "the contact-form group runs contact-form.yaml" 1 "$(chosen --groups contact-form | grep -c ' contact-form.yaml' || true)"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
