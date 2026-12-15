#!/usr/bin/env bash
# Checks when ios-check-status.sh posts the "iOS simulator (local)" status and
# when it refuses, in throwaway repositories with a stand-in origin and a
# stand-in gh that records the post instead of making it. The flows come from
# the real .maestro/run-devices.sh --dry-run, which touches no simulator, so
# nothing here waits on or disturbs a running ios:check.
# Usage: ios-check-status.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MOBILE="$(cd "$HERE/.." && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

mkdir -p "$tmp/bin"
cat >"$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
set -euo pipefail
[ ! -f "$POSTS.fail" ] || { echo "gh: HTTP 403: Resource not accessible" >&2; exit 1; }
{ printf '%s\t' "$@"; echo; } >>"$POSTS"
GH
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" GH_REPO=owner/repo
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.test
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.test
unset DRY_RUN IOS_CHECK_DIRTY_AT_START

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

# fresh NAME: a repository with the scripts under mobile/, a main branch
# pushed to a bare origin, and a branch "work" checked out on top of it.
fresh() {
  REPO="$tmp/$1/repo"
  export POSTS="$tmp/$1/posts"
  mkdir -p "$REPO/mobile/scripts"
  : >"$POSTS"
  git init -q --bare "$tmp/$1/origin.git"
  git -C "$REPO" init -q -b main
  git -C "$REPO" config commit.gpgsign false
  cp -R "$MOBILE/.maestro" "$REPO/mobile/.maestro"
  cp "$HERE/ios-check-status.sh" "$REPO/mobile/scripts/"
  printf '/build\n' >"$REPO/mobile/.gitignore"
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m base
  git -C "$REPO" remote add origin "$tmp/$1/origin.git"
  git -C "$REPO" push -q origin main
  git -C "$REPO" checkout -q -b work
}

# change PATH...: commits a change to each path on the work branch.
change() {
  local path
  for path in "$@"; do
    mkdir -p "$REPO/$(dirname "$path")"
    echo changed >>"$REPO/$path"
  done
  git -C "$REPO" add -A
  git -C "$REPO" commit -q -m change
}
push() { git -C "$REPO" push -q origin "HEAD:refs/${1:-heads/work}"; }
head_sha() { git -C "$REPO" rev-parse HEAD; }
# ran FLOWS: the devices.txt a check that ran FLOWS leaves.
ran() {
  mkdir -p "$REPO/mobile/build/ios-check/run"
  printf 'iOS runtime: test\nflows: %s\n' "$1" >"$REPO/mobile/build/ios-check/run/devices.txt"
}
# status SHA RESULT [GROUP ...]: the script's output, run from mobile/.
status() {
  (cd "$REPO/mobile" && scripts/ios-check-status.sh "$1" "$2" build/ios-check "${@:3}" 2>&1)
}
posts() { grep -c . "$POSTS" || true; }
posted() { grep -cF -- "$1" "$POSTS" || true; }

# Paths the table in .maestro/run-devices.sh gives one group each.
LINKS=mobile/src/screens/links/LinkScreen.tsx
PRAYER=mobile/src/screens/prayer/PrayerScreen.tsx

fresh posts-passed
change "$LINKS"
push
ran "tabs links"
out=$(status "$(head_sha)" passed)
check "a clean, pushed commit posts one status" 1 "$(posts)"
check "the status is posted on the tested commit" 1 "$(posted "repos/owner/repo/statuses/$(head_sha)")"
check "the status has the local context" 1 "$(posted "context=iOS simulator (local)")"
check "a passed check posts success" 1 "$(posted "state=success")"
check "the description names the flow groups run" 1 "$(posted "description=Passed: tabs links")"
check "it says what it posted" 1 "$(grep -c '^posted the status' <<<"$out" || true)"

fresh posts-failed
change "$LINKS"
push
ran "tabs links"
status "$(head_sha)" failed >/dev/null
check "a failed check posts failure" 1 "$(posted "state=failure")"
check "the failure names the flow groups run" 1 "$(posted "description=Failed: tabs links")"

fresh refuses-dirty
change "$LINKS"
push
ran "tabs links"
echo edit >>"$REPO/$LINKS"
out=$(status "$(head_sha)" passed)
check "a changed file stops the post" 0 "$(posts)"
check "it says the tree has uncommitted changes" 1 \
  "$(grep -c '^not posting the status: the working tree has uncommitted changes' <<<"$out" || true)"

fresh refuses-untracked
change "$LINKS"
push
ran "tabs links"
echo new >"$REPO/mobile/src/new.ts"
status "$(head_sha)" passed >/dev/null
check "a file not yet added stops the post" 0 "$(posts)"

fresh refuses-dirty-at-start
change "$LINKS"
push
ran "tabs links"
out=$(IOS_CHECK_DIRTY_AT_START=1 status "$(head_sha)" passed)
check "a tree that was dirty when the check began stops the post" 0 "$(posts)"
check "it says the tree was dirty when the check began" 1 \
  "$(grep -c 'uncommitted changes when the check began' <<<"$out" || true)"

fresh refuses-unpushed
change "$LINKS"
ran "tabs links"
out=$(status "$(head_sha)" passed)
check "a commit that is not pushed stops the post" 0 "$(posts)"
check "it says the commit is not on origin" 1 \
  "$(grep -c 'is not the tip of a branch or pull request on origin' <<<"$out" || true)"

fresh refuses-behind-origin
change "$LINKS"
push
change "$LINKS"
ran "tabs links"
status "$(head_sha)" passed >/dev/null
check "a commit ahead of the pushed branch stops the post" 0 "$(posts)"

fresh refuses-moved
change "$LINKS"
push
tested=$(head_sha)
change "$LINKS"
push
ran "tabs links"
out=$(status "$tested" passed)
check "HEAD moving during the check stops the post" 0 "$(posts)"
check "it says HEAD moved" 1 "$(grep -c '^not posting the status: HEAD moved' <<<"$out" || true)"

fresh refuses-no-origin
change "$LINKS"
push
ran "tabs links"
git -C "$REPO" remote set-url origin "$tmp/nowhere.git"
out=$(status "$(head_sha)" passed)
check "an origin that can't be read stops the post" 0 "$(posts)"
check "it says origin could not be read" 1 "$(grep -c 'origin could not be read' <<<"$out" || true)"

fresh covers
change "$LINKS"
push
ran "tabs links"
status "$(head_sha)" passed links >/dev/null
check "a named group that covers the changed paths posts" 1 "$(posted "state=success")"

fresh covers-more
change "$LINKS"
push
ran "tabs links prayer"
status "$(head_sha)" passed links prayer >/dev/null
check "naming more groups than the changes call for posts" 1 "$(posts)"

fresh covers-all
change "$LINKS" "$PRAYER"
push
ran "tabs every group"
status "$(head_sha)" failed all >/dev/null
check "the group all covers any change" 1 "$(posted "state=failure")"

fresh partial
change "$LINKS" "$PRAYER"
push
ran "tabs links"
out=$(status "$(head_sha)" passed links)
check "a named group that leaves out a changed path's flows stops the post" 0 "$(posts)"
check "it names the flow left out" 1 "$(grep -c 'leave out flows.*prayer.yaml' <<<"$out" || true)"
out=$(status "$(head_sha)" failed links)
check "a partial run that failed is not posted either" 0 "$(posts)"

fresh partial-every-group
change mobile/package.json
push
ran "tabs links"
status "$(head_sha)" passed links >/dev/null
check "one group does not cover a change that calls for every group" 0 "$(posts)"

fresh fork-commit
change "$LINKS"
push pull/7/head
ran "tabs links"
status "$(head_sha)" passed >/dev/null
check "a fork's commit that is a pull request's tip on origin posts" 1 "$(posts)"

fresh long
change "$LINKS"
push
ran "tabs $(printf 'group-%02d ' $(seq 1 30))"
status "$(head_sha)" passed >/dev/null
description=$(tr '\t' '\n' <"$POSTS" | sed -n 's/^description=//p')
check "a long description is cut to GitHub's 140 characters" 140 "${#description}"

fresh no-flows
change "$LINKS"
push
out=$(status "$(head_sha)" passed)
check "a run that recorded no flows stops the post" 0 "$(posts)"

fresh dry
change "$LINKS"
push
ran "tabs links"
out=$(DRY_RUN=1 status "$(head_sha)" passed)
check "a dry run posts nothing" 0 "$(posts)"
check "a dry run prints the post" 1 "$(grep -c '^would run: gh api -X POST repos/owner/repo/statuses/' <<<"$out" || true)"

fresh post-fails
change "$LINKS"
push
ran "tabs links"
touch "$POSTS.fail"
code=0
out=$(status "$(head_sha)" passed) || code=$?
check "a post GitHub refuses leaves the check's result alone" 0 "$code"
check "it says the post failed" 1 "$(grep -c '^not posting the status: gh could not post' <<<"$out" || true)"

fresh origin-repo
change "$LINKS"
push
ran "tabs links"
git -C "$REPO" remote set-url --push origin "$tmp/origin-repo/origin.git"
git -C "$REPO" config "url.$tmp/origin-repo/origin.git.insteadOf" "git@github.com:someone/app.git"
git -C "$REPO" remote set-url origin "git@github.com:someone/app.git"
(unset GH_REPO; status "$(head_sha)" passed >/dev/null)
check "without GH_REPO the repository is origin's" 1 "$(posted "repos/someone/app/statuses/")"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
