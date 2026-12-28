#!/usr/bin/env bash
# Checks the one turn npm run ios:check and npm run android:check share
# (phone-check-turn.sh), with stand-in commands and a lock file of its own, so
# it builds nothing and starts no device.
# Usage: phone-check-turn.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
holder=
trap '[ -z "$holder" ] || kill -9 "$holder" 2>/dev/null || true; rm -rf "$tmp"' EXIT
failures=0
export PHONE_CHECK_LOCK="$tmp/lockfile"
FIRST="Another phone check is running. Wait for it to finish, or set how long to wait in line."

check() {
  if [ "$2" = "$3" ]; then
    echo "ok: $1"
  else
    printf 'FAILED: %s\n  want: %s\n  got:  %s\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

# Starts a check that holds the turn for SECONDS, and waits until it has it.
hold() {
  rm -f "$tmp/holding"
  "$HERE/phone-check-turn.sh" 0 bash -c "echo \$\$ >'$tmp/holding'; exec sleep $1" &
  holder=$!
  for _ in $(seq 1 50); do
    [ -s "$tmp/holding" ] && return 0
    sleep 0.1
  done
  echo "the stand-in check never started" >&2
  exit 1
}
release() {
  kill "$holder" "$(cat "$tmp/holding")" 2>/dev/null || true
  wait "$holder" 2>/dev/null || true
  holder=
}
# Runs a second check with WAIT: its status in $status, its output in $tmp/out.
take() {
  status=0
  "$HERE/phone-check-turn.sh" "$1" sh -c 'echo ran' >"$tmp/out" 2>&1 || status=$?
}

take 0
check "a check runs when no other is running" "0 ran" "$status $(cat "$tmp/out")"

hold 30
take 0
check "a second check that does not wait stops at once" "75 $FIRST" "$status $(cat "$tmp/out")"
release

hold 2
take 20
check "a second check that waits runs after the first ends" "0 ran" "$status $(cat "$tmp/out")"
release

# A check can leave a daemon running, as adb's is, which must not keep the turn.
"$HERE/phone-check-turn.sh" 0 bash -c "sleep 60 >/dev/null 2>&1 & echo \$! >'$tmp/daemon'"
take 0
check "a check that has ended frees the turn at once, though a daemon it started still runs" "0 ran running" \
  "$status $(cat "$tmp/out") $(kill -0 "$(cat "$tmp/daemon")" 2>/dev/null && echo running)"
kill "$(cat "$tmp/daemon")" 2>/dev/null || true

hold 30
take 1
check "a wait that runs out says how long it waited" \
  "75 Another phone check is still running after 1 minutes. Run this again when it finishes." "$status $(cat "$tmp/out")"
release

# A check that cleans up when it is stopped, as the emulator's run does, below
# a script that has no trap. Its process ids are in $tmp/holding.
cat >"$tmp/cleans-up.sh" <<'CHECK'
trap 'sleep 1; echo cleaned >"$1/cleaned"; exit 143' TERM
echo "$PPID $$" >"$1/holding.partial"
mv "$1/holding.partial" "$1/holding"
sleep 60 &
wait
CHECK
# Stops only the process a person started, with SIGNAL.
stop_only_the_top() {
  rm -f "$tmp/holding" "$tmp/cleaned"
  "$HERE/phone-check-turn.sh" 0 bash -c "bash '$tmp/cleans-up.sh' '$tmp'; echo went on >>'$tmp/cleaned'" &
  holder=$!
  for _ in $(seq 1 100); do
    [ ! -s "$tmp/holding" ] || break
    sleep 0.1
  done
  kill "-$1" "$holder"
  top=0
  wait "$holder" 2>/dev/null || top=$?
  holder=
}
left() {
  local pid
  for pid in $(cat "$tmp/holding"); do
    if kill -0 "$pid" 2>/dev/null; then printf 'running '; fi
  done
}
stop_only_the_top TERM
check "stopping a check by its process id lets everything under it clean up and end first" \
  "143 cleaned " "$top $(cat "$tmp/cleaned") $(left)"
take 0
check "a stopped check frees the turn" "0 ran" "$status $(cat "$tmp/out")"

stop_only_the_top KILL
take 0
check "the turn stays taken while a check killed outright is being stopped" "75 $FIRST" "$status $(cat "$tmp/out")"
take 20
check "a check killed outright frees the turn once everything under it has ended" \
  "0 ran cleaned " "$status $(cat "$tmp/out") $(cat "$tmp/cleaned") $(left)"

# Something started only once the stop has begun, which outlives its parent.
cat >"$tmp/starts-late.sh" <<'CHECK'
trap '(sleep 2; echo late >"$1/late") & sleep 1; exit 143' TERM
echo "$$" >"$1/holding.partial"
mv "$1/holding.partial" "$1/holding"
sleep 60 &
wait
CHECK
rm -f "$tmp/holding"
"$HERE/phone-check-turn.sh" 0 bash "$tmp/starts-late.sh" "$tmp" &
holder=$!
for _ in $(seq 1 100); do
  [ ! -s "$tmp/holding" ] || break
  sleep 0.1
done
kill "$holder"
wait "$holder" 2>/dev/null || true
holder=
check "a stop also waits for what is started while it is stopping" late "$(cat "$tmp/late" 2>/dev/null || true)"

status=0
"$HERE/phone-check-turn.sh" soon true >"$tmp/out" 2>&1 || status=$?
check "a wait that is not a number is refused" 2 "$status"

# Both checks take the turn through the one script, which alone names the
# lock, so they cannot hold it together.
for script in ios-local-check.sh android-local-check.sh; do
  check "$script takes the shared turn" 1 "$(grep -c 'exec scripts/phone-check-turn.sh ' "$HERE/$script" || true)"
  check "$script names no lock of its own" 0 "$(grep -cE 'lockf|flock|lockfile' "$HERE/$script" || true)"
done
check "the turn is the lock ios:check has always used" 1 \
  "$(grep -c 'two42-ios-check/lockfile' "$HERE/phone-check-turn.sh" || true)"
check "ios:check does not wait unless told to" 1 \
  "$(grep -c 'phone-check-turn.sh "${IOS_CHECK_WAIT:-0}"' "$HERE/ios-local-check.sh" || true)"
check "android:check waits 60 minutes unless told otherwise" 1 \
  "$(grep -c 'phone-check-turn.sh "${ANDROID_CHECK_WAIT:-3600}"' "$HERE/android-local-check.sh" || true)"

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
