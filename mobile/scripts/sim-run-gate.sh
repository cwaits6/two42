#!/usr/bin/env bash
# Whether a full simulator run of commit SHA has already passed: a nightly or
# by-hand Mobile run, or the run an earlier Mobile TestFlight run made, on
# that commit, where every part of the full run and its checks job passed. A
# pull request's smoke test of the same commit doesn't count, nor a run with a
# part missing, failed or still going. Prints passed=true or passed=false (the form
# $GITHUB_OUTPUT takes) and, on standard error, the run it found. A failed
# lookup exits non-zero rather than printing passed=false, which would start a
# full run the commit may not need.
# Needs GH_REPO and gh signed in.
# Usage: sim-run-gate.sh SHA
set -euo pipefail

[ $# -eq 1 ] || {
  echo "Usage: sim-run-gate.sh SHA" >&2
  exit 2
}
: "${GH_REPO:?GH_REPO names the repository, owner/name}"
sha=$1

# The full run's part jobs and checks job, named in .github/workflows/mobile.yml.
FULL_PART="on every screen shape, part"
CHECKS_JOB="Mobile type check, lint, tests and bundle"

lookup_failed() {
  echo "::error::sim-run-gate.sh: could not $1 from the GitHub API, so whether this commit already passed a full simulator run is unknown. Re-run this job." >&2
  exit 1
}

# Each call returns its own status: errexit does not reach a function called
# from a condition.
candidates() {
  gh api "repos/$GH_REPO/actions/workflows/mobile.yml/runs?head_sha=$sha&status=completed&per_page=100" --paginate \
    --jq '.workflow_runs[] | select(.event == "schedule" or .event == "workflow_dispatch") | "\(.id) \(.html_url)"' ||
    return 1
  gh api "repos/$GH_REPO/actions/workflows/mobile-testflight.yml/runs?head_sha=$sha&per_page=100" --paginate \
    --jq '.workflow_runs[] | "\(.id) \(.html_url)"' ||
    return 1
}

runs=$(candidates) || lookup_failed "list the runs of $sha"

while read -r id url; do
  [ -n "$id" ] || continue
  # "<conclusion> <part> <of>" for each part job of the run's latest attempt,
  # and "<conclusion> checks" for its checks job.
  parts=$(gh api "repos/$GH_REPO/actions/runs/$id/jobs" --paginate --jq ".jobs[]
    | select(.conclusion != \"skipped\")
    | if (.name | contains(\"$FULL_PART\")) then
        (.name | capture(\"part (?<k>[0-9]+) of (?<n>[0-9]+)\")) as \$p
        | \"\(.conclusion // \"none\") \(\$p.k) \(\$p.n)\"
      elif (.name | contains(\"$CHECKS_JOB\")) then
        \"\(.conclusion // \"none\") checks\"
      else empty end") || lookup_failed "list the jobs of run $id"
  [ -n "$parts" ] || continue
  if awk '
      $1 != "success" { bad = 1 }
      $2 == "checks" { checks = 1; next }
      { seen[$2] = 1; if (n == "") n = $3; else if ($3 != n) bad = 1 }
      END {
        if (bad || !checks || n == "") exit 1
        for (k = 1; k <= n; k++) if (!(k in seen)) exit 1
      }' <<<"$parts"; then
    echo "every part and the checks of the full run at $url passed" >&2
    echo "passed=true"
    exit 0
  fi
done <<<"$runs"

echo "no passed full simulator run of $sha" >&2
echo "passed=false"
