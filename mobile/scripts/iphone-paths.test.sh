#!/usr/bin/env bash
# Checks which changed paths count as a change to the iPhone app, and that the
# local check and the workflow both ask. Needs no Mac.
# Usage: iphone-paths.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    echo "FAILED: $1: expected '$2', got '$3'"
    failures=$((failures + 1))
  fi
}
left() {
  printf '%s\n' "$@" >"$tmp/changed"
  # A failure shows in the output, which every check compares.
  "$HERE/iphone-paths.sh" "$tmp/changed" || echo "exit status $?"
}

for path in \
  mobile/src/ui/AddFab.android.tsx \
  mobile/src/ui/actionSheet.android.ts \
  mobile/src/ui/AddFab.android.test.tsx \
  mobile/modules/two42-mls/android/src/main/jniLibs/arm64-v8a/libtwo42_mls_core.so \
  mobile/modules/two42-credentials/android/build.gradle \
  mobile/modules/two42-mls/build-android.sh \
  mobile/modules/two42-mls/checksums.txt \
  mobile/scripts/android-local-check.sh \
  mobile/.maestro/run-android.sh \
  mobile/.maestro/android-holds.txt \
  mobile/.maestro/android-minutes.txt \
  mobile/.maestro/checks/android/contact-form.sh \
  mobile/README.md \
  mobile/src/shared/names.test.ts \
  docs/design/IPHONE-APP.md \
  app/g/page.tsx \
  .github/workflows/mobile-android-app.yml \
  .github/workflows/mobile-mls-binaries.yml; do
  check "$path can't change the iPhone app" "" "$(left "$path")"
done

for path in \
  mobile/src/ui/AddFab.tsx \
  mobile/src/ui/DatePicker.ios.tsx \
  mobile/src/ui/androidColors.ts \
  "mobile/src/app/(member)/g/[groupId]/group/index.tsx" \
  mobile/modules/two42-mls/ios/Two42MlsModule.swift \
  mobile/modules/two42-mls/build-ios.sh \
  mobile/modules/two42-mls/rust/src/lib.rs \
  mobile/package-lock.json \
  mobile/app.config.ts \
  mobile/scripts/ios-swap-bundle.sh \
  mobile/.maestro/events.yaml \
  mobile/a-file-nobody-listed.json \
  LICENSE \
  .github/workflows/mobile.yml \
  '"mobile/src/ui/caf\303\251.android.tsx"'; do
  check "$path can change the iPhone app" "$path" "$(left "$path")"
done

check "a shared file stays when Android files change beside it" "mobile/src/ui/Row.tsx" \
  "$(left mobile/src/ui/AddFab.android.tsx mobile/src/ui/Row.tsx app/g/page.tsx)"
: >"$tmp/empty"
check "an empty list leaves nothing" "" "$("$HERE/iphone-paths.sh" "$tmp/empty" || echo "exit status $?")"
status=0
"$HERE/iphone-paths.sh" "$tmp/no-such-list" >/dev/null 2>&1 || status=$?
check "a missing list fails, so the check runs" 1 "$status"

check "the local check asks before it waits in line" true \
  "$(awk '/iphone-paths.sh/ && !asks { asks = NR } /exec scripts\/phone-check-turn.sh/ { line = NR } END { print (asks && asks < line) ? "true" : "false" }' "$HERE/ios-local-check.sh")"
# shellcheck disable=SC2016 # the variable is the text looked for
check "the workflow asks before the job starts and again for its flows" 2 \
  "$(grep -cE 'iphone-paths\.sh "\$RUNNER_TEMP/' "$HERE/../../.github/workflows/mobile.yml" || true)"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
