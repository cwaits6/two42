# Sourced by the phone check scripts, so that stopping one by its process id
# stops everything it started. bash acts on a signal only once the command in
# front of it ends, and a signal to one process reaches none of its children.
# shellcheck shell=bash

# Prints each PID that is still there and every process under it, parents first.
tree_of() {
  ps -A -o pid=,ppid= | awk -v roots="$*" '
    { there[$1] = 1; under[$2] = under[$2] " " $1 }
    END {
      count = split(roots, found, " ")
      for (j = 1; j <= count; j++) if (there[found[j]] && !seen[found[j]]++) queue[++n] = found[j]
      for (i = 1; i <= n; i++) {
        print queue[i]
        count = split(under[queue[i]], found, " ")
        for (j = 1; j <= count; j++) if (!seen[found[j]]++) queue[++n] = found[j]
      }
    }'
}

# Stops PID and every process under it, parents first, so that none starts
# more work, and returns once they have all gone. Each gets a minute to clean
# up after itself. What they start meanwhile is waited for too, and not told
# to stop, as it may be that cleaning up.
stop_tree() {
  local pids pid
  pids=$(tree_of "$1")
  for pid in $pids; do kill -TERM "$pid" 2>/dev/null || true; done
  for _ in $(seq 1 300); do
    # shellcheck disable=SC2086
    pids=$(tree_of $pids)
    [ -n "$pids" ] || return 0
    sleep 0.2
  done
  for pid in $pids; do kill -9 "$pid" 2>/dev/null || true; done
}

# Waits for the background job PID and returns its status. When this script is
# told to stop meanwhile, the job is stopped first and this script then ends
# with the signal's status. Start the job with "<&0", or it reads no input.
wait_or_stop() {
  local status=0
  trap 'trap "" HUP INT TERM; stop_tree '"$1"'; exit 129' HUP
  trap 'trap "" HUP INT TERM; stop_tree '"$1"'; exit 130' INT
  trap 'trap "" HUP INT TERM; stop_tree '"$1"'; exit 143' TERM
  wait "$1" || status=$?
  trap - HUP INT TERM
  return "$status"
}
