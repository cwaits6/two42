#!/usr/bin/env bash
# Checks sim-run-report.sh, sim-run-watch.sh, sim-run-gate.sh,
# sim-run-retry.sh and sim-run-nightly.sh against a
# stand-in gh that answers from made-up API replies and records every write
# instead of making it, so nothing reaches GitHub.
# Usage: sim-run.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

mkdir -p "$tmp/bin"
cat >"$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
# Answers from $FIX; records issue writes and API posts in $FIX/writes.
jqexpr=
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --jq ]; then
    j=$((i + 1))
    jqexpr=${!j}
  fi
done
answer() {
  # A NAME.fail file makes the call fail the way a rate limit or a 5xx does.
  [ ! -f "$FIX/$1.fail" ] || { echo "gh: HTTP 502 for $1" >&2; exit 1; }
  local f="$FIX/$1"
  [ -f "$f" ] || f="$FIX/${2:-missing}"
  [ -f "$f" ] || { echo "gh stand-in: no reply for $*" >&2; exit 1; }
  jq -r "${jqexpr:-.}" "$f"
}
case "$1 $2" in
  "issue list")
    case "$*" in
      *"--state closed"*) answer closed.json empty-list.json ;;
      *) answer issues.json ;;
    esac
    ;;
  "issue view") answer "issue-$3.json" ;;
  "issue create" | "issue comment" | "issue edit")
    { printf '%s' "$*" | tr '\n' ' '; echo; } >>"$FIX/writes"
    ;;
  "api -X")
    # post.fail refuses every write, or only those whose path holds its text.
    if [ -f "$FIX/post.fail" ] && { [ ! -s "$FIX/post.fail" ] || grep -qF -- "$4" "$FIX/post.fail"; }; then
      echo "gh: HTTP 403 for $4" >&2
      exit 1
    fi
    echo "$*" >>"$FIX/writes"
    ;;
  api*)
    case "$2" in
      */check-runs/*/annotations) id=${2%/annotations}; answer "annotations-${id##*/}.json" empty-list.json ;;
      */pulls\?state=open*) answer open-pulls.json empty-list.json ;;
      */actions/workflows/mobile.yml/runs*) answer mobile-runs.json ;;
      */actions/workflows/mobile-testflight.yml/runs*) answer testflight-runs.json empty-runs.json ;;
      */actions/runs/*/jobs) id=${2%/jobs}; answer "jobs-${id##*/}.json" ;;
      */actions/runs/*) answer "run-${2##*/}.json" ;;
      */branches/*) answer "branch-${2##*/}.json" ;;
      */commits/*/pulls) id=${2%/pulls}; answer "pulls-${id##*/}.json" empty-list.json ;;
      *) echo "gh stand-in: unknown endpoint $2" >&2; exit 1 ;;
    esac
    ;;
  *) echo "gh stand-in: unknown command $*" >&2; exit 1 ;;
esac
GH
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" GH_REPO=owner/repo ASSIGNEE=owner-login

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

# fresh NAME: an empty fixture folder for one case.
fresh() {
  export FIX="$tmp/$1"
  mkdir -p "$FIX"
  : >"$FIX/writes"
  echo '{"workflow_runs": []}' >"$FIX/empty-runs.json"
  echo '[]' >"$FIX/empty-list.json"
  echo '[]' >"$FIX/issues.json"
}
writes() { grep -c . "$FIX/writes" || true; }

# run JSON fields: id event status conclusion created [branch] [sha]
run_json() {
  jq -n --arg id "$1" --arg event "$2" --arg status "$3" --arg conclusion "$4" --arg created "$5" \
    --arg branch "${6:-main}" --arg sha "${7:-abc123def456}" '{
    id: ($id | tonumber), event: $event, status: $status,
    conclusion: (if $conclusion == "" then null else $conclusion end),
    created_at: $created, head_sha: $sha, head_branch: $branch,
    html_url: ("https://github.com/owner/repo/actions/runs/" + $id)}'
}
runs() { jq -s '{workflow_runs: .}' >"$FIX/mobile-runs.json"; }
# job NAME STATUS CONCLUSION RUNNER, one per line, into jobs-ID.json
jobs() {
  local id=$1
  shift
  local lines=()
  while [ $# -gt 0 ]; do
    lines+=("$(jq -n --arg n "$1" --arg s "$2" --arg c "$3" --arg r "$4" \
      '{name: $n, status: $s, conclusion: (if $c == "" then null else $c end), runner_name: (if $r == "" then null else $r end)}')")
    shift 4
  done
  if [ ${#lines[@]} -eq 0 ]; then
    echo '{"total_count": 0, "jobs": []}' >"$FIX/jobs-$id.json"
  else
    printf '%s\n' "${lines[@]}" | jq -s '{total_count: length, jobs: .}' >"$FIX/jobs-$id.json"
  fi
}
part() { echo "Mobile iOS screenshots on every screen shape, part $1 of $2"; }
# full_jobs RUN: jobs-RUN.json from lines "ID|NAME|CONCLUSION|RUNNER|LABEL|STEPS"
# on standard input, as the jobs API gives a finished run.
full_jobs() {
  jq -Rn '[inputs | split("|") | {id: (.[0] | tonumber), name: .[1], status: "completed", conclusion: .[2],
    runner_name: .[3], labels: [.[4]], steps: [range(0; .[5] | tonumber) | {name: "step"}]}]
    | {total_count: length, jobs: .}' >"$FIX/jobs-$1.json"
}
# annotation JOB MESSAGE: the one annotation on the job's check run.
annotation() { jq -n --arg m "$2" '[{annotation_level: "failure", message: $m}]' >"$FIX/annotations-$1.json"; }
NOT_ACQUIRED="The job was not acquired by Runner of type hosted even after multiple attempts"
SUPERSEDED="Canceling since a higher priority waiting request for mobile-Mobile-pull_request-refs/pull/9/merge-run exists"
# attempt RUN N: gives the run's reply its attempt number.
attempt() { jq --argjson n "$2" '. + {run_attempt: $n, name: "Mobile"}' "$FIX/run-$1.json" >"$FIX/run.tmp" && mv "$FIX/run.tmp" "$FIX/run-$1.json"; }
WATCH_JOB="Watch the iPhone simulator runs"

# --- sim-run-report.sh ---

fresh report-new
run_json 10 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-10.json"
jobs 10 "$(part 1 2)" completed success r1 "$(part 2 2)" completed timed_out r2 \
  "Mobile type check, lint, tests and bundle" completed failure r3
"$HERE/sim-run-report.sh" run 10 >/dev/null
check "a failed run with no open issue opens one" 1 "$(writes)"
check "the new issue is assigned to the owner" 1 "$(grep -c -- '--assignee owner-login' "$FIX/writes" || true)"
check "the new issue names the part that timed out" 1 "$(grep -c 'part 2 of 2: timed out' "$FIX/writes" || true)"
check "the new issue names the failed check" 1 "$(grep -c 'bundle: failure' "$FIX/writes" || true)"
check "the new issue leaves out the part that passed" 0 "$(grep -c 'part 1 of 2' "$FIX/writes" || true)"

fresh report-open
run_json 11 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-11.json"
jobs 11 "$(part 1 2)" completed cancelled r1
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"},
       {"number": 8, "title": "An iPhone simulator run failed or never started, older copy"}]' >"$FIX/issues.json"
echo '{"body": "first", "comments": [{"body": "x <!-- sim-run-report: run:9:failed -->"}]}' >"$FIX/issue-7.json"
"$HERE/sim-run-report.sh" run 11 >/dev/null
check "a cancelled run with an open issue adds one comment and no issue" \
  "issue comment 7 issue edit 7" "$(awk '{print $1, $2, $3}' "$FIX/writes" | tr '\n' ' ' | sed 's/ $//')"
check "the update keeps the owner assigned" 1 "$(grep -c -- '--add-assignee owner-login' "$FIX/writes" || true)"

fresh report-repeat
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"}]' >"$FIX/issues.json"
echo '{"body": "b", "comments": [{"body": "x <!-- sim-run-report: run:11:failed -->"}],
       "assignees": [{"login": "owner-login"}]}' >"$FIX/issue-7.json"
run_json 11 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-11.json"
jobs 11 "$(part 1 2)" completed failure r1
"$HERE/sim-run-report.sh" run 11 >/dev/null
check "a run the issue already reports is not filed again" 0 "$(writes)"
echo "body" | "$HERE/sim-run-report.sh" note run:11:no-mac >/dev/null
check "another finding about the same run is filed" 2 "$(writes)"

fresh report-unassigned
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"}]' >"$FIX/issues.json"
echo '{"body": "b", "comments": [{"body": "x <!-- sim-run-report: run:11:failed -->"}], "assignees": []}' >"$FIX/issue-7.json"
run_json 11 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-11.json"
jobs 11 "$(part 1 2)" completed failure r1
"$HERE/sim-run-report.sh" run 11 >/dev/null
check "a repeat on an unassigned issue only assigns it" "issue edit 7" "$(awk '{print $1, $2, $3}' "$FIX/writes")"

fresh report-closed
echo '[{"title": "An iPhone simulator run failed or never started", "body": "b",
        "comments": [{"body": "x <!-- sim-run-report: run:11:failed -->"}]}]' >"$FIX/closed.json"
echo "body" | "$HERE/sim-run-report.sh" note run:11:failed >/dev/null
check "a run a closed issue reports is not filed again" 0 "$(writes)"
echo "body" | "$HERE/sim-run-report.sh" note run:12:failed >/dev/null
check "a new failure after a close opens an issue" 1 "$(writes)"

fresh report-closed-and-open
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"}]' >"$FIX/issues.json"
echo '{"body": "a later failure", "comments": [], "assignees": [{"login": "owner-login"}]}' >"$FIX/issue-7.json"
echo '[{"title": "An iPhone simulator run failed or never started", "body": "b",
        "comments": [{"body": "x <!-- sim-run-report: run:11:failed -->"}]}]' >"$FIX/closed.json"
echo "body" | "$HERE/sim-run-report.sh" note run:11:failed >/dev/null
check "a run a closed issue reports is not filed on a newer open issue" 0 "$(writes)"

fresh report-dry
run_json 12 workflow_dispatch completed failure 2026-12-08T06:00:00Z >"$FIX/run-12.json"
jobs 12 "$(part 1 1)" completed failure r1
out=$(DRY_RUN=1 "$HERE/sim-run-report.sh" run 12)
check "a dry run writes nothing" 0 "$(writes)"
check "a dry run prints the issue it would open" 1 "$(grep -c '^would run: gh issue create' <<<"$out" || true)"

fresh report-never-started-only
run_json 13 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-13.json"
full_jobs 13 <<JOBS
131|$(part 1 2)|cancelled||macos-26|0
132|$(part 2 2)|success|r2|macos-26|9
JOBS
annotation 131 "$NOT_ACQUIRED"
"$HERE/sim-run-report.sh" run 13 >/dev/null
check "a run where only a never-started Mac job did not pass is left to the retry" 0 "$(writes)"

fresh report-never-started-and-failed
run_json 14 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-14.json"
full_jobs 14 <<JOBS
141|$(part 1 2)|cancelled||macos-26|0
142|$(part 2 2)|failure|r2|macos-26|9
JOBS
annotation 141 "$NOT_ACQUIRED"
"$HERE/sim-run-report.sh" run 14 >/dev/null
check "a real failure beside a never-started job is still reported" 1 "$(grep -c 'part 2 of 2: failure' "$FIX/writes" || true)"
check "the report leaves the never-started job to the retry" 0 "$(grep -c 'part 1 of 2' "$FIX/writes" || true)"

fresh report-android-only
run_json 15 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-15.json"
jobs 15 "$(part 1 2)" completed success r1 "$(part 2 2)" completed success r2 \
  "Mobile Android emulator app / Make the Android demo app" completed failure r3 \
  "Mobile Android emulator flows, part 2 of 6" completed failure r3
"$HERE/sim-run-report.sh" run 15 >/dev/null
check "a full run whose only failed jobs are the Android app and a part files nothing" 0 "$(writes)"

fresh report-android-and-iphone
run_json 16 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-16.json"
jobs 16 "$(part 1 2)" completed failure r1 "$(part 2 2)" completed success r2 \
  "Mobile Android emulator flows, part 2 of 6" completed failure r3 \
  "Mobile Android emulator flows, part 3 of 6" completed timed_out r4
"$HERE/sim-run-report.sh" run 16 >/dev/null
check "a failed iPhone part beside failed Android parts is reported" 1 "$(grep -c 'part 1 of 2: failure' "$FIX/writes" || true)"
check "the report names no Android part" 0 "$(grep -c 'Android' "$FIX/writes" || true)"

fresh report-retried-attempt
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"}]' >"$FIX/issues.json"
echo '{"body": "b", "comments": [{"body": "x <!-- sim-run-report: run:14:failed -->"}],
       "assignees": [{"login": "owner-login"}]}' >"$FIX/issue-7.json"
run_json 14 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-14.json"
attempt 14 2
full_jobs 14 <<JOBS
143|$(part 1 2)|timed_out|r1|macos-26|9
142|$(part 2 2)|failure|r2|macos-26|9
JOBS
"$HERE/sim-run-report.sh" run 14 >/dev/null
check "attempt 2 failure is reported after attempt 1 report exists" 1 "$(grep -c '^issue comment 7 .*part 1 of 2: timed out' "$FIX/writes" || true)"
check "the attempt 2 report carries its own key" 1 "$(grep -c 'sim-run-report: run:14:attempt-2:failed' "$FIX/writes" || true)"

fresh report-annotations-error
run_json 15 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-15.json"
full_jobs 15 <<JOBS
151|$(part 1 1)|cancelled||macos-26|0
JOBS
touch "$FIX/annotations-151.json.fail"
"$HERE/sim-run-report.sh" run 15 >/dev/null 2>&1
check "a failed annotation lookup reports the cancelled job as before" 1 "$(grep -c 'part 1 of 1: cancelled' "$FIX/writes" || true)"

# --- sim-run-retry.sh ---

fresh retry-first
run_json 200 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-200.json"
attempt 200 1
full_jobs 200 <<JOBS
2001|$(part 1 2)|cancelled||macos-26|0
2002|$(part 2 2)|success|r2|macos-26|9
2003|Report a failed full simulator run|success|r3|ubuntu-latest|3
JOBS
annotation 2001 "$NOT_ACQUIRED"
"$HERE/sim-run-retry.sh" 200 >/dev/null
check "a Mac job GitHub never gave a runner is run again" \
  "api -X POST repos/owner/repo/actions/runs/200/rerun-failed-jobs" "$(cat "$FIX/writes")"
check "the never-started job is listed by id and name" "2001	$(part 1 2)" "$("$HERE/sim-run-retry.sh" --never-started 200)"

fresh retry-second
run_json 201 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-201.json"
attempt 201 2
full_jobs 201 <<JOBS
2011|$(part 1 1)|cancelled||macos-26|0
JOBS
annotation 2011 "$NOT_ACQUIRED"
"$HERE/sim-run-retry.sh" 201 >/dev/null
check "the second attempt is followed by a third" 1 "$(grep -c 'rerun-failed-jobs' "$FIX/writes" || true)"

fresh retry-last
run_json 202 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-202.json"
attempt 202 3
full_jobs 202 <<JOBS
2021|$(part 1 1)|cancelled||macos-26|0
JOBS
annotation 2021 "$NOT_ACQUIRED"
"$HERE/sim-run-retry.sh" 202 >/dev/null
check "the third attempt is not followed by a fourth" 0 "$(grep -c 'rerun' "$FIX/writes" || true)"
check "after the third attempt the job is reported on the issue" 1 "$(grep -c '^issue create' "$FIX/writes" || true)"
check "the report names the job and the attempts" 1 \
  "$(grep -c 'no Mac in any of its 3 attempts.*part 1 of 1' "$FIX/writes" || true)"
check "the report carries its own key" 1 "$(grep -c 'sim-run-report: run:202:no-runner' "$FIX/writes" || true)"
echo '[{"number": 7, "title": "An iPhone simulator run failed or never started"}]' >"$FIX/issues.json"
echo '{"body": "b", "comments": [{"body": "x <!-- sim-run-report: run:202:no-runner -->"}],
       "assignees": [{"login": "owner-login"}]}' >"$FIX/issue-7.json"
: >"$FIX/writes"
"$HERE/sim-run-retry.sh" 202 >/dev/null
check "a run already reported is not reported again" 0 "$(writes)"

fresh retry-superseded-job
run_json 203 pull_request completed cancelled 2026-12-08T06:00:00Z feature sha203 >"$FIX/run-203.json"
attempt 203 1
full_jobs 203 <<JOBS
2031|Mobile iOS simulator flows|cancelled||macos-26|0
JOBS
annotation 2031 "$SUPERSEDED"
echo '[{"number": 9, "head": {"sha": "sha203"}}]' >"$FIX/open-pulls.json"
"$HERE/sim-run-retry.sh" 203 >/dev/null
check "a job a newer push cancelled before it started is not run again" 0 "$(writes)"

fresh retry-failed-job
run_json 204 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-204.json"
attempt 204 1
full_jobs 204 <<JOBS
2041|$(part 1 3)|failure|r1|macos-26|9
2042|$(part 2 3)|timed_out|r2|macos-26|9
2043|$(part 3 3)|cancelled|r3|macos-26|4
JOBS
"$HERE/sim-run-retry.sh" 204 >/dev/null
check "a job that ran and failed, timed out or was cancelled part-way is not run again" 0 "$(writes)"

fresh retry-linux-job
run_json 205 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-205.json"
attempt 205 1
full_jobs 205 <<JOBS
2051|Mobile type check, lint, tests and bundle|cancelled||ubuntu-latest|0
JOBS
annotation 2051 "$NOT_ACQUIRED"
"$HERE/sim-run-retry.sh" 205 >/dev/null
check "a job that is not a Mac job is not run again" 0 "$(writes)"

fresh retry-mixed
run_json 206 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-206.json"
attempt 206 1
full_jobs 206 <<JOBS
2061|$(part 1 3)|cancelled||macos-26|0
2062|$(part 2 3)|failure|r2|macos-26|9
2063|$(part 3 3)|cancelled||macos-26|0
JOBS
annotation 2061 "$NOT_ACQUIRED"
annotation 2063 "$NOT_ACQUIRED"
"$HERE/sim-run-retry.sh" 206 >/dev/null
check "beside a job that failed, only the never-started jobs are run again, each by itself" \
  "api -X POST repos/owner/repo/actions/jobs/2061/rerun api -X POST repos/owner/repo/actions/jobs/2063/rerun" \
  "$(tr '\n' ' ' <"$FIX/writes" | sed 's/ $//')"
: >"$FIX/writes"
echo "repos/owner/repo/actions/jobs/2061/rerun" >"$FIX/post.fail"
code=0
"$HERE/sim-run-retry.sh" 206 >/dev/null 2>&1 || code=$?
check "a re-run GitHub refuses does not fail the retry while another was accepted" 0 "$code"
check "the accepted re-run is still asked for" \
  "api -X POST repos/owner/repo/actions/jobs/2063/rerun" "$(cat "$FIX/writes")"
: >"$FIX/writes"
: >"$FIX/post.fail"
code=0
"$HERE/sim-run-retry.sh" 206 >/dev/null 2>&1 || code=$?
check "the retry fails when GitHub refuses every re-run" 1 "$code"
rm "$FIX/post.fail"

fresh retry-beside-android
run_json 211 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-211.json"
attempt 211 1
full_jobs 211 <<JOBS
2111|$(part 1 3)|cancelled||macos-26|0
2112|$(part 2 3)|cancelled||macos-26|0
2113|$(part 3 3)|success|r3|macos-26|9
2114|Mobile Android emulator flows, part 2 of 6|failure|r4|ubuntu-latest|9
2115|Mobile Android emulator smoke test|failure|r5|ubuntu-latest|1
JOBS
annotation 2111 "$NOT_ACQUIRED"
annotation 2112 "$NOT_ACQUIRED"
out=$("$HERE/sim-run-retry.sh" 211)
check "a failed Android job does not split the re-run of the never-started Mac jobs" \
  "api -X POST repos/owner/repo/actions/runs/211/rerun-failed-jobs" "$(cat "$FIX/writes")"
check "the retry says which Android jobs it runs again with them" 1 \
  "$(grep -c '^- Mobile Android emulator flows, part 2 of 6$' <<<"$out" || true)"

fresh retry-fork-pull-request
run_json 207 pull_request completed failure 2026-12-08T06:00:00Z feature sha207 >"$FIX/run-207.json"
attempt 207 1
full_jobs 207 <<JOBS
2071|Mobile iOS simulator flows, part 1 of 3|cancelled||macos-26|0
2072|Mobile iOS simulator flows, part 2 of 3|success|r2|macos-26|9
2073|Mobile iOS simulator smoke test|failure|r3|ubuntu-latest|1
JOBS
annotation 2071 "$NOT_ACQUIRED"
echo '[{"number": 9, "head": {"sha": "sha207"}}]' >"$FIX/open-pulls.json"
"$HERE/sim-run-retry.sh" 207 >/dev/null
check "a pull request's never-started part is run again with the result job that repeats it" \
  "api -X POST repos/owner/repo/actions/runs/207/rerun-failed-jobs" "$(cat "$FIX/writes")"

fresh retry-superseded-run
run_json 208 pull_request completed cancelled 2026-12-08T06:00:00Z feature sha208 >"$FIX/run-208.json"
attempt 208 1
full_jobs 208 <<JOBS
2081|Mobile iOS simulator flows|cancelled||macos-26|0
JOBS
annotation 2081 "$NOT_ACQUIRED"
echo '[{"number": 9, "head": {"sha": "newer"}}]' >"$FIX/open-pulls.json"
"$HERE/sim-run-retry.sh" 208 >/dev/null
check "a pull request that has moved on or closed is left alone" 0 "$(writes)"

fresh retry-push-superseded
run_json 210 push completed cancelled 2026-12-08T06:00:00Z main sha210 >"$FIX/run-210.json"
attempt 210 1
full_jobs 210 <<JOBS
2101|Build the iOS library|cancelled||macos-26|0
JOBS
annotation 2101 "$NOT_ACQUIRED"
echo '{"commit": {"sha": "newer"}}' >"$FIX/branch-main.json"
"$HERE/sim-run-retry.sh" 210 >/dev/null
check "a push run whose branch has moved on is left alone" 0 "$(writes)"
echo '{"commit": {"sha": "sha210"}}' >"$FIX/branch-main.json"
"$HERE/sim-run-retry.sh" 210 >/dev/null
check "a push run still at its branch's tip is run again" \
  "api -X POST repos/owner/repo/actions/runs/210/rerun-failed-jobs" "$(cat "$FIX/writes")"

fresh retry-dry
run_json 209 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-209.json"
attempt 209 1
full_jobs 209 <<JOBS
2091|$(part 1 1)|cancelled||macos-26|0
JOBS
annotation 2091 "$NOT_ACQUIRED"
out=$(DRY_RUN=1 "$HERE/sim-run-retry.sh" 209)
check "a dry retry writes nothing" 0 "$(writes)"
check "a dry retry prints the re-run it would ask for" 1 "$(grep -c '^would run: gh api -X POST .*runs/209/rerun-failed-jobs' <<<"$out" || true)"

# --- sim-run-watch.sh ---
NOW=$(jq -n '"2026-12-08T20:00:00Z" | fromdateiso8601')
export NOW

fresh watch-quiet
{
  run_json 20 schedule completed success 2026-12-08T08:00:00Z
  run_json 21 schedule completed success 2026-12-08T16:00:00Z
  run_json 22 pull_request completed failure 2026-12-08T10:00:00Z feature sha22
  run_json 23 push in_progress "" 2026-12-08T19:30:00Z
} | runs
jobs 20 "$(part 1 2)" completed success r1 "$(part 2 2)" completed success r2 "$WATCH_JOB" completed skipped ""
jobs 21 "$WATCH_JOB" completed success r1 "$(part "" 5)" completed skipped "" \
  "Report a failed full simulator run" completed skipped ""
jobs 22 "Mobile iOS simulator smoke test" completed failure r1 "$WATCH_JOB" completed skipped ""
jobs 23 "Mobile iOS simulator build for the caches" in_progress "" r1
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a passed nightly, a pull request not merged and a fresh push report nothing" 0 "$(writes)"

fresh watch-orphan
{
  run_json 30 schedule queued "" 2026-12-07T19:12:35Z
  run_json 31 schedule queued "" 2026-12-08T19:40:00Z
  run_json 32 pull_request queued "" 2026-12-08T12:00:00Z feature sha32
} | runs
jobs 30
jobs 31
jobs 32
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a run GitHub never gave a job is reported once, a new one and a pull request's not" 1 "$(writes)"
check "the report names the run with no jobs" 1 "$(grep -c 'runs/30 (schedule' "$FIX/writes" || true)"
check "a never-started nightly is not also reported as missing" 0 "$(grep -c 'No scheduled full' "$FIX/writes" || true)"

fresh watch-no-mac
{
  run_json 40 schedule in_progress "" 2026-12-08T13:00:00Z
  run_json 41 schedule in_progress "" 2026-12-08T18:30:00Z
} | runs
jobs 40 "$(part 1 2)" queued "" "" "$(part 2 2)" completed success r2 "$WATCH_JOB" completed skipped ""
jobs 41 "$(part 1 2)" queued "" "" "$WATCH_JOB" completed skipped ""
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a part waiting hours for a Mac is reported, a short wait is not" 1 "$(writes)"
check "the report names the waiting part" 1 "$(grep -c 'part 1 of 2' "$FIX/writes" || true)"

fresh watch-stuck
run_json 50 schedule in_progress "" 2026-12-08T05:00:00Z | runs
jobs 50 "$(part 1 2)" in_progress "" r1 "$(part 2 2)" completed success r2 "$WATCH_JOB" completed skipped ""
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a full run unfinished past every limit is reported" 1 "$(grep -c 'is still in_progress after 15 hours' "$FIX/writes" || true)"

fresh watch-cancelled
run_json 60 schedule completed cancelled 2026-12-08T06:00:00Z | runs
run_json 60 schedule completed cancelled 2026-12-08T06:00:00Z >"$FIX/run-60.json"
jobs 60 "$(part 1 2)" completed cancelled r1 "$(part 2 2)" completed success r2 "$WATCH_JOB" completed skipped ""
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a cancelled full run is reported" 1 "$(grep -c 'part 1 of 2: cancelled' "$FIX/writes" || true)"

fresh watch-missing
{
  run_json 70 schedule completed success 2026-12-08T12:00:00Z
  run_json 71 schedule completed success 2026-12-06T22:00:00Z
  run_json 72 workflow_dispatch completed success 2026-12-08T12:00:00Z
} | runs
jobs 70 "$WATCH_JOB" completed success r1 "$(part "" 5)" completed skipped ""
jobs 71 "$(part 1 1)" completed success r1 "$WATCH_JOB" completed skipped ""
jobs 72 "$WATCH_JOB" completed success r1
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "no full run in 36 hours is reported" 1 "$(grep -c 'No full simulator run' "$FIX/writes" || true)"

fresh watch-dispatched
run_json 73 workflow_dispatch completed success 2026-12-08T08:41:00Z | runs
jobs 73 "$(part 1 1)" completed success r1
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a full run the watch started counts as the night's" 0 "$(grep -c 'No full simulator run' "$FIX/writes" || true)"

fresh watch-branch
{
  run_json 75 workflow_dispatch completed failure 2026-12-08T12:00:00Z feature
  run_json 76 schedule completed success 2026-12-08T12:00:00Z
} | runs
jobs 75 "$(part 1 1)" completed failure r1
jobs 76 "$(part 1 1)" completed success r1 "$WATCH_JOB" completed skipped ""
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a full run started by hand on another branch is left to whoever started it" 0 "$(writes)"

fresh watch-merged
{
  run_json 80 pull_request completed failure 2026-12-08T10:00:00Z feature sha80
  run_json 81 pull_request completed timed_out 2026-12-08T10:00:00Z other sha81
  run_json 82 schedule completed success 2026-12-08T10:00:00Z
} | runs
jobs 80 "Mobile type check, lint, tests and bundle" completed success r1 \
  "Mobile iOS simulator smoke test" completed failure r2 "$WATCH_JOB" completed skipped ""
jobs 81 "Mobile iOS simulator smoke test" completed timed_out r1
jobs 82 "$(part 1 1)" completed success r1 "$WATCH_JOB" completed skipped ""
echo '[{"number": 5, "title": "Add a screen", "merged_at": "2026-12-08T10:30:00Z", "head": {"sha": "sha80"}}]' >"$FIX/pulls-sha80.json"
echo '[{"number": 6, "title": "Older commit", "merged_at": "2026-12-08T10:30:00Z", "head": {"sha": "newer"}}]' >"$FIX/pulls-sha81.json"
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a merged pull request's failed run on its merged commit is reported, others not" 1 "$(writes)"
check "the report names the pull request and the failed job" 1 \
  "$(grep -c '#5 Add a screen.*smoke test: failure' <(tr '\n' ' ' <"$FIX/writes") || true)"

fresh watch-android-nightly
run_json 61 schedule completed failure 2026-12-08T06:00:00Z | runs
run_json 61 schedule completed failure 2026-12-08T06:00:00Z >"$FIX/run-61.json"
jobs 61 "$(part 1 2)" completed success r1 "$(part 2 2)" completed success r2 \
  "Mobile Android emulator flows, part 1 of 6" completed failure r3 "$WATCH_JOB" completed skipped ""
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "the watch files nothing for a nightly whose only failed job is an Android part" 0 "$(writes)"

fresh watch-android-merged
{
  run_json 83 pull_request completed failure 2026-12-08T10:00:00Z feature sha83
  run_json 84 pull_request completed failure 2026-12-08T10:00:00Z other sha84
  run_json 85 schedule completed success 2026-12-08T10:00:00Z
} | runs
jobs 83 "Mobile iOS simulator smoke test" completed success r1 \
  "Mobile Android emulator flows" completed failure r2 "Mobile Android emulator smoke test" completed failure r3
jobs 84 "Mobile iOS simulator smoke test" completed failure r1 \
  "Mobile Android emulator flows, part 1 of 6" completed timed_out r2 "Mobile Android emulator smoke test" completed failure r3
jobs 85 "$(part 1 1)" completed success r1 "$WATCH_JOB" completed skipped ""
echo '[{"number": 7, "title": "Android only", "merged_at": "2026-12-08T10:30:00Z", "head": {"sha": "sha83"}}]' >"$FIX/pulls-sha83.json"
echo '[{"number": 8, "title": "Both phones", "merged_at": "2026-12-08T10:30:00Z", "head": {"sha": "sha84"}}]' >"$FIX/pulls-sha84.json"
"$HERE/sim-run-watch.sh" >/dev/null 2>&1
check "a merged pull request whose only failure is Android files nothing, one with an iPhone failure is reported" 1 "$(writes)"
check "the report names the iPhone job and no Android job" "1 0" \
  "$(grep -c '#8 Both phones.*iOS simulator smoke test: failure' <(tr '\n' ' ' <"$FIX/writes") || true) $(grep -c 'Android emulator' "$FIX/writes" || true)"

fresh watch-dry
run_json 90 schedule queued "" 2026-12-08T10:00:00Z | runs
jobs 90
out=$(DRY_RUN=1 "$HERE/sim-run-watch.sh" 2>/dev/null)
check "a dry watch writes nothing" 0 "$(writes)"
check "a dry watch prints what it would file" 1 "$(grep -c '^would run: gh issue create' <<<"$out" || true)"

# --- sim-run-nightly.sh ---
# NOW is 2026-12-08T20:00Z, so the night began at 2026-12-08T06:00Z.
nightly() { "$HERE/sim-run-nightly.sh" "$@" 2>/dev/null; }
dispatches() { grep -c 'workflows/mobile.yml/dispatches' "$FIX/writes" || true; }

fresh nightly-due
{
  run_json 80 schedule completed success 2026-12-07T06:30:00Z
  run_json 81 schedule completed success 2026-12-08T16:41:00Z
} | runs
jobs 80 "$(part 1 5)" completed success r1
jobs 81 "$WATCH_JOB" completed success r1 "$(part "" 5)" completed skipped ""
check "with only last night's run, tonight's is due" "due=true" "$(nightly check)"
nightly start >/dev/null
check "start asks GitHub for one full run on main" 1 "$(dispatches)"
check "the run is asked for on main" 1 "$(grep -c 'ref=main' "$FIX/writes" || true)"

fresh nightly-done
run_json 82 workflow_dispatch completed failure 2026-12-08T08:41:00Z | runs
jobs 82 "$(part 1 5)" completed failure r1
check "a full run already started tonight, even a failed one, is enough" "due=false" "$(nightly check)"
nightly start >/dev/null
check "start asks for nothing when tonight's run has started" 0 "$(dispatches)"

fresh nightly-running
run_json 83 schedule in_progress "" 2026-12-07T22:00:00Z | runs
jobs 83 "$(part 1 5)" in_progress "" r1
check "a full run still going from yesterday holds tonight's back" "due=false" "$(nightly check)"

fresh nightly-queued
{
  run_json 84 workflow_dispatch queued "" 2026-12-08T19:41:00Z
  run_json 85 schedule in_progress "" 2026-12-08T19:59:00Z
} | runs
jobs 84
jobs 85 "Is tonight's full simulator run still due" in_progress "" r1
check "a run with no jobs yet may be a full run, so none is started" "due=false" "$(SELF_RUN=85 nightly check)"

fresh nightly-self
run_json 86 schedule in_progress "" 2026-12-08T19:59:00Z | runs
jobs 86 "Is tonight's full simulator run still due" in_progress "" r1
check "the late schedule's own run does not count as tonight's" "due=true" "$(SELF_RUN=86 nightly check)"

fresh nightly-before-night
run_json 87 schedule completed success 2026-12-08T07:00:00Z | runs
jobs 87 "$(part 1 5)" completed success r1
check "before 06:00 the night still counts from the day before" "due=false" "$(NOW=$(jq -n '"2026-12-09T02:00:00Z" | fromdateiso8601') nightly check)"
check "after 06:00 that run is last night's" "due=true" "$(NOW=$(jq -n '"2026-12-09T08:41:00Z" | fromdateiso8601') nightly check)"

fresh nightly-dry
run_json 88 schedule completed success 2026-12-07T06:30:00Z | runs
jobs 88 "$(part 1 5)" completed success r1
out=$(DRY_RUN=1 nightly start)
check "a dry start writes nothing" 0 "$(writes)"
check "a dry start prints the request it would make" 1 "$(grep -c '^would run: gh api -X POST .*mobile.yml/dispatches' <<<"$out" || true)"

# --- sim-run-gate.sh ---

gate() { "$HERE/sim-run-gate.sh" abc123 2>/dev/null; }

fresh gate-passed
run_json 100 schedule completed success 2026-12-08T10:00:00Z | runs
jobs 100 "$(part 1 2)" completed success r1 "$(part 2 2)" completed success r2 \
  "Mobile type check, lint, tests and bundle" completed success r3
check "every part passed on the commit opens the gate" passed=true "$(gate)"

fresh gate-failed
run_json 101 schedule completed failure 2026-12-08T10:00:00Z | runs
jobs 101 "$(part 1 2)" completed success r1 "$(part 2 2)" completed failure r2
check "a failed part keeps the gate shut" passed=false "$(gate)"

fresh gate-missing-part
run_json 102 workflow_dispatch completed success 2026-12-08T10:00:00Z | runs
jobs 102 "$(part 1 3)" completed success r1 "$(part 3 3)" completed success r3 \
  "Mobile type check, lint, tests and bundle" completed success r4
check "a missing part keeps the gate shut" passed=false "$(gate)"

fresh gate-checks-failed
run_json 105 workflow_dispatch completed failure 2026-12-08T10:00:00Z | runs
jobs 105 "$(part 1 1)" completed success r1 "Mobile type check, lint, tests and bundle" completed failure r2
check "a failed checks job keeps the gate shut" passed=false "$(gate)"

fresh gate-checks-missing
run_json 106 workflow_dispatch completed success 2026-12-08T10:00:00Z | runs
jobs 106 "$(part 1 1)" completed success r1
check "a run with no checks job keeps the gate shut" passed=false "$(gate)"

fresh gate-smoke
run_json 103 pull_request completed success 2026-12-08T10:00:00Z | runs
jobs 103 "Mobile iOS simulator smoke test" completed success r1
check "a pull request's smoke test of the commit doesn't count" passed=false "$(gate)"

fresh gate-none
echo '{"workflow_runs": []}' >"$FIX/mobile-runs.json"
check "no run of the commit keeps the gate shut" passed=false "$(gate)"

fresh gate-testflight
echo '{"workflow_runs": []}' >"$FIX/mobile-runs.json"
run_json 104 release completed failure 2026-12-08T10:00:00Z | jq -s '{workflow_runs: .}' >"$FIX/testflight-runs.json"
jobs 104 "simulator / $(part 1 2)" completed success r1 "simulator / $(part 2 2)" completed success r2 \
  "simulator / Mobile type check, lint, tests and bundle" completed success r4 \
  "Send the iPhone app to TestFlight" completed failure r3
check "the full run an earlier TestFlight run made counts" passed=true "$(gate)"

# gate_error NAME: a gate whose lookup fails exits non-zero, prints no
# passed= line for the workflow to read, and says why as an error annotation.
gate_error() {
  local out err status=0
  out=$("$HERE/sim-run-gate.sh" abc123 2>"$FIX/stderr") || status=$?
  err=$(cat "$FIX/stderr")
  check "$1 fails the gate" 1 "$status"
  check "$1 prints no passed= line" "" "$out"
  check "$1 says why" 1 "$(grep -c '^::error::.*could not' <<<"$err" || true)"
}

fresh gate-runs-error
touch "$FIX/mobile-runs.json.fail"
gate_error "a failed lookup of the nightly runs"

fresh gate-testflight-error
run_json 107 schedule completed failure 2026-12-08T10:00:00Z | runs
jobs 107 "$(part 1 1)" completed failure r1
touch "$FIX/testflight-runs.json.fail"
gate_error "a failed lookup of the TestFlight runs"

fresh gate-jobs-error
run_json 108 schedule completed success 2026-12-08T10:00:00Z | runs
touch "$FIX/jobs-108.json.fail"
gate_error "a failed lookup of a run's jobs"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
