#!/usr/bin/env bash
# Checks which changes start the macOS jobs: the simulator job in
# .github/workflows/mobile.yml and the iOS library job in
# .github/workflows/mobile-mls-binaries.yml. The patterns are read from the
# workflows, so a pattern changed there is the one checked here. Needs no Mac.
# Usage: paths-changed.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORKFLOWS="$HERE/../../.github/workflows"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

# patterns WORKFLOW NAME: the value of the workflow's NAME_PATHS variable.
patterns() {
  sed -n "s/^ *$2_PATHS: *\"\(.*\)\" *$/\1/p" "$WORKFLOWS/$1"
}

# expect WANT WORKFLOW NAME PATH...: a change to exactly these paths.
expect() {
  local want=$1 workflow=$2 name=$3 got list
  shift 3
  printf '%s\n' "$@" >"$tmp/changed"
  list=$(patterns "$workflow" "$name")
  if [ -z "$list" ]; then
    echo "FAILED: $workflow sets no ${name}_PATHS"
    failures=$((failures + 1))
    return
  fi
  # shellcheck disable=SC2086 # the list is patterns separated by spaces
  got=$(set -f; "$HERE/paths-changed.sh" "$tmp/changed" $list)
  if [ "$got" = "$want" ]; then
    echo "ok: $name is $want for $*"
  else
    echo "FAILED: $name should be $want for $*, but it is $got"
    failures=$((failures + 1))
  fi
}

# The web folders start the workflow for its Linux checks, never a Mac.
expect false mobile.yml APP app/g/page.tsx
expect false mobile.yml APP components/events/EventsPageClient.tsx
expect false mobile.yml APP lib/names.ts lib/supabase/database.types.ts
expect false mobile.yml APP supabase/functions/_shared/expo-push.ts supabase/seed.sql
expect false mobile.yml APP docs-site/content/docs/use/prayer.mdx
expect false mobile.yml APP .release-please-manifest.json
expect false mobile.yml APP .github/workflows/test.yml
expect false mobile.yml APP mobile-notes/readme.md app/mobile/page.tsx

expect true mobile.yml APP mobile/src/app/index.tsx
expect true mobile.yml APP mobile/package-lock.json
expect true mobile.yml APP mobile/.maestro/tabs.yaml
expect true mobile.yml APP .github/workflows/mobile.yml
expect true mobile.yml APP .github/workflows/mobile-android-app.yml
expect true mobile.yml APP app/g/page.tsx lib/names.ts mobile/src/shared/names.ts

# Git writes a path with a character outside ASCII in quotes, escaped.
expect true mobile.yml APP '"mobile/assets/caf\303\251.png"'
expect true mobile.yml APP app/g/page.tsx '"docs-site/public/caf\303\251.png"'

MLS=mobile/modules/two42-mls
expect false mobile-mls-binaries.yml IOS "$MLS/build-android.sh"
expect true mobile-mls-binaries.yml IOS "$MLS/build-ios.sh"
expect true mobile-mls-binaries.yml IOS "$MLS/rust/src/lib.rs"
expect true mobile-mls-binaries.yml IOS "$MLS/rust/Cargo.lock"
expect true mobile-mls-binaries.yml IOS "$MLS/compare-checksums.sh"
expect true mobile-mls-binaries.yml IOS "$MLS/checksums.txt"
expect true mobile-mls-binaries.yml IOS "$MLS/ios/Frameworks/Two42MlsCore.xcframework/ios-arm64/libtwo42_mls_core.a"
expect true mobile-mls-binaries.yml IOS "$MLS/ios/Frameworks/Two42MlsCore.xcframework/Info.plist"
expect false mobile-mls-binaries.yml IOS "$MLS/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so"
expect false mobile-mls-binaries.yml IOS "$MLS/ios/src/Two42MlsModule.swift"
expect true mobile-mls-binaries.yml IOS .github/workflows/mobile-mls-binaries.yml
expect true mobile-mls-binaries.yml IOS "$MLS/build-android.sh" "$MLS/rust/build.rs"

expect true mobile-mls-binaries.yml IOS "\"$MLS/rust/src/caf\\303\\251.rs\""

expect false mobile-mls-binaries.yml ANDROID "$MLS/build-ios.sh"
expect true mobile-mls-binaries.yml ANDROID "$MLS/build-android.sh"
expect true mobile-mls-binaries.yml ANDROID "$MLS/rust/src/lib.rs"
expect true mobile-mls-binaries.yml ANDROID "$MLS/checksums.txt"
expect true mobile-mls-binaries.yml ANDROID "$MLS/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so"
expect false mobile-mls-binaries.yml ANDROID "$MLS/ios/Frameworks/Two42MlsCore.xcframework/ios-arm64/libtwo42_mls_core.a"
expect true mobile-mls-binaries.yml ANDROID .github/workflows/mobile-mls-binaries.yml

expect false mobile-mls-binaries.yml IOS mobile/scripts/licenses/rust.js
expect false mobile-mls-binaries.yml ANDROID mobile/scripts/licenses/rust.js
expect true mobile-mls-binaries.yml NOTICES mobile/scripts/licenses/rust.js
expect true mobile-mls-binaries.yml NOTICES mobile/scripts/licenses/notices.js
expect false mobile-mls-binaries.yml NOTICES mobile/scripts/licenses/generate.js

# What makes the committed library out of date: the crate, never a build
# script or a built file.
expect true mobile-mls-binaries.yml LIBRARY "$MLS/rust/Cargo.lock"
expect true mobile-mls-binaries.yml LIBRARY "$MLS/rust/Cargo.toml"
expect true mobile-mls-binaries.yml LIBRARY "$MLS/rust/src/lib.rs"
expect false mobile-mls-binaries.yml LIBRARY "$MLS/build-ios.sh"
expect false mobile-mls-binaries.yml LIBRARY "$MLS/checksums.txt"
expect false mobile-mls-binaries.yml LIBRARY "$MLS/ios/Frameworks/Two42MlsCore.xcframework/Info.plist"
expect false mobile-mls-binaries.yml LIBRARY mobile/package-lock.json

# A change that could not be listed runs the job.
got=$("$HERE/paths-changed.sh" "$tmp/no-such-list" "mobile/*")
if [ "$got" = true ]; then
  echo "ok: a missing list is true"
else
  echo "FAILED: a missing list should be true, but it is $got"
  failures=$((failures + 1))
fi

: >"$tmp/empty"
got=$("$HERE/paths-changed.sh" "$tmp/empty" "mobile/*")
if [ "$got" = false ]; then
  echo "ok: an empty list is false"
else
  echo "FAILED: an empty list should be false, but it is $got"
  failures=$((failures + 1))
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
