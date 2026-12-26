#!/usr/bin/env bash
# Runs COMMAND as this Mac's one phone check: npm run ios:check and
# npm run android:check both run through here, in every worktree, so an
# iPhone check and an Android check never run together. Two builds and two
# devices slow each other, and a slow device is what makes a flow fail.
# WAIT_SECONDS is how long to wait in line when another check is running; 0
# stops at once. Either way a check that gets no turn says so and exits 75.
# The turn is a lock the kernel holds on one file, so it is free the moment
# the check ends or is killed, and none is ever left behind.
# PHONE_CHECK_LOCK names another lock file, for the test.
# Usage: phone-check-turn.sh WAIT_SECONDS COMMAND [ARG...]
set -euo pipefail

[ $# -ge 2 ] || {
  echo "usage: phone-check-turn.sh WAIT_SECONDS COMMAND [ARG...]" >&2
  exit 2
}
wait_seconds=$1
shift
case "$wait_seconds" in
  '' | *[!0-9]*)
    echo "phone-check-turn.sh: the wait is a number of seconds, not \"$wait_seconds\"" >&2
    exit 2
    ;;
esac

# The file ios:check has always locked, so a worktree whose check predates
# this script takes the same turn.
lock="${PHONE_CHECK_LOCK:-${XDG_CACHE_HOME:-$HOME/.cache}/two42-ios-check/lockfile}"
mkdir -p "$(dirname "$lock")"

# Both end with 75 when the lock stays taken.
NO_TURN=75
status=0
if [ -x /usr/bin/lockf ]; then
  /usr/bin/lockf -s -k -t "$wait_seconds" "$lock" "$@" || status=$?
else
  flock -E "$NO_TURN" -w "$wait_seconds" "$lock" "$@" || status=$?
fi
if [ "$status" = "$NO_TURN" ]; then
  if [ "$wait_seconds" = 0 ]; then
    echo "Another phone check is running. Wait for it to finish, or set how long to wait in line." >&2
  else
    # Rounded up, so a wait under a minute never reads as 0 minutes.
    echo "Another phone check is still running after $(((wait_seconds + 59) / 60)) minutes. Run this again when it finishes." >&2
  fi
fi
exit "$status"
