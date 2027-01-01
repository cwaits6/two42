#!/usr/bin/env bash
# npm run ios:check -- [GROUP ...]: the pull request's simulator check on this
# Mac. Builds the demo app for the iOS Simulator once per native fingerprint,
# as CI does, and after that only replaces its JavaScript
# (scripts/ios-swap-bundle.sh). Then .maestro/run-devices.sh creates a fresh
# standard iPhone simulator, runs the tab flow and the named flow groups once,
# as a leader, at the default text size in light mode, and deletes it. With
# no group named, the paths this branch changes against origin/main, committed
# or not, choose them, by the same table as a pull request, except that a
# shared file under src/ does not add every group (run-devices.sh --touched).
# A branch that changes nothing the iPhone app is made from (iphone-paths.sh)
# passes at once and runs nothing.
# One phone check runs at a time on a Mac, this one or npm run android:check:
# IOS_CHECK_WAIT is how many seconds to wait in line for another to finish, 0
# when unset.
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

# Writes changed-paths and added-paths in the folder $1: what this branch
# changes against origin/main, committed or not, that can reach the iPhone app.
# Paths are from the repository root, as a pull request lists them: quotePath
# is git's default, which this Mac's own settings may turn off.
list_changes() {
  local root base
  root=$(git rev-parse --show-toplevel)
  base=$(git -C "$root" merge-base origin/main HEAD)
  {
    git -c core.quotePath=true -C "$root" diff --name-only --no-renames "$base"
    git -c core.quotePath=true -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$1/all-paths"
  {
    git -c core.quotePath=true -C "$root" diff --name-only --no-renames --diff-filter=A "$base"
    git -c core.quotePath=true -C "$root" ls-files --others --exclude-standard
  } | sort -u >"$1/added-paths"
  # The workflow file starts GitHub's job; this check never reads it.
  scripts/iphone-paths.sh "$1/all-paths" | { grep -vxF .github/workflows/mobile.yml || true; } >"$1/changed-paths"
}

# Before the wait in line and the build, neither of which this change needs.
if [ -z "$groups" ] && [ -z "${IOS_CHECK_LOCKED:-}" ]; then
  lists=$(mktemp -d)
  list_changes "$lists"
  if [ ! -s "$lists/changed-paths" ]; then
    rm -rf "$lists"
    echo "Nothing this branch changes can reach the iPhone app, so no simulator runs."
    echo "result: passed"
    exit 0
  fi
  rm -rf "$lists"
fi

cache_root="${XDG_CACHE_HOME:-$HOME/.cache}"

# One phone check runs at a time on a Mac, iPhone or Android, in any worktree
# (scripts/phone-check-turn.sh): they share the saved apps and the device
# names, and two at once slow each other.
if [ -z "${IOS_CHECK_LOCKED:-}" ]; then
  IOS_CHECK_LOCKED=1 exec scripts/phone-check-turn.sh "${IOS_CHECK_WAIT:-0}" bash scripts/ios-local-check.sh "$@"
fi

# shellcheck source=mobile/scripts/stop-tree.sh
. scripts/stop-tree.sh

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
  # CocoaPods crashes unless the locale is UTF-8, and a shell started without a
  # terminal has none. LC_ALL and LC_CTYPE would each override LANG.
  unset LC_ALL LC_CTYPE
  export LANG=en_US.UTF-8
  npx expo prebuild --platform ios --clean
  node scripts/check-native-patches.js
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
  list_changes "$out"
  echo "changed paths against origin/main that can reach the iPhone app:"
  sed 's/^/  /' "$out/changed-paths"
  selection=(--changed "$out/changed-paths" --added "$out/added-paths")
  selection+=(--touched)
fi

failed=0
SIM_PREFIX=ios-check .maestro/run-devices.sh "${selection[@]}" "$out/app/two42.app" "$out/run" <&0 &
wait_or_stop $! || failed=1
step "simulator flows"

total=$(($(date +%s) - started))
echo
echo "build path: $path"
printf '%s' "$steps"
printf '%-28s %d:%02d\n' total $((total / 60)) $((total % 60))
grep -E '^flows:|retrying|failed' "$out/run/devices.txt" || true
if [ "$failed" = 0 ]; then
  echo "result: passed"
else
  echo "result: failed; Maestro's output is in $out/run"
fi
echo "Screenshots: $out/run/screenshots"
exit "$failed"
