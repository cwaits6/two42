#!/usr/bin/env bash
# npm run ios:check -- [GROUP ...]: the pull request's simulator check on this
# Mac. Builds the demo app for the iOS Simulator once per native fingerprint,
# as CI does, and after that only replaces its JavaScript
# (scripts/ios-swap-bundle.sh). Then .maestro/run-devices.sh creates a fresh
# standard iPhone simulator, runs the tab flow and the named flow groups once,
# as a leader, at the default text size in light mode, and deletes it. With
# no group named, the paths this branch changes against origin/main, committed
# or not, choose them, by the same table as a pull request.
# When the flows have run, scripts/ios-check-status.sh posts the result as the
# commit status "iOS simulator (local)" on the commit HEAD was when the check
# began, or says why it does not; IOS_CHECK_STATUS=off skips that. A check
# that stops before the flows posts nothing.
# Needs Xcode, jq, and openjdk@21 from Homebrew. Screenshots land in
# build/ios-check/run/screenshots.
set -euo pipefail

cd "$(dirname "$0")/.."
started=$(date +%s)
step_started=$started
steps=
# Records how long the step just finished took.
step() {
  local now
  now=$(date +%s)
  steps="$steps$(printf '%-28s %d:%02d' "$1" $(((now - step_started) / 60)) $(((now - step_started) % 60)))
"
  step_started=$now
}

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export JAVA_HOME="${JAVA_HOME:-$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home}"

groups=
if [ $# -gt 0 ]; then
  groups="$*"
  # Refuses an unknown group before anything is built.
  .maestro/run-devices.sh --groups "$groups" --dry-run >/dev/null
fi

cache_root="${XDG_CACHE_HOME:-$HOME/.cache}"

# Every worktree shares the saved apps and the simulator names, so one check
# runs at a time.
# The kernel drops the lock when the check ends, so none is ever left behind.
lock="$cache_root/two42-ios-check/lockfile"
mkdir -p "$(dirname "$lock")"
if [ -z "${IOS_CHECK_LOCKED:-}" ]; then
  status=0
  IOS_CHECK_LOCKED=1 /usr/bin/lockf -s -k -t 0 "$lock" bash scripts/ios-local-check.sh "$@" || status=$?
  # 75 is lockf's "already locked".
  [ "$status" != 75 ] || echo "Another ios:check is running; wait for it to finish." >&2
  exit "$status"
fi

# Keep in step with MAESTRO_VERSION and MAESTRO_SHA256 in .github/workflows/mobile.yml.
maestro_version=cli-2.13.0
maestro_sha256=ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff
maestro_home="$cache_root/two42-maestro/$maestro_version"
if [ ! -x "$maestro_home/maestro/bin/maestro" ]; then
  mkdir -p "$maestro_home"
  curl -fsSL -o "$maestro_home/maestro.zip" \
    "https://github.com/mobile-dev-inc/maestro/releases/download/$maestro_version/maestro.zip"
  echo "$maestro_sha256  $maestro_home/maestro.zip" | shasum -a 256 -c -
  unzip -q -o "$maestro_home/maestro.zip" -d "$maestro_home"
fi
export PATH="$maestro_home/maestro/bin:$PATH"
export MAESTRO_CLI_NO_ANALYTICS=1
export MAESTRO_DRIVER_STARTUP_TIMEOUT="${MAESTRO_DRIVER_STARTUP_TIMEOUT:-120000}"

# The same values as the workflow's simulator job: they are part of the
# fingerprint and compiled into the JavaScript. The Supabase values are never
# called in demo mode.
export EXPO_PUBLIC_DEMO_MODE=1
export EXPO_PUBLIC_NO_KEYCHAIN=1
export EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co
export EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=ci-placeholder
export EXPO_PUBLIC_API_URL=https://two42.io

# Taken before anything is built, so the status names what was tested even if
# the checkout changes while the flows run.
tested_sha=$(git rev-parse HEAD)
dirty_at_start=
[ -z "$(git -C "$(git rev-parse --show-toplevel)" status --porcelain)" ] || dirty_at_start=1

[ -d node_modules ] || npm ci
step "npm ci"

# Raise it when the xcodebuild arguments below change, so an .app built the
# old way is never reused. The Xcode build is part of the key too.
recipe=1
hash=$(node_modules/.bin/fingerprint fingerprint:generate --platform ios | jq -er .hash)
xcode=$(xcodebuild -version | awk '/Build version/ { print $3 }')
saved="$cache_root/two42-ios-check/$recipe-$xcode-$hash"
echo "native fingerprint: $hash"
step "fingerprint"

out=build/ios-check
rm -rf "$out"
mkdir -p "$out/app"
if [ -x "$saved/two42.app/two42" ] && [ -f "$saved/two42.app/Info.plist" ]; then
  path="bundle swap (the saved simulator app matches this native fingerprint)"
  echo "build path: $path"
  ditto "$saved/two42.app" "$out/app/two42.app"
  scripts/ios-swap-bundle.sh "$out/app/two42.app"
  step "bundle swap"
else
  path="full native build (no simulator app is saved for this native fingerprint)"
  echo "build path: $path"
  npx expo prebuild --platform ios --clean
  step "generate the iOS project"
  set -o pipefail
  xcodebuild \
    -workspace ios/two42.xcworkspace \
    -scheme two42 \
    -configuration Release \
    -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath build/ios-derived \
    CODE_SIGNING_ALLOWED=NO \
    build | tail -n 50
  ditto build/ios-derived/Build/Products/Release-iphonesimulator/two42.app "$out/app/two42.app"
  # Written beside the final folder and then moved, so an interrupted copy is
  # never taken for a saved app.
  rm -rf "$saved.partial"
  mkdir -p "$saved.partial"
  ditto "$out/app/two42.app" "$saved.partial/two42.app"
  rm -rf "$saved"
  mv "$saved.partial" "$saved"
  step "native build"
fi

# A simulator left behind by an interrupted check.
xcrun simctl list devices -j |
  jq -r '.devices[][] | select(.name | startswith("ios-check-")) | .udid' |
  while read -r udid; do
    xcrun simctl shutdown "$udid" 2>/dev/null || true
    xcrun simctl delete "$udid" || true
  done

if [ -n "$groups" ]; then
  selection=(--groups "$groups")
else
  # Paths from the repository root, as a pull request lists them.
  root=$(git rev-parse --show-toplevel)
  base=$(git -C "$root" merge-base origin/main HEAD)
  {
    git -C "$root" diff --name-only --no-renames "$base"
    git -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$out/changed-paths"
  {
    git -C "$root" diff --name-only --no-renames --diff-filter=A "$base"
    git -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$out/added-paths"
  echo "changed paths against origin/main:"
  sed 's/^/  /' "$out/changed-paths"
  selection=(--changed "$out/changed-paths" --added "$out/added-paths")
fi

failed=0
SIM_PREFIX=ios-check .maestro/run-devices.sh "${selection[@]}" "$out/app/two42.app" "$out/run" || failed=1
step "simulator flows"

total=$(($(date +%s) - started))
echo
echo "build path: $path"
printf '%s' "$steps"
printf '%-28s %d:%02d\n' total $((total / 60)) $((total % 60))
grep -E '^flows:|retrying|failed' "$out/run/devices.txt" || true
if [ "$failed" = 0 ]; then
  result=passed
  echo "result: passed"
else
  result=failed
  echo "result: failed; Maestro's output is in $out/run"
fi
echo "Screenshots: $out/run/screenshots"
if [ "${IOS_CHECK_STATUS:-}" != off ]; then
  IOS_CHECK_DIRTY_AT_START=$dirty_at_start scripts/ios-check-status.sh "$tested_sha" "$result" "$out" "$@" ||
    echo "not posting the status: scripts/ios-check-status.sh stopped early"
fi
exit "$failed"
