#!/usr/bin/env bash
# Files a simulator run that needs a look on the one open issue that collects
# them, assigned to ASSIGNEE: a comment when the issue is open, a new issue
# when none is. Each report carries a key, and a key the issue already holds
# is not filed again, so the watch and the run's own report job can both see
# the same failure without saying it twice.
#   run RUN_ID     reports a full run that ended without passing, listing the
#                  jobs that failed, timed out or were cancelled.
#   note KEY       reports the text on standard input under KEY.
# Needs GH_REPO and ASSIGNEE, and gh signed in (GH_TOKEN in a workflow). With
# DRY_RUN=1 it prints the gh commands that would write and writes nothing.
# Usage: sim-run-report.sh run RUN_ID
#        sim-run-report.sh note KEY <BODY
set -euo pipefail

TITLE="An iPhone simulator run failed or never started"

fail_usage() {
  echo "sim-run-report.sh: $1" >&2
  exit 2
}

: "${GH_REPO:?GH_REPO names the repository, owner/name}"
: "${ASSIGNEE:?ASSIGNEE names who the issue is assigned to}"

# Runs a gh command that writes, or with DRY_RUN=1 only prints it.
write() {
  if [ "${DRY_RUN:-}" = 1 ]; then
    printf 'would run: gh'
    printf ' %q' "$@"
    printf '\n'
  else
    gh "$@"
  fi
}

# file KEY BODY
file() {
  local key=$1 body=$2 marker number issue
  marker="<!-- sim-run-report: $key -->"
  body="$body

$marker"
  # The watch looks back two days, so it can see a failure again after its
  # issue was closed, whether or not a newer issue is open by then.
  issue=$(gh issue list --repo "$GH_REPO" --state closed --search "\"$TITLE\" in:title" --limit 100 \
    --json title,body,comments --jq ".[] | select(.title == \"$TITLE\") | .body, .comments[].body")
  if grep -qF -- "$marker" <<<"$issue"; then
    echo "a closed issue already reports $key"
    return
  fi
  # Listed rather than searched: the search index lags a new issue by
  # seconds, and the watch can file twice in one run.
  number=$(gh issue list --repo "$GH_REPO" --state open --limit 500 --json number,title \
    --jq "[.[] | select(.title == \"$TITLE\") | .number] | min // empty")
  if [ -z "$number" ]; then
    write issue create --repo "$GH_REPO" --title "$TITLE" --assignee "$ASSIGNEE" --body "$body"
    return
  fi
  issue=$(gh issue view "$number" --repo "$GH_REPO" --json body,comments,assignees \
    --jq '.body, .comments[].body, (.assignees[]?.login | "assigned to: " + .)')
  if grep -qF -- "$marker" <<<"$issue"; then
    echo "issue #$number already reports $key"
    # A retry after the comment landed but the assignment failed.
    grep -qxF -- "assigned to: $ASSIGNEE" <<<"$issue" ||
      write issue edit "$number" --repo "$GH_REPO" --add-assignee "$ASSIGNEE"
    return
  fi
  write issue comment "$number" --repo "$GH_REPO" --body "$body"
  write issue edit "$number" --repo "$GH_REPO" --add-assignee "$ASSIGNEE"
}

case "${1:-}" in
  run)
    [ $# -eq 2 ] || fail_usage "run takes a run id"
    run_id=$2
    run=$(gh api "repos/$GH_REPO/actions/runs/$run_id" \
      --jq '"\(.html_url)\t\(.event)\t\(.head_sha[0:8])\t\(.head_branch)"')
    IFS=$'\t' read -r url event sha branch <<<"$run"
    jobs=$(gh api "repos/$GH_REPO/actions/runs/$run_id/jobs" --paginate \
      --jq '.jobs[] | select(.conclusion == "failure" or .conclusion == "timed_out" or .conclusion == "cancelled")
        | "- \(.name): \(.conclusion | sub("_"; " "))"')
    file "run:$run_id:failed" "The full simulator run at $url ($event on $branch, commit $sha) ended without passing.

${jobs:-No job is marked failed; the run page says what stopped it.}

Each part's log names the flows that failed, and its \`mobile-screenshots-N\` artifact has the screens. A part that was cancelled or timed out can be run again with **Re-run failed jobs** on the run page."
    ;;
  note)
    [ $# -eq 2 ] || fail_usage "note takes a key"
    file "$2" "$(cat)"
    ;;
  *) fail_usage "the first argument is run or note" ;;
esac
