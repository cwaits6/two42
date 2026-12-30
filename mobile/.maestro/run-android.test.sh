#!/usr/bin/env bash
# Checks which flow runs run-android.sh makes, from its --dry-run output, and
# what it accepts in android-holds.txt. Needs no emulator and no Android SDK.
# The Android runs must be run-devices.sh's own pull request runs: the same
# flows as the same people, for the same changed paths, less the groups the
# list holds and the Reduce Transparency run.
# Usage: run-android.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

# copy NAME: a copy of this folder to change, with nothing held or skipped.
copy() {
  rm -rf "${tmp:?}/$1"
  mkdir -p "$tmp/$1"
  cp -R "$HERE"/*.sh "$HERE"/*.yaml "$HERE/groups" "$HERE/paths" "$HERE/test-changes" "$tmp/$1/"
  # The copy's flows keep their markers, so it keeps their skip lines.
  grep '^skip|' "$HERE/android-holds.txt" >"$tmp/$1/android-holds.txt" || true
}
# The iPhone's runs for a selection, as the Pixel 8 would label them.
iphone() {
  local dir=$1
  shift
  "$dir/run-devices.sh" "$@" --dry-run 2>/dev/null | grep -v '^iphone-standard-reduce-transparency ' |
    sed 's/^iphone-standard-/pixel-8-/'
}
android() {
  local dir=$1
  shift
  "$dir/run-android.sh" "$@" --dry-run 2>/dev/null
}
# Whether the script, given the copy NAME, refuses its list: the message, or "accepted".
refusal() {
  local out
  if out=$("$tmp/$1/run-android.sh" --holds 2>&1); then echo accepted; else echo "${out#run-android.sh: }"; fi
}

copy free
ALL=$(android "$tmp/free" --groups all)
check "the list this folder ships is accepted" 0 "$("$HERE/run-android.sh" --holds >/dev/null 2>&1; echo $?)"

# The same runs as the iPhone, nothing held.
for file in "$HERE"/test-changes/*.txt; do
  name=$(basename "$file" .txt)
  check "$name: the iPhone's pull request runs" "$(iphone "$tmp/free" --changed "$file")" "$(android "$tmp/free" --changed "$file")"
done
check "every group: the iPhone's pull request runs" "$(iphone "$tmp/free" --groups all)" "$ALL"
check "no selection is every group" "$ALL" "$(android "$tmp/free")"
: >"$tmp/empty"
check "an empty list of changed paths is every group" "$ALL" "$(android "$tmp/free" --changed "$tmp/empty")"
printf '%s\n' mobile/src/screens/Prayer.tsx >"$tmp/paths"
printf '%s\n' mobile/src/screens/Prayer.tsx >"$tmp/added"
check "an added path counts as on the iPhone" "$(iphone "$tmp/free" --changed "$tmp/paths" --added "$tmp/added")" \
  "$(android "$tmp/free" --changed "$tmp/paths" --added "$tmp/added")"
parts=
for k in 1 2 3; do
  check "part $k of 3: the iPhone's part" "$(iphone "$tmp/free" --groups all --shard "$k/3")" \
    "$(android "$tmp/free" --groups all --shard "$k/3")"
  parts="$parts$(android "$tmp/free" --groups all --shard "$k/3")
"
done
check "the three parts are every run, each once" "$ALL" "$(printf '%s' "$parts")"

check "the church admin group runs three times as the church admin" 3 \
  "$(android "$tmp/free" --groups church-admin | grep -c '^pixel-8-church-admin-.* ROLE=admin EMAIL=admin@local.dev$' || true)"
check "the church admin group runs once as a leader" 1 \
  "$(android "$tmp/free" --groups church-admin | grep -c '^pixel-8-church-admin-.* ROLE=leader ' || true)"
check "the tab flow always runs" "pixel-8-default large tabs.yaml" "$(android "$tmp/free" --groups tabs)"
check "the setup group runs setup.yaml" 1 "$(android "$tmp/free" --groups setup | grep -c '^pixel-8-default-setup large setup.yaml$' || true)"

check "no Reduce Transparency run when every group runs" 0 "$(grep -c reduce-transparency <<<"$ALL" || true)"
check "no Reduce Transparency run when it is named" "pixel-8-default large tabs.yaml" \
  "$(android "$tmp/free" --groups reduce-transparency)"
check "only the runs marked largest are at another text size" "$(sed -n 's/^largest|\([^|]*\)|.*/pixel-8-\1/p' "$HERE"/groups/*.txt)" \
  "$(awk '$2 != "large" { print $1 }' <<<"$ALL")"
check "no run repeats a group in dark mode" 0 "$(grep -c -- '-dark ' <<<"$ALL" || true)"
check "an unknown group is refused" 2 "$(android "$tmp/free" --groups nope >/dev/null; echo $?)"

# A held group's runs are gone and every other run stays.
copy held
echo 'hold|prayer|Its page is not right on Android yet.' >>"$tmp/held/android-holds.txt"
check "a held group does not run" "$(grep -v ' prayer\.yaml ' <<<"$ALL")" "$(android "$tmp/held" --groups all)"
check "a held group does not run when named" "pixel-8-default large tabs.yaml" "$(android "$tmp/held" --groups prayer)"
check "a held group is listed with its reason" 1 \
  "$("$tmp/held/run-android.sh" --holds | grep -cxF -- '- held group prayer: Its page is not right on Android yet.' || true)"
parts=
for k in 1 2 3; do
  check "part $k of 3 with a group held: the iPhone's part less the group" \
    "$(iphone "$tmp/free" --groups all --shard "$k/3" | grep -v ' prayer\.yaml ' || true)" \
    "$(android "$tmp/held" --groups all --shard "$k/3")"
done

# What the list may hold.
bad() {
  copy bad
  printf '%s\n' "$2" >>"$tmp/bad/android-holds.txt"
  check "$1" "$3" "$(refusal bad | sed -E 's/^android-holds.txt line [0-9]+:? //')"
}
bad "a hold with no reason is refused" 'hold|prayer|' "the hold of prayer gives no reason"
bad "a hold with a blank reason is refused" 'hold|prayer|  ' "the hold of prayer gives no reason"
bad "a hold of an unknown group is refused" 'hold|nope|No such group.' "no flow group is named nope"
bad "the tabs group cannot be held" 'hold|tabs|It fails.' "the tabs group is never held"
bad "the setup group cannot be held" 'hold|setup|It fails.' "the setup group is never held"
bad "a skip with no reason is refused" 'skip|tabs.yaml|some-step|' "the skip of some-step in tabs.yaml gives no reason"
bad "a skip in an unknown flow is refused" 'skip|nope.yaml|some-step|No such flow.' "there is no flow nope.yaml"
bad "a skip with no marker in the flow is refused" 'skip|setup.yaml|no-such-step|Nothing is marked.' \
  'setup.yaml has no "# android-skip: no-such-step" line'
bad "any other line is refused" 'pause|prayer|Why not.' "is not a hold or skip line: pause"

copy marked
printf '%s\n' '# android-skip: unlisted-step' >>"$tmp/marked/setup.yaml"
check "a marked step the list does not name is refused" \
  'setup.yaml marks a step "# android-skip: unlisted-step" that android-holds.txt does not list' "$(refusal marked)"
printf '%s\n' 'skip|setup.yaml|unlisted-step|Android has no such step.' >>"$tmp/marked/android-holds.txt"
check "a marked step with its line is accepted" accepted "$(refusal marked)"
check "a skipped step is listed with its reason" 1 \
  "$("$tmp/marked/run-android.sh" --holds | grep -cxF -- '- skipped step unlisted-step in setup.yaml: Android has no such step.' || true)"

# A group added later runs on Android with no other change.
copy added
printf '%s\n' 'appId: app.two42.mobile' '---' '- takeScreenshot: ${SHOT}-1' >"$tmp/added/brand-new.yaml"
printf '%s\n' '# A group nobody has written yet.' 'pr|brand-new-leader|brand-new.yaml|leader' 'full|brand-new-member|brand-new.yaml|member' \
  >"$tmp/added/groups/900-brand-new.txt"
check "a new group file runs on Android" "pixel-8-brand-new-leader large brand-new.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test" \
  "$(android "$tmp/added" --groups all | grep brand-new)"
check "a new group can be held" 0 "$(echo 'hold|brand-new|Not yet.' >>"$tmp/added/android-holds.txt"
  android "$tmp/added" --groups all | grep -c brand-new || true)"

# A flow no group names runs too, with a group held and with none.
copy unnamed
printf '%s\n' 'appId: app.two42.mobile' '---' '- takeScreenshot: ${SHOT}-1' >"$tmp/unnamed/brand-new.yaml"
check "a flow no group names runs with nothing held" 1 "$(android "$tmp/unnamed" --groups all | grep -c ' brand-new\.yaml' || true)"
echo 'hold|prayer|Not yet.' >>"$tmp/unnamed/android-holds.txt"
check "a flow no group names runs with a group held" 1 "$(android "$tmp/unnamed" --groups all | grep -c ' brand-new\.yaml' || true)"

# A change to the Android runner or its list alone is not a change to a flow.
for path in mobile/.maestro/run-android.sh mobile/.maestro/android-holds.txt mobile/.maestro/run-android.test.sh; do
  printf '%s\n' "$path" >"$tmp/paths"
  check "$path alone runs the tab flow only" "pixel-8-default large tabs.yaml" "$(android "$HERE" --changed "$tmp/paths")"
done

# A check whose flow was renamed or removed would never run.
for file in "$HERE"/checks/android/*.sh; do
  [ -f "$file" ] || continue
  name=$(basename "$file" .sh)
  check "checks/android/$name.sh has the flow $name.yaml" yes "$([ -f "$HERE/$name.yaml" ] && echo yes || echo no)"
done

# One Maestro for the iPhone and the Android runs, in CI and on a Mac.
workflow="$HERE/../../.github/workflows/mobile.yml"
for pair in "VERSION version" "SHA256 sha256"; do
  read -r upper lower <<<"$pair"
  ci=$(sed -n "s/^ *MAESTRO_$upper: *//p" "$workflow" | sort -u)
  check "the workflow names one Maestro $lower" 1 "$(grep -c . <<<"$ci" || true)"
  for script in ios-local-check.sh android-local-check.sh; do
    check "$script has the workflow's Maestro $lower" "$ci" "$(sed -n "s/^maestro_$lower=//p" "$HERE/../scripts/$script")"
  done
done
# shellcheck disable=SC2016 # the variables are the text looked for
check "the workflow's Android job passes the changed and the added paths" 1 \
  "$(grep -cF '.maestro/run-android.sh --changed "$CHANGED" --added "$ADDED" $PART' "$workflow" || true)"
check "the Android job lists the paths as the simulator job does" 2 \
  "$(grep -cE 'git diff --name-only --no-renames "origin/\$BASE_REF\.\.\.HEAD" >"\$RUNNER_TEMP/(changed|all)-paths"' "$workflow" || true)"
# When the Android job starts, what it runs then, and what its result says.
# job NAME: that job's lines in the workflow.
job() { awk -v name="  $1:" '$0 == name { on = 1; print; next } on && /^  [a-z]/ { exit } on && !/^ *#/' "$workflow"; }
# condition NAME: the job's if:, on one line.
condition() {
  job "$1" | awk '/^    if: >-$/ { on = 1; next } on && /^    [a-z]/ { exit } on' | tr -s ' \n' ' ' | sed 's/^ //; s/ $//'
}
check "the Android job starts for an app change on a pull request, nightly and by hand, never for a label, a push or TestFlight" \
  "!cancelled() && github.workflow == 'Mobile' && github.event.schedule != '41 */4 * * *' && !inputs.watch && (github.event.schedule != '17 6 * * *' || needs.nightly-due.outputs.due == 'true') && ( github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && github.event.action != 'labeled' && needs.app-changes.outputs.app == 'true'))" \
  "$(condition android)"
check "a pull request has the simulator job's parts and every other run has parts 1 to 3" \
  "        part: \${{ fromJSON(github.event_name == 'pull_request' && needs.app-changes.outputs.parts || '[1, 2, 3]') }}" \
  "$(job android | grep '^ *part: ')"
check "each part is one of three" \
  "      PART: \${{ matrix.part != 0 && format('--shard {0}/3', matrix.part) || '' }}" "$(job android | grep '^ *PART: ')"
check "a run that is not a pull request's runs every group" 1 \
  "$(job android | awk '/^          else$/ { on = 1 } on' | grep -cF '.maestro/run-android.sh --groups all $PART' || true)"
check "the screenshots are uploaded when a flow fails too" "        if: always()" \
  "$(job android | awk '/name: Upload screenshots$/ { getline; print }')"
check "the result check runs for a pull request that ran the job" \
  "    if: \${{ !cancelled() && github.event_name == 'pull_request' && needs.android.result != 'skipped' }}" \
  "$(job android-result | grep '^    if: ')"
# The step itself, run with each result the job can have.
script=$(job android-result | awk '/^        run: \|$/ { on = 1; next } on')
for result in success failure cancelled; do
  check "the result check after $result" "$([ "$result" = success ] && echo passes || echo fails)" \
    "$(RESULT=$result bash -e -c "$script" >/dev/null 2>&1 && echo passes || echo fails)"
done
check "the result check reads the Android job's result" 1 "$(job android-result | grep -cF 'RESULT: ${{ needs.android.result }}' || true)"
check "the workflow's Android build recipe is the script's" \
  "$(sed -n 's/^recipe=//p' "$HERE/../scripts/android-demo-app.sh")" \
  "$(sed -n 's/^ *ANDROID_APP_RECIPE: *"\(.*\)"$/\1/p' "$workflow")"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
