#!/usr/bin/env bash
# Prints the paths in FILE that can change the iPhone app or its simulator
# flows, one per line, so a change that can only affect Android runs no iPhone
# check. FILE lists changed paths from the repository root. No output means
# the iPhone has nothing to check.
# A path is left out only when nothing on the iPhone can read it. Any other
# path under mobile/ stays, and so does one git wrote in quotes, which it does
# for one with a character outside ASCII.
# Fails when FILE is missing: the caller then runs the iPhone check.
# Usage: iphone-paths.sh FILE
set -euo pipefail

if [ $# -ne 1 ]; then
  echo "usage: iphone-paths.sh FILE" >&2
  exit 2
fi
if [ ! -f "$1" ]; then
  echo "iphone-paths.sh: there is no list at $1" >&2
  exit 1
fi

while IFS= read -r path || [ -n "$path" ]; do
  case "$path" in
    '') continue ;;
    '"'*) ;;
    # Metro picks these on Android only.
    mobile/*.android.ts | mobile/*.android.tsx | mobile/*.android.js) continue ;;
    mobile/modules/*/android/* | mobile/modules/*/build-android.sh) continue ;;
    # Records and checks of the built libraries; the app is built from the libraries.
    mobile/modules/two42-mls/checksums.txt | mobile/modules/two42-mls/compare-checksums.sh) continue ;;
    mobile/scripts/android-*) continue ;;
    mobile/.maestro/run-android*.sh | mobile/.maestro/android-holds.txt | mobile/.maestro/android-minutes.txt) continue ;;
    mobile/.maestro/checks/android/* | mobile/.maestro/paths/android.txt) continue ;;
    # Unit tests and notes are in no build.
    mobile/*.test.ts | mobile/*.test.tsx | mobile/*.test.js | mobile/*.test.sh | mobile/*.md) continue ;;
    mobile/*) ;;
    # What the licenses page is made from, and the simulator job itself.
    LICENSE | LICENSE-EXCEPTION.md | .github/workflows/mobile.yml) ;;
    *) continue ;;
  esac
  printf '%s\n' "$path"
done <"$1"
