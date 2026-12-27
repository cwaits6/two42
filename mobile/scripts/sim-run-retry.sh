#!/usr/bin/env bash
# Runs again the Mac jobs of a finished workflow run that GitHub never gave a
# runner, and nothing else but the run's failed Android jobs, when the re-run
# takes them along. Such a job is cancelled with no step and no runner
# name, on a macos label, and its check run carries GitHub's annotation "The
# job was not acquired by Runner". A job cancelled by a newer push looks the
# same in the jobs list, so the annotation is what decides; a job that ran and
# failed, timed out or was cancelled part-way is never run again here.
# A run gets MAX_ATTEMPTS attempts in all (the first included). After the last
# one, the jobs still without a Mac are filed on the simulator run issue
# through sim-run-report.sh, once.
# A pull request's run is left alone when no open pull request has its commit
# as its tip any more, and a push run when its branch has moved on: running it
# again would test a commit nobody waits on and, through the workflow's
# concurrency group, cancel the newer run.
#   RUN_ID                  runs the never-started Mac jobs again, or reports.
#   --never-started RUN_ID  only prints them, "<job id><tab><name>" a line.
# Needs GH_REPO, gh signed in (GH_TOKEN in a workflow) and, to report,
# ASSIGNEE. With DRY_RUN=1 it prints the gh commands that would write.
# Usage: sim-run-retry.sh [--never-started] RUN_ID
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
: "${GH_REPO:?GH_REPO names the repository, owner/name}"
MAX_ATTEMPTS=${MAX_ATTEMPTS:-3}

# GitHub's words on the check run of a job no runner took.
NOT_ACQUIRED="was not acquired by Runner"
# The job in .github/workflows/mobile.yml that only repeats the simulator
# jobs' result, so its failure is not a failure of its own.
RESULT_JOB="Mobile iOS simulator smoke test"
# How the workflow's Android jobs start. They never keep the Mac jobs from
# being run again together, since GitHub refuses single re-runs at the same
# time; "Re-run failed jobs" then runs a failed Android job again too.
ANDROID_JOBS="Mobile Android emulator"

list_only=false
if [ "${1:-}" = --never-started ]; then
  list_only=true
  shift
fi
[ $# -eq 1 ] || {
  echo "Usage: sim-run-retry.sh [--never-started] RUN_ID" >&2
  exit 2
}
run_id=$1

write() {
  if [ "${DRY_RUN:-}" = 1 ]; then
    printf 'would run: gh'
    printf ' %q' "$@"
    printf '\n'
  else
    gh "$@"
  fi
}

# "<id><tab><conclusion><tab><waited><tab><name>" for each job of the run's
# latest attempt that did not pass; waited is "mac" for a cancelled macOS job
# with no step and no runner.
jobs=$(gh api "repos/$GH_REPO/actions/runs/$run_id/jobs" --paginate --jq '.jobs[]
  | select(.conclusion == "failure" or .conclusion == "timed_out" or .conclusion == "cancelled")
  | [(.id // 0 | tostring), .conclusion,
     (if .conclusion == "cancelled" and ((.steps // []) | length) == 0 and ((.runner_name // "") == "")
         and any(.labels[]?; startswith("macos")) then "mac" else "-" end),
     .name] | @tsv')

never=
while IFS=$'\t' read -r id _ waited name; do
  [ "$waited" = mac ] || continue
  messages=$(gh api "repos/$GH_REPO/check-runs/$id/annotations" --jq '.[].message')
  if grep -qF -- "$NOT_ACQUIRED" <<<"$messages"; then
    never="$never$id	$name
"
  fi
done <<<"$jobs"
never=${never%$'\n'}

if $list_only; then
  [ -z "$never" ] || echo "$never"
  exit 0
fi

if [ -z "$never" ]; then
  echo "run $run_id: no Mac job was left without a runner"
  exit 0
fi

run=$(gh api "repos/$GH_REPO/actions/runs/$run_id" \
  --jq '[.event, .head_sha, (.run_attempt | tostring), .html_url, .name, .head_branch] | @tsv')
IFS=$'\t' read -r event sha attempt url workflow branch <<<"$run"

if [ "$event" = pull_request ]; then
  open=$(gh api "repos/$GH_REPO/pulls?state=open&per_page=100" --paginate \
    --jq ".[] | select(.head.sha == \"$sha\") | .number")
  if [ -z "$open" ]; then
    echo "run $run_id: no open pull request has ${sha:0:8} as its tip any more; left alone"
    exit 0
  fi
elif [ "$event" = push ]; then
  tip=$(gh api "repos/$GH_REPO/branches/$branch" --jq '.commit.sha')
  if [ "$tip" != "$sha" ]; then
    echo "run $run_id: $branch has moved on from ${sha:0:8}; left alone"
    exit 0
  fi
fi

names=$(cut -f2- <<<"$never" | sed 's/^/- /')

if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
  echo "run $run_id: attempt $attempt of $MAX_ATTEMPTS still has jobs without a Mac; reporting"
  : "${ASSIGNEE:?ASSIGNEE names who the issue is assigned to}"
  "$HERE/sim-run-report.sh" note "run:$run_id:no-runner" <<EOF
GitHub gave these jobs of the $workflow run at $url ($event, commit ${sha:0:8}) no Mac in any of its $attempt attempts, so none of their steps ran:

$names

They were run again automatically after each of the earlier attempts and are not retried further. **Re-run failed jobs** on the run page tries again by hand; GitHub's status page says whether its macOS runners are short.
EOF
  exit 0
fi

# Anything else that did not pass, apart from the job that repeats the
# simulator jobs' result and the Android jobs.
others=$(awk -F'\t' -v result="$RESULT_JOB" -v android="$ANDROID_JOBS" '
  NR == FNR { skip[$1] = 1; next }
  !($1 in skip) && index($4, result) == 0 && index($4, android) == 0 { print $4 }' <(echo "$never") <(echo "$jobs"))

echo "run $run_id: attempt $attempt of $MAX_ATTEMPTS left these without a Mac; running them again:"
echo "$names"
if [ -z "$others" ]; then
  android=$(cut -f4 <<<"$jobs" | grep -F -- "$ANDROID_JOBS" | sed 's/^/- /' || true)
  if [ -n "$android" ]; then
    echo "these Android jobs ran and did not pass, and are run again with them:"
    echo "$android"
  fi
  write api -X POST "repos/$GH_REPO/actions/runs/$run_id/rerun-failed-jobs"
else
  # "Re-run failed jobs" would also run again the jobs that ran and did not
  # pass, so each never-started job is asked for by itself. GitHub may refuse
  # the second while the first is going; the run's next completion comes back
  # here for it. If GitHub refuses them all, no attempt follows to come back
  # here, so the retry fails where someone sees it.
  accepted=0
  while IFS=$'\t' read -r id name; do
    if write api -X POST "repos/$GH_REPO/actions/jobs/$id/rerun"; then
      accepted=$((accepted + 1))
    else
      echo "run $run_id: GitHub refused to run \"$name\" again now"
    fi
  done <<<"$never"
  if [ "$accepted" -eq 0 ]; then
    echo "::error::run $run_id: GitHub refused every re-run; run them again by hand from $url" >&2
    exit 1
  fi
fi
