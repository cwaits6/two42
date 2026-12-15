#!/usr/bin/env bash
# Posts the result of npm run ios:check as the commit status
# "iOS simulator (local)" on the commit it tested, so a pull request from a
# branch in this repository shows a simulator result without a GitHub Mac.
# It posts only when the result belongs to what the pull request holds, and
# otherwise prints "not posting the status: <reason>":
# - the working tree was clean when the check began and still is;
# - HEAD is still SHA, the commit recorded when the check began;
# - SHA is the tip of a branch or of a pull request on origin (a fork's commit
#   counts once a maintainer has checked the pull request out);
# - with GROUPs named, they run every flow the paths the commit changes
#   against origin/main call for. Both lists come from
#   .maestro/run-devices.sh, as the workflow's do, so this and a GitHub run
#   choose the same flows. With no GROUP the check chose from those paths
#   itself.
# RESULT is passed or failed; OUT is the check's output folder, whose
# run/devices.txt names the flows it ran. It always exits 0: the check's own
# exit code is the flow result. Needs gh signed in with access to commit
# statuses; the repository is GH_REPO, or origin's. With DRY_RUN=1 it prints
# the gh command that would post and posts nothing.
# Usage: ios-check-status.sh SHA passed|failed OUT [GROUP ...]
set -euo pipefail

CONTEXT="iOS simulator (local)"

[ $# -ge 3 ] || {
  echo "Usage: ios-check-status.sh SHA passed|failed OUT [GROUP ...]" >&2
  exit 2
}
sha=$1 result=$2 out=$3
shift 3
groups="$*"
case "$result" in
  passed) state=success word=Passed ;;
  failed) state=failure word=Failed ;;
  *)
    echo "ios-check-status.sh: the result is passed or failed, not $result" >&2
    exit 2
    ;;
esac

HERE="$(cd "$(dirname "$0")" && pwd)"
RUN_DEVICES="$HERE/../.maestro/run-devices.sh"

refuse() {
  echo "not posting the status: $1"
  exit 0
}

root=$(git rev-parse --show-toplevel)

[ -z "${IOS_CHECK_DIRTY_AT_START:-}" ] ||
  refuse "the working tree had uncommitted changes when the check began, so the result is not the commit's. Commit, push and run it again."
[ -z "$(git -C "$root" status --porcelain)" ] ||
  refuse "the working tree has uncommitted changes, so the result is not the commit's. Commit, push and run it again."
head=$(git -C "$root" rev-parse HEAD)
[ "$head" = "$sha" ] ||
  refuse "HEAD moved from ${sha:0:8} to ${head:0:8} while the check ran."

remote=$(git -C "$root" ls-remote origin 2>/dev/null) ||
  refuse "origin could not be read, so whether ${sha:0:8} is pushed is unknown."
awk -v sha="$sha" '$1 == sha && ($2 ~ /^refs\/heads\// || $2 ~ /^refs\/pull\/[0-9]+\/head$/) { found = 1 } END { exit !found }' <<<"$remote" ||
  refuse "${sha:0:8} is not the tip of a branch or pull request on origin. Push it and run the check again."

flows=
[ ! -f "$out/run/devices.txt" ] || flows=$(sed -n 's/^flows: //p' "$out/run/devices.txt" | head -n 1)
[ -n "$flows" ] || refuse "$out/run/devices.txt names no flows, so the run chose none."

if [ -n "$groups" ]; then
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  # A stale origin/main only makes the list of changed paths longer.
  git -C "$root" fetch -q origin main 2>/dev/null || true
  base=$(git -C "$root" merge-base origin/main "$sha") ||
    refuse "$sha has no commit in common with origin/main, so the flows its changes call for are unknown."
  git -C "$root" diff --name-only --no-renames "$base" "$sha" >"$tmp/changed"
  git -C "$root" diff --name-only --no-renames --diff-filter=A "$base" "$sha" >"$tmp/added"
  "$RUN_DEVICES" --changed "$tmp/changed" --added "$tmp/added" --dry-run >"$tmp/needed" 2>"$tmp/needed-flows" ||
    refuse "the flows the changed paths call for could not be listed."
  "$RUN_DEVICES" --groups "$groups" --dry-run >"$tmp/ran" 2>/dev/null ||
    refuse "the flows of $groups could not be listed."
  missing=$(grep -vxFf "$tmp/ran" "$tmp/needed" | awk '{ print $3 }' | sort -u | tr '\n' ' ' || true)
  [ -z "$missing" ] ||
    refuse "the groups named ($groups) leave out flows this commit's changes call for: ${missing% }. A pull request would run $(sed -n 's/^flows: //p' "$tmp/needed-flows" | head -n 1). Run npm run ios:check with no group named."
fi

if [ -n "${GH_REPO:-}" ]; then
  repo=$GH_REPO
else
  url=$(git -C "$root" config --get remote.origin.url)
  repo=$(sed -E 's#^(https?://|ssh://)?(git@)?[^/:]+[:/]##; s#\.git$##' <<<"$url")
fi
case "$repo" in
  */*/* | /* | */ | "") refuse "origin ($repo) does not name a GitHub repository; set GH_REPO to owner/name." ;;
  */*) ;;
  *) refuse "origin ($repo) does not name a GitHub repository; set GH_REPO to owner/name." ;;
esac

# GitHub refuses a description over 140 characters.
description="$word: $flows"
[ ${#description} -le 140 ] || description="${description:0:137}..."

post=(api -X POST "repos/$repo/statuses/$sha" -f "context=$CONTEXT" -f "state=$state" -f "description=$description")
if [ "${DRY_RUN:-}" = 1 ]; then
  printf 'would run: gh'
  printf ' %q' "${post[@]}"
  printf '\n'
elif gh "${post[@]}" >/dev/null; then
  echo "posted the status \"$CONTEXT\" on ${sha:0:8}: $state ($description)"
else
  echo "not posting the status: gh could not post it on ${sha:0:8} (see the error above). The result stands; post it by hand or run the check again."
fi
