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
  cp "$HERE/android-minutes.txt" "$tmp/$1/"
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

# The parts: together exactly the runs, each once and in the list's order.
# six_parts DIR ARG...: the runs of all six parts, each part's in $tmp/part-K.
six_parts() {
  local dir=$1 k
  shift
  rm -f "$tmp"/part-*
  for k in 1 2 3 4 5 6; do android "$dir" "$@" --shard "$k/6" >"$tmp/part-$k" & done
  wait
  cat "$tmp"/part-*
}
# Whether every line of standard input is a line of $1, in the same order.
in_order() { awk 'FNR == NR { at[$0] = NR; next } at[$0] <= last { bad = 1 } { last = at[$0] } END { print bad ? "no" : "yes" }' "$1" -; }
check "one part is every run" "$ALL" "$(android "$tmp/free" --groups all --shard 1/1)"
for file in "$HERE"/test-changes/*.txt; do
  name=$(basename "$file" .txt)
  check "$name: the six parts are its runs, each once" "$(android "$tmp/free" --changed "$file" | sort)" \
    "$(six_parts "$tmp/free" --changed "$file" | sort)"
done

# How far apart in seconds the parts six_parts made last are, by
# android-minutes.txt.
gap() {
  local k
  for k in 1 2 3 4 5 6; do
    awk -F'|' 'FNR == NR { if ($1 !~ /^#/) s[$1] = $2; next }
      { split($0, word, " "); sub(/^pixel-8-/, "", word[1]); total += (word[1] in s) ? s[word[1]] : 180 } END { print total + 0 }' "$HERE/android-minutes.txt" "$tmp/part-$k"
  done | sort -n | awk 'NR == 1 { least = $1 } { most = $1 } END { print most - least }'
}
android "$HERE" --groups all >"$tmp/all"
check "the six parts are every run, each once" "$(sort "$tmp/all")" "$(six_parts "$HERE" --groups all | sort)"
for k in 1 2 3 4 5 6; do
  check "part $k of 6 keeps the list's order" yes "$(in_order "$tmp/all" <"$tmp/part-$k")"
done
check "the six parts are within ten minutes of each other" yes "$([ "$(gap)" -le 600 ] && echo yes || echo no)"
check "every line of android-minutes.txt is LABEL|SECONDS, once" "" \
  "$(awk -F'|' '/^(#|$)/ { next } NF != 2 || $1 !~ /^[a-z0-9-]+$/ || $2 !~ /^[1-9][0-9]*$/ || seen[$1]++' "$HERE/android-minutes.txt")"

# The cut on four runs with known times: 400, 300, 200 and the 180 of a run
# the list does not name.
copy timed
rm "$tmp"/timed/groups/*.txt
printf '%s\n' 'pr|one|tabs.yaml|' 'pr|two|tabs.yaml|' 'pr|three|tabs.yaml|' >"$tmp/timed/groups/010-known.txt"
printf '%s\n' '# times' 'one|200' 'two|300' 'default|400' 'gone|900' >"$tmp/timed/android-minutes.txt"
labels() { awk '{ sub(/^pixel-8-/, "", $1); printf "%s ", $1 }'; }
check "the longest run goes first, each to the part with the least so far" "default three |one two " \
  "$(android "$tmp/timed" --groups known --shard 1/2 | labels)|$(android "$tmp/timed" --groups known --shard 2/2 | labels)"
# A held run of 350 changes nothing: taken out after the cut, it would leave
# "default one three" and "two".
cp -R "$tmp/timed" "$tmp/timed-held"
echo 'pr|four|tabs.yaml|' >"$tmp/timed-held/groups/020-big.txt"
echo 'four|350' >>"$tmp/timed-held/android-minutes.txt"
echo 'hold|big|Not yet.' >>"$tmp/timed-held/android-holds.txt"
check "a held group is taken out before the cut" "default three |one two " \
  "$(android "$tmp/timed-held" --groups "known big" --shard 1/2 | labels)|$(android "$tmp/timed-held" --groups "known big" --shard 2/2 | labels)"
check "a part with no run left is empty" "0 " \
  "$(android "$tmp/timed" --groups known --shard 5/5 >"$tmp/last"; echo "$?") $(cat "$tmp/last")"
for bad in 0/6 7/6 6 x/6 1/0 1/10; do
  check "--shard $bad is refused" 2 "$(android "$tmp/free" --groups all --shard "$bad" >/dev/null; echo $?)"
done

# How many jobs the runs are worth.
worth() { "$1/run-android.sh" --groups "$2" --parts "$3" 2>/dev/null; }
check "every group is worth all the parts" 6 "$(worth "$HERE" all 6)"
check "the tab flow alone is worth one" 1 "$(worth "$HERE" tabs 6)"
printf '%s\n' 'one|400' 'two|300' 'three|400' 'default|400' >"$tmp/timed/android-minutes.txt"
check "25 minutes of flows run in one job" 1 "$(worth "$tmp/timed" known 6)"
printf '%s\n' 'one|401' 'two|300' 'three|400' 'default|400' >"$tmp/timed/android-minutes.txt"
check "more than 25 minutes split, into no more jobs than there are runs" 4 "$(worth "$tmp/timed" known 6)"
check "more than 25 minutes split into the parts asked for" 3 "$(worth "$tmp/timed" known 3)"
for bad in 0 10 x; do
  check "--parts $bad is refused" 2 "$(worth "$HERE" all "$bad" >/dev/null; echo $?)"
done
check "--parts with --shard is refused" 2 "$(android "$tmp/free" --groups all --shard 1/6 --parts 6 >/dev/null; echo $?)"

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

# The runs only Android makes, beside the run they repeat.
copy extra
extra() { printf '%s\n' "$1" >"$tmp/extra/android-extra-runs.txt"; }
extra 'prayer-leader|prayer-small|small-phone|default
prayer-leader|prayer-large|pixel-8|largest'
as_leader="prayer.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test"
check "an extra run follows its run, on its own phone and text size" "pixel-8-default large tabs.yaml
pixel-8-prayer-leader large $as_leader
small-phone-prayer-small large $as_leader
pixel-8-prayer-large largest $as_leader" "$(android "$tmp/extra" --groups prayer)"
check "an extra run is made only with its run" "pixel-8-default large tabs.yaml" "$(android "$tmp/extra" --groups tabs)"
check "with extra runs, the six parts are the runs, each once" "$(android "$tmp/extra" --groups all | sort)" \
  "$(six_parts "$tmp/extra" --groups all | sort)"
echo 'hold|prayer|Not yet.' >>"$tmp/extra/android-holds.txt"
check "a held group's extra runs are held" "pixel-8-default large tabs.yaml" "$(android "$tmp/extra" --groups prayer)"
bad_extra() {
  extra "$2"
  check "$1" "$3" "$(refusal extra | sed -E 's/^android-extra-runs.txt line [0-9]+: //')"
}
bad_extra "an extra run of an unknown run is refused" 'nope|nope-small|small-phone|default' "no flow group makes the run nope"
bad_extra "an extra run on another phone is refused" 'prayer-leader|prayer-small|tablet|default' \
  "the phone is pixel-8 or small-phone and the text default or largest"
bad_extra "an extra run with no name is refused" 'prayer-leader||small-phone|default' "a line is LABEL|NEW|PHONE|TEXT"
bad_extra "an extra run named as another run is refused" 'prayer-leader|moderation|pixel-8|largest' "there is already a run pixel-8-moderation"
bad_extra "two extra runs of one name are refused" 'prayer-leader|twice|small-phone|default
prayer-leader|twice|small-phone|largest' "there is already a run small-phone-twice"
# walk FLOW: each run of FLOW as "PHONE TEXT MODE".
walk() {
  android "$HERE" --groups church-admin-largest-text | awk -v flow="$1" '$3 == flow {
    print ($1 ~ /^small-phone-/ ? "small-phone" : "pixel-8"), ($2 == "large" ? "default" : "largest"), ($1 ~ /-light/ ? "light" : "dark") }' | sort
}
both="pixel-8 default dark
pixel-8 largest dark
small-phone default dark
small-phone default light
small-phone largest dark"
for flow in church-admin-walk.yaml church-admin-walk-groups.yaml; do
  check "$flow runs on both phones, in dark and at the largest text, and in light on the small one" "$both" "$(walk "$flow")"
done

# A held group's runs are gone and every other run stays.
copy held
echo 'hold|prayer|Its page is not right on Android yet.' >>"$tmp/held/android-holds.txt"
check "a held group does not run" "$(grep -v ' prayer\.yaml ' <<<"$ALL")" "$(android "$tmp/held" --groups all)"
check "a held group does not run when named" "pixel-8-default large tabs.yaml" "$(android "$tmp/held" --groups prayer)"
check "a held group is listed with its reason" 1 \
  "$("$tmp/held/run-android.sh" --holds | grep -cxF -- '- held group prayer: Its page is not right on Android yet.' || true)"
check "with a group held, the six parts are the other runs, each once" "$(grep -v ' prayer\.yaml ' <<<"$ALL" | sort)" \
  "$(six_parts "$tmp/held" --groups all | sort)"
check "with a group held, the parts are still within ten minutes of each other" yes "$([ "$(gap)" -le 600 ] && echo yes || echo no)"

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
for path in mobile/.maestro/run-android.sh mobile/.maestro/android-holds.txt mobile/.maestro/android-minutes.txt \
  mobile/.maestro/run-android.test.sh .github/workflows/mobile-android-app.yml; do
  printf '%s\n' "$path" >"$tmp/paths"
  check "$path alone runs the tab flow only" "pixel-8-default large tabs.yaml" "$(android "$HERE" --changed "$tmp/paths")"
done

# A check whose flow was renamed or removed would never run.
for file in "$HERE"/checks/android/*.sh; do
  [ -f "$file" ] || continue
  name=$(basename "$file" .sh)
  check "checks/android/$name.sh has the flow $name.yaml" yes "$([ -f "$HERE/$name.yaml" ] && echo yes || echo no)"
done

# A file a flow saves is only proven by the check that opens it.
for flow in "$HERE"/*.yaml; do
  grep -q 'file: steps/save-shared-file\.yaml' "$flow" || continue
  name=$(basename "$flow" .yaml)
  check "$name.yaml saves a file, and its Android check opens it" yes \
    "$(grep -qs 'open-saved-file\.sh' "$HERE/checks/android/$name.sh" && echo yes || echo no)"
done

for folder in "$HERE"/downloads/*/; do
  name=$(basename "$folder")
  check "downloads/$name has the flow $name.yaml" yes "$([ -f "$HERE/$name.yaml" ] && echo yes || echo no)"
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
# job NAME [FILE]: that job's lines in the workflow, or in FILE.
job() { awk -v name="  $1:" '$0 == name { on = 1; print; next } on && /^  [a-z]/ { exit } on && !/^ *#/' "${2:-$workflow}"; }
# condition NAME: the job's if:, on one line.
condition() {
  job "$1" | awk '/^    if: >-$/ { on = 1; next } on && /^    [a-z]/ { exit } on' | tr -s ' \n' ' ' | sed 's/^ //; s/ $//'
}
check "the Android app is made for an app change on a pull request, nightly and by hand, never for a label, a push or TestFlight" \
  "!cancelled() && github.workflow == 'Mobile' && github.event.schedule != '41 */4 * * *' && !inputs.watch && (github.event.schedule != '17 6 * * *' || needs.nightly-due.outputs.due == 'true') && ( github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && github.event.action != 'labeled' && needs.app-changes.outputs.app == 'true'))" \
  "$(condition android-app)"
check "the flow jobs run only when the app was made" \
  "    if: \${{ !cancelled() && needs.android-app.result == 'success' }}" "$(job android | grep '^    if: ')"
check "a pull request has the parts counted for it and every other run has parts 1 to 6" \
  "        part: \${{ fromJSON(github.event_name == 'pull_request' && needs.app-changes.outputs.parts || '[1, 2, 3, 4, 5, 6]') }}" \
  "$(job android | grep '^ *part: ')"
check "each part is one of the count, or of six" \
  "      PART: \${{ matrix.part != 0 && format('--shard {0}/{1}', matrix.part, needs.app-changes.outputs.part_count || 6) || '' }}" \
  "$(job android | grep '^ *PART: ')"
check "the workflow counts a pull request's jobs with six at most" 1 \
  "$(job app-changes | grep -A1 -F 'run-android.sh --changed "$RUNNER_TEMP/changed-paths"' | grep -cF -- '--added "$RUNNER_TEMP/added-paths" --parts 6)' || true)"
# Without these outputs the matrix and PART fall back to six parts.
check "the parts and their count reach the flow jobs" \
  "parts: \${{ steps.parts.outputs.parts }} part_count: \${{ steps.parts.outputs.part_count }}" \
  "$(job app-changes | grep -E '^      part(s|_count): ' | xargs)"
# The step's own lines that turn the count into the matrix and the jobs' total.
to_parts=$(job app-changes | awk '/emulator jobs: / { on = 1; next } on; on && /part_count=/ { exit }')
for pair in "1 [0]" "2 [1,2]" "6 [1,2,3,4,5,6]"; do
  check "a count of ${pair%% *} makes the parts ${pair#* }" "parts=${pair#* } part_count=${pair%% *}" \
    "$(count=${pair%% *} GITHUB_OUTPUT=/dev/stdout bash -e -c "$to_parts" | xargs)"
done
check "a run that is not a pull request's runs every group" 1 \
  "$(job android | awk '/^          else$/ { on = 1 } on' | grep -cF '.maestro/run-android.sh --groups all $PART' || true)"
check "the screenshots are uploaded when a flow fails too" "        if: always()" \
  "$(job android | awk '/name: Upload screenshots$/ { getline; print }')"
check "the result check runs for a pull request unless it is known to change no app path" \
  "    if: \${{ !cancelled() && github.event_name == 'pull_request' && github.event.action != 'labeled' && needs.app-changes.outputs.app != 'false' }}" \
  "$(job android-result | grep '^    if: ')"
check "the result check waits for the app and the flow jobs" "    needs: [app-changes, android-app, android]" \
  "$(job android-result | grep '^    needs: ')"
check "the result check reads both results" "APP: \${{ needs.android-app.result }} FLOWS: \${{ needs.android.result }}" \
  "$(job android-result | grep -E '^ *(APP|FLOWS): ' | xargs)"
# The step itself, run with each pair of results the two jobs can have.
script=$(job android-result | awk '/^        run: \|$/ { on = 1; next } on')
for app in success failure cancelled skipped; do
  for flows in success failure cancelled skipped; do
    check "the result check after app $app, flows $flows" "$([ "$app $flows" = "success success" ] && echo passes || echo fails)" \
      "$(APP=$app FLOWS=$flows bash -e -c "$script" >/dev/null 2>&1 && echo passes || echo fails)"
  done
done

# One build for a run, and what is saved.
app_workflow="$HERE/../../.github/workflows/mobile-android-app.yml"
check "the app comes from the workflow that makes it once" "    uses: ./.github/workflows/mobile-android-app.yml" \
  "$(job android-app | grep '^    uses: ')"
check "the simulator reports leave the app job out by its name" 1 "$(job android-app | grep -c '^    name: Mobile Android emulator ' || true)"
check "a flow job builds nothing, installs no package and restores no cache" "" \
  "$(job android | grep -iE 'gradle|android-demo-app|android-swap-bundle|npm ci|actions/cache' || true)"
check "every flow job says how the app was made" 1 "$(job android | grep -c 'Build path: .*GITHUB_STEP_SUMMARY' || true)"
check "the app is made on a push to main that changes the phone app" \
  'push: branches: [main] paths: - "mobile/**" - ".github/workflows/mobile-android-app.yml"' \
  "$(awk '/^  push:$/ { on = 1 } on && /^$/ { exit } on' "$app_workflow" | tr -s ' \n' ' ' | sed 's/^ //; s/ $//')"
check "a push waits only for another push's app" \
  "      group: mobile-android-app-\${{ github.event_name == 'push' && github.ref || github.run_id }}" \
  "$(job app "$app_workflow" | grep '^ *group: ')"
check "a later push does not cancel the app being made" "      cancel-in-progress: false" \
  "$(job app "$app_workflow" | grep '^ *cancel-in-progress: ')"
check "a saved app is taken by its whole key only" "0 1" \
  "$(grep -c 'restore-keys' "$app_workflow" || true) $(grep -cF 'key: ${{ steps.key.outputs.key }}' "$app_workflow" || true)"
# app_step NAME: that step of the app workflow, without its comments.
app_step() {
  job app "$app_workflow" | awk -v name="      - name: $1" '$0 == name { on = 1; print; next } on && /^      - / { exit } on'
}
# app_line STEP KEY: what the step sets KEY to.
app_line() { app_step "$1" | sed -n "s/^ *$2: *//p"; }
restore="Restore the APK built from this native code"
check "the app is made except on a push that finds it saved" \
  "github.event_name != 'push' || steps.apk.outputs.cache-hit != 'true'" "$(app_line "Make the demo APK" if)"
check "an app Gradle built is saved, on main too, unless one is saved" \
  "steps.app.outputs.built == 'true' && steps.apk.outputs.cache-hit != 'true'" "$(app_line "Save the APK" if)"
check "those conditions read the restore step and the make step" "apk app" \
  "$(app_line "$restore" id) $(app_line "Make the demo APK" id)"
check "only a push looks for the saved app without fetching it" "\${{ github.event_name == 'push' }}" \
  "$(app_line "$restore" lookup-only)"
check "the app is saved under the key it was looked for by" "\${{ steps.apk.outputs.cache-primary-key }}" \
  "$(app_line "Save the APK" key)"
check "the folder restored" "\${{ runner.temp }}/android-app" "$(app_line "$restore" path)"
check "the folder saved is the folder restored" "$(app_line "$restore" path)" "$(app_line "Save the APK" path)"
# The step that names the saved app, run with a stand-in that prints a known key.
naming="Bundle the JavaScript and name the saved APK it needs"
mkdir -p "$tmp/name/scripts"
cat >"$tmp/name/scripts/android-demo-app.sh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >called
echo android-app-known
EOF
chmod +x "$tmp/name/scripts/android-demo-app.sh"
script=$(app_step "$naming" | awk '/^        run: \|$/ { on = 1; next } on')
(cd "$tmp/name" && RUNNER_TEMP="$tmp/name" GITHUB_OUTPUT="$tmp/name/output" bash -e -c "$script" >/dev/null) || true
check "the saved app is looked for by the key android-demo-app.sh prints" "key=android-app-known" \
  "$(cat "$tmp/name/output" 2>/dev/null || true)"
check "that key is made with the bundle the make step uses" "--key $tmp/name/android" "$(cat "$tmp/name/called" 2>/dev/null || true)"
check "the restore step reads the key from that step" key "$(app_line "$naming" id)"
# The step itself, run with a stand-in that builds or swaps.
mkdir -p "$tmp/make/scripts" "$tmp/make/android"
cat >"$tmp/make/scripts/android-demo-app.sh" <<'EOF'
#!/usr/bin/env bash
echo "$*" >called
echo made >"$2/build-path.txt"
rm -f "$2/built"
if $BUILDS; then : >"$2/built"; fi
EOF
chmod +x "$tmp/make/scripts/android-demo-app.sh"
script=$(app_step "Make the demo APK" | awk '/^        run: \|$/ { on = 1; next } on')
for builds in true false; do
  check "the make step says built=$builds when that is so" "built=$builds" \
    "$(cd "$tmp/make" && BUILDS=$builds RUNNER_TEMP="$tmp/make" GITHUB_STEP_SUMMARY=/dev/null GITHUB_OUTPUT=/dev/stdout bash -e -c "$script")"
done
check "the app is made from the folder restored and saved" "$(app_line "$restore" path | sed "s|\${{ runner.temp }}|$tmp/make|") $tmp/make/android" \
  "$(cat "$tmp/make/called")"
check "no workflow here saves a Gradle folder" "" "$(grep -E '\.gradle|key: gradle' "$workflow" "$app_workflow" || true)"
# saved_if STEP: the simulator job's condition for that step, on one line.
saved_if() {
  job simulator | awk -v name="      - name: $1" '$0 == name { on = 1; next } on && /^        uses:/ { exit } on' | tr -s ' \n' ' '
}
for step in "Save the CocoaPods cache" "Save the Xcode build cache"; do
  check "a pull request does not: $step" 1 "$(saved_if "$step" | grep -cF "if: >- github.event_name != 'pull_request' && " || true)"
done

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
