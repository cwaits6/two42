#!/usr/bin/env bash
# Prints the flow groups that make the named flow runs, for npm run ios:check.
# A name is a run's label, as devices.txt and CI's log give it before
# ": flow failed", such as iphone-standard-event-cover-leader.
# Knows only the runs a pull request makes: ios:check cannot repeat the nightly
# job's other roles, shapes, text sizes and dark mode. Fails on any other label.
# Usage: flow-groups.sh LABEL...
set -euo pipefail

[ $# -gt 0 ] || {
  echo "usage: flow-groups.sh LABEL..." >&2
  exit 2
}
cd "$(dirname "$0")/../.maestro"
found=
for label in "$@"; do
  name=${label#iphone-standard-}
  case "$name" in
    default) group="tabs" ;;
    default-setup) group="setup" ;;
    *)
      group=$(awk -F'|' -v l="$name" '($1 == "pr" || $1 == "largest") && $2 == l { f = FILENAME; sub(/.*\//, "", f); sub(/^[0-9]+-/, "", f); sub(/\.txt$/, "", f); print f; exit }' groups/*.txt)
      ;;
  esac
  [ -n "$group" ] || {
    echo "flow-groups.sh: no flow group makes $label" >&2
    exit 1
  }
  case " $found " in *" $group "*) ;; *) found="$found${found:+ }$group" ;; esac
done
echo "$found"
