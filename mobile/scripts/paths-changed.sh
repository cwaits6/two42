#!/usr/bin/env bash
# Answers whether a change touches any of the given paths, so a workflow can
# leave out a job the change cannot affect. FILE lists the changed paths from
# the repository root, one per line. Each PATTERN is a shell pattern matched
# against the whole path, and its * also matches a slash, so mobile/* is
# everything under mobile/.
# Prints true or false. A missing FILE prints true: when the change could not
# be listed, the job runs.
# Usage: paths-changed.sh FILE PATTERN...
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "usage: paths-changed.sh FILE PATTERN..." >&2
  exit 2
fi
file=$1
shift

if [ ! -f "$file" ]; then
  echo true
  exit 0
fi

while IFS= read -r path || [ -n "$path" ]; do
  for pattern in "$@"; do
    # shellcheck disable=SC2254 # the pattern is meant to be matched as one
    case "$path" in
      $pattern)
        echo true
        exit 0
        ;;
    esac
  done
done <"$file"
echo false
