#!/usr/bin/env bash
# Looks over the Mobile workflow's recent runs for the ones nobody would
# otherwise hear about, and files each through sim-run-report.sh:
# - a run GitHub created but never gave a job (seen when Actions has an
#   incident: the run sits queued with no jobs and no end);
# - a full run with a part still waiting for a macOS runner after
#   NO_MAC_HOURS, or still unfinished after STUCK_HOURS;
# - a full run that failed, timed out or was cancelled, in case its own
#   report job never ran;
# - no full run, scheduled or started by sim-run-nightly.sh, created in
#   MISSING_HOURS (the night's start failed, or GitHub skipped both).
# A run that ends with a Mac job GitHub never gave a runner is not this
# script's: it completes, so sim-run-retry.sh hears of it, runs the job again
# and reports it. The findings here are of runs that never complete, or whose
# own report never ran.
# Those look at runs on DEFAULT_BRANCH only; a run started by hand on another
# branch is watched by whoever started it. Also reported:
# - a pull request's simulator run that failed on the commit the pull request
#   merged, since nothing waits for it before the merge.
# The Android emulator's jobs are left out of every finding: the issue is the
# iPhone simulator's.
# Needs GH_REPO and ASSIGNEE, and gh signed in; DRY_RUN=1 is passed on to the
# report. NOW (seconds since 1970) stands in for the clock in the tests.
# Usage: sim-run-watch.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
: "${GH_REPO:?GH_REPO names the repository, owner/name}"
LOOKBACK_HOURS=${LOOKBACK_HOURS:-48}
ORPHAN_HOURS=${ORPHAN_HOURS:-1}
NO_MAC_HOURS=${NO_MAC_HOURS:-4}
STUCK_HOURS=${STUCK_HOURS:-10}
MISSING_HOURS=${MISSING_HOURS:-36}
DEFAULT_BRANCH=${DEFAULT_BRANCH:-main}
now=${NOW:-$(date +%s)}
since=$(jq -rn --argjson t "$((now - LOOKBACK_HOURS * 3600))" '$t | todate')

# The job names in .github/workflows/mobile.yml this looks for.
FULL_PART="on every screen shape, part"
WATCH_JOB="Watch the iPhone simulator runs"
ANDROID_JOB="Mobile Android emulator"

hours_since() {
  jq -rn --arg t "$1" --argjson now "$now" '(($now - ($t | fromdateiso8601)) / 3600) | floor'
}

report() {
  echo "$2" >&2
  echo "$2" | "$HERE/sim-run-report.sh" note "$1"
}

runs=$(gh api "repos/$GH_REPO/actions/workflows/mobile.yml/runs?per_page=100&created=%3E%3D$since" --paginate \
  --jq '.workflow_runs[] | [(.id | tostring), .event, .status, (.conclusion // ""), .created_at, .head_sha, .head_branch, .html_url] | join("\u001f")')

found=0
full_seen=false
while IFS=$'\x1f' read -r id event status conclusion created sha branch url; do
  [ -n "$id" ] || continue
  age=$(hours_since "$created")
  [ "$event" = pull_request ] || [ "$branch" = "$DEFAULT_BRANCH" ] || continue
  case "$event" in
    schedule | workflow_dispatch) ;;
    pull_request)
      case "$conclusion" in failure | timed_out) ;; *) [ "$status" = completed ] && continue ;; esac
      ;;
    *) [ "$status" = completed ] && continue ;;
  esac
  # Every run lists the jobs its event skips (a full run's watch job, a watch
  # run's simulator parts), so only the jobs that ran say what the run was.
  jobs=$(gh api "repos/$GH_REPO/actions/runs/$id/jobs" --paginate \
    --jq '.jobs[] | select(.conclusion != "skipped") | [.name, .status, (.conclusion // ""), (.runner_name // "")] | @tsv')

  if [ -z "$jobs" ]; then
    if [ "$branch" = "$DEFAULT_BRANCH" ] && [ "$status" != completed ] && [ "$age" -ge "$ORPHAN_HOURS" ]; then
      [ "$event" != push ] && [ "$age" -lt "$MISSING_HOURS" ] && full_seen=true
      report "run:$id:no-jobs" "The Mobile run at $url ($event, created $created) has been $status for $age hours without a single job. GitHub created the run but never started it; cancel it from the run page (or \`gh run cancel $id\`) and start a full run by hand if one is due."
      found=$((found + 1))
    fi
    continue
  fi
  grep -qF "$WATCH_JOB" <<<"$jobs" && continue

  if grep -qF "$FULL_PART" <<<"$jobs"; then
    [ "$age" -lt "$MISSING_HOURS" ] && full_seen=true
    if [ "$status" != completed ]; then
      waiting=$(awk -F'\t' -v p="$FULL_PART" 'index($1, p) && $2 == "queued" && $4 == "" { print "- " $1 }' <<<"$jobs")
      if [ -n "$waiting" ] && [ "$age" -ge "$NO_MAC_HOURS" ]; then
        report "run:$id:no-mac" "The full simulator run at $url ($event, created $created) has waited $age hours for a macOS runner:

$waiting

GitHub had no Mac to give it. Cancel the run and start it again by hand later, or leave it if a runner is likely soon."
        found=$((found + 1))
      elif [ "$age" -ge "$STUCK_HOURS" ]; then
        report "run:$id:stuck" "The full simulator run at $url ($event, created $created) is still $status after $age hours, longer than any part's time limit. Open the run to see which part has not ended, and cancel it."
        found=$((found + 1))
      fi
    else
      case "$conclusion" in
        failure | timed_out | cancelled)
          "$HERE/sim-run-report.sh" run "$id"
          found=$((found + 1))
          ;;
      esac
    fi
    continue
  fi

  [ "$event" = pull_request ] || continue
  # The Android emulator's jobs are advisory and reported nowhere yet.
  failed=$(awk -F'\t' -v android="$ANDROID_JOB" 'index($1, android) != 1 && ($3 == "failure" || $3 == "timed_out") { print "- " $1 ": " $3 }' <<<"$jobs")
  [ -n "$failed" ] || continue
  pr=$(gh api "repos/$GH_REPO/commits/$sha/pulls" \
    --jq "[.[] | select(.head.sha == \"$sha\" and .merged_at != null)][0] | select(.) | \"#\(.number) \(.title)\"")
  [ -n "$pr" ] || continue
  report "run:$id:failed" "Pull request $pr merged, and its simulator run on the merged commit did not pass: $url

$failed

The run's log names the flows that failed, and its \`mobile-screenshots\` artifact, or \`mobile-screenshots-N\` for a part, has the screens."
  found=$((found + 1))
done <<<"$runs"

if ! $full_seen; then
  day=$(jq -rn --argjson t "$now" '$t | strftime("%Y-%m-%d")')
  report "missing:$day" "No full simulator run has started on $DEFAULT_BRANCH in the last $MISSING_HOURS hours, scheduled or started by the watch. Start one by hand from the Actions tab (Mobile, Run workflow) and check the watch job's log for why it did not."
  found=$((found + 1))
fi

echo "$found finding(s)"
