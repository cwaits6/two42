#!/usr/bin/env bash
# Checks when the bot commits a rebuilt encryption library to a Renovate pull
# request (library-stale.sh). The patterns and the bot's address are read
# from .github/workflows/mobile-mls-binaries.yml, so the ones checked here
# are the ones the workflow uses.
# Usage: library-stale.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORKFLOW="$HERE/../../.github/workflows/mobile-mls-binaries.yml"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

LIBRARY_PATHS=$(sed -n 's/^ *LIBRARY_PATHS: *"\(.*\)" *$/\1/p' "$WORKFLOW")
BOT=$(sed -n 's/^ *BOT_EMAIL: *"\(.*\)" *$/\1/p' "$WORKFLOW")
export LIBRARY_PATHS
if [ -z "$LIBRARY_PATHS" ] || [ -z "$BOT" ]; then
  echo "FAILED: the workflow sets no LIBRARY_PATHS or no BOT_EMAIL"
  exit 1
fi

RENOVATE="29139614+renovate[bot]@users.noreply.github.com"
PERSON="person@example.com"
MLS=mobile/modules/two42-mls
LICENSES="$MLS/rust/licenses.json"
LIBRARY=("$MLS/checksums.txt"
  "$MLS/ios/Frameworks/Two42MlsCore.xcframework/ios-arm64/libtwo42_mls_core.a"
  "$MLS/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so")

# The paths the pull request changes; set before each group of cases.
pr() {
  printf '%s\n' "$@" >"$tmp/changed"
}

# expect WANT WHAT AUTHOR PATH...: a head commit by AUTHOR that changes exactly these paths.
expect() {
  local want=$1 what=$2 author=$3 got
  shift 3
  if [ $# -gt 0 ]; then printf '%s\n' "$@" >"$tmp/head"; else : >"$tmp/head"; fi
  got=$("$HERE/library-stale.sh" "$tmp/changed" "$author" "$tmp/head" "$BOT" | head -n 1)
  if [ "$got" = "$want" ]; then
    echo "ok: $want for $what"
  else
    echo "FAILED: should be $want for $what, but it is $got"
    failures=$((failures + 1))
  fi
}

# A pull request that leaves the crate alone never gets a library commit.
pr package-lock.json mobile/package-lock.json
expect false "an update outside the crate" "$RENOVATE" package-lock.json
pr "$MLS/build-ios.sh" "$MLS/checksums.txt" "$MLS/ios/Frameworks/Two42MlsCore.xcframework/Info.plist"
expect false "a build script and built files alone" "$PERSON" "$MLS/build-ios.sh"
pr '"mobile/modules/two42-mls/rust/src/caf\303\251.rs"' package-lock.json
expect false "a path git wrote in quotes" "$RENOVATE" package-lock.json

# An update of the crate's dependencies: Renovate's commit, the bot's license
# list, the bot's phone number files, then the library built from that head.
pr "$MLS/rust/Cargo.lock" "$MLS/rust/Cargo.toml"
expect true "Renovate's commit of Cargo.lock" "$RENOVATE" "$MLS/rust/Cargo.lock" "$MLS/rust/Cargo.toml"
pr "$MLS/rust/Cargo.lock" "$LICENSES"
expect true "the bot's commit of the license list" "$BOT" "$LICENSES"
pr "$MLS/rust/Cargo.lock" "$LICENSES" deno.lock supabase/functions/_shared/phone.ts
expect true "the bot's commit of the phone number files" "$BOT" deno.lock supabase/functions/_shared/phone.ts
pr "$MLS/rust/Cargo.lock" "$LICENSES" deno.lock supabase/functions/_shared/phone.ts "${LIBRARY[@]}"
expect false "the bot's commit of the library" "$BOT" "${LIBRARY[@]}"

# The library lands first and another bot commit follows it: built again.
expect true "the bot's phone number commit after its library commit" "$BOT" deno.lock supabase/functions/_shared/phone.ts
expect true "the bot's license list commit after its library commit" "$BOT" "$LICENSES"
expect false "the library commit that follows" "$BOT" "${LIBRARY[@]}"

# A new head from anyone else is built again, library commit before it or not.
expect true "a Renovate rebase" "$RENOVATE" "$MLS/rust/Cargo.lock"
expect true "a person's push" "$PERSON" "$MLS/rust/src/lib.rs"
expect true "a person's commit of library files" "$PERSON" "${LIBRARY[@]}"
expect true "a bot commit of a library file and another file" "$BOT" "$MLS/checksums.txt" "$LICENSES"
expect true "a bot commit that changes no file" "$BOT"

pr "$MLS/rust/src/lib.rs"
expect true "a change to the crate's source" "$RENOVATE" "$MLS/rust/src/lib.rs"

# Unsure means no commit.
got=$("$HERE/library-stale.sh" "$tmp/no-such-list" "$RENOVATE" "$tmp/head" "$BOT" | head -n 1)
if [ "$got" = false ]; then
  echo "ok: false when the pull request's paths could not be listed"
else
  echo "FAILED: should be false when the pull request's paths could not be listed, but it is $got"
  failures=$((failures + 1))
fi
got=$("$HERE/library-stale.sh" "$tmp/changed" "$BOT" "$tmp/no-such-list" "$BOT" | head -n 1)
if [ "$got" = false ]; then
  echo "ok: false when the bot's head commit could not be listed"
else
  echo "FAILED: should be false when the bot's head commit could not be listed, but it is $got"
  failures=$((failures + 1))
fi
printf '%s\n' "$MLS/rust/Cargo.lock" >"$tmp/head"
got=$("$HERE/library-stale.sh" "$tmp/changed" "" "$tmp/head" "$BOT")
if [ "$(echo "$got" | sed -n 1p)" = false ] && [ "$(echo "$got" | sed -n 2p)" = "The head commit's author could not be read." ]; then
  echo "ok: false when the head commit's author could not be read"
else
  echo "FAILED: should be false, with its reason, when the head commit's author could not be read, but it is $got"
  failures=$((failures + 1))
fi

reason=$("$HERE/library-stale.sh" "$tmp/changed" "$RENOVATE" "$tmp/head" "$BOT" | sed -n 2p)
if [ -n "$reason" ]; then
  echo "ok: the second line gives the reason"
else
  echo "FAILED: the second line should give the reason"
  failures=$((failures + 1))
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
