#!/usr/bin/env bash
# Decides whether tonight's full simulator run is still due on DEFAULT_BRANCH,
# and with "start" starts it. GitHub starts this repository's scheduled runs
# 7 to 20 hours late, so the watch job, whose schedule does fire, starts the
# night's full run itself, and a late nightly schedule that finds the night's
# run already done skips its macOS parts.
# The night begins at NIGHT_HOUR UTC. A full run is due when none has been
# created on DEFAULT_BRANCH since the night began, and none is queued or
# running: a run with no jobs yet, not yet finished, counts as one, so two
# never pile up. The run this script runs in (SELF_RUN) is left out.
# Needs GH_REPO and gh signed in. DRY_RUN=1 prints the start instead of making
# it. NOW (seconds since 1970) stands in for the clock in the tests.
# Usage: sim-run-nightly.sh check | start
# check prints due=true or due=false; start starts a full run when one is due.
set -euo pipefail

: "${GH_REPO:?GH_REPO names the repository, owner/name}"
mode=${1:?check or start}
NIGHT_HOUR=${NIGHT_HOUR:-6}
DEFAULT_BRANCH=${DEFAULT_BRANCH:-main}
SELF_RUN=${SELF_RUN:-}
now=${NOW:-$(date +%s)}

# The job name in .github/workflows/mobile.yml a full run's parts carry.
FULL_PART="on every screen shape, part"

night=$(jq -rn --argjson t "$now" --argjson h "$NIGHT_HOUR" \
  '($t - ($t % 86400) + $h * 3600) as $n | if $n > $t then $n - 86400 else $n end')
since=$(jq -rn --argjson t "$((night - 86400))" '$t | todate')

runs=$(gh api "repos/$GH_REPO/actions/workflows/mobile.yml/runs?per_page=100&branch=$DEFAULT_BRANCH&created=%3E%3D$since" --paginate \
  --jq '.workflow_runs[] | select(.event == "schedule" or .event == "workflow_dispatch")
    | [(.id | tostring), .status, .created_at, .head_branch] | @tsv')

due=true
reason="no full run since $(jq -rn --argjson t "$night" '$t | todate')"
while IFS=$'\t' read -r id status created branch; do
  [ -n "$id" ] || continue
  [ "$id" != "$SELF_RUN" ] || continue
  [ "$branch" = "$DEFAULT_BRANCH" ] || continue
  created_s=$(jq -rn --arg t "$created" '$t | fromdateiso8601')
  ran=$(gh api "repos/$GH_REPO/actions/runs/$id/jobs" --paginate \
    --jq '.jobs[] | select(.conclusion != "skipped") | .name')
  if grep -qF "$FULL_PART" <<<"$ran"; then
    if [ "$status" != completed ]; then
      due=false reason="full run $id is $status"
      break
    fi
    if [ "$created_s" -ge "$night" ]; then
      due=false reason="full run $id started tonight, at $created"
      break
    fi
  elif [ -z "$ran" ] && [ "$status" != completed ]; then
    # GitHub has not handed out its jobs yet, so it may be a full run.
    due=false reason="run $id is $status with no jobs yet"
    break
  fi
done <<<"$runs"

echo "full run due: $due ($reason)" >&2
case "$mode" in
  check) echo "due=$due" ;;
  start)
    $due || exit 0
    if [ -n "${DRY_RUN:-}" ]; then
      echo "would run: gh api -X POST repos/$GH_REPO/actions/workflows/mobile.yml/dispatches -f ref=$DEFAULT_BRANCH"
    else
      gh api -X POST "repos/$GH_REPO/actions/workflows/mobile.yml/dispatches" -f "ref=$DEFAULT_BRANCH"
      echo "started a full simulator run on $DEFAULT_BRANCH" >&2
    fi
    ;;
  *) echo "usage: sim-run-nightly.sh check | start" >&2; exit 2 ;;
esac
