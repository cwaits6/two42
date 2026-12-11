#!/usr/bin/env bash
# Records again: builds the seeded Rock on a GitHub runner from the branch
# given (the one checked out by default), waits for it, and replaces
# recordings/ with what that Rock answered. The branch must be on GitHub.
# Review the diff and commit it. The run skips its comparison with the
# committed recordings, which a reply that has changed would fail.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
branch="${1:-$(git rev-parse --abbrev-ref HEAD)}"
workflow="rock-runner-proof.yml"

before="$(gh run list --workflow "$workflow" --branch "$branch" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // 0')"
gh workflow run "$workflow" --ref "$branch" -f compare=false
run="$before"
for _ in $(seq 1 30); do
  sleep 4
  run="$(gh run list --workflow "$workflow" --branch "$branch" --event workflow_dispatch --limit 1 --json databaseId --jq '.[0].databaseId // 0')"
  [ "$run" != "$before" ] && break
done
if [ "$run" = "$before" ]; then
  echo "The run didn't start; look at: gh run list --workflow $workflow" >&2
  exit 1
fi

echo "Recording in run $run."
gh run watch "$run" --exit-status --interval 30

fresh="$(mktemp -d)"
trap 'rm -rf "$fresh"' EXIT
gh run download "$run" --name rock-recordings --dir "$fresh"
rm -rf "$here/recordings"
mkdir -p "$here/recordings"
cp "$fresh"/*.json "$here/recordings/"
node --test "$here/recordings.check.mjs"
echo "Recordings replaced from run $run: $(gh run view "$run" --json url --jq .url)"
