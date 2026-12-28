#!/usr/bin/env bash
# Answers whether a pull request's committed encryption library is out of
# date, so the bot commits a new build only when one is needed. It decides
# before anything is built, so the answer comes from what changed, never from
# hashes.
#
# The library is out of date when the pull request changes a path in
# LIBRARY_PATHS (patterns as in paths-changed.sh, separated by spaces) and its
# head commit is not the bot's own library commit: a commit by BOT_EMAIL that
# changes only the built libraries and checksums.txt. Any other head, the
# bot's commit of another file included, needs the library built from it.
#
# CHANGED_FILE lists the paths the pull request changes and HEAD_FILES_FILE
# the paths its head commit changes, one per line from the repository root.
# Prints true or false, then the reason on a second line. A list that could
# not be made, or a head commit whose author could not be read, prints false:
# unlike paths-changed.sh, which runs a job when unsure, nothing is committed
# when unsure. A path git wrote in quotes counts
# as no match for the same reason.
# Usage: LIBRARY_PATHS=... library-stale.sh CHANGED_FILE HEAD_AUTHOR_EMAIL HEAD_FILES_FILE BOT_EMAIL
set -euo pipefail

if [ $# -ne 4 ] || [ -z "${LIBRARY_PATHS:-}" ]; then
  echo "usage: LIBRARY_PATHS=... library-stale.sh CHANGED_FILE HEAD_AUTHOR_EMAIL HEAD_FILES_FILE BOT_EMAIL" >&2
  exit 2
fi
changed=$1
author=$2
head_files=$3
bot=$4

HERE="$(cd "$(dirname "$0")" && pwd)"
MODULE=mobile/modules/two42-mls

answer() {
  echo "$1"
  echo "$2"
  exit 0
}

if [ ! -f "$changed" ]; then
  answer false "The paths the pull request changes could not be listed."
fi

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
grep -v '^"' "$changed" >"$tmp" || true
# shellcheck disable=SC2086 # the list is patterns separated by spaces
if [ "$(set -f; "$HERE/paths-changed.sh" "$tmp" $LIBRARY_PATHS)" != true ]; then
  answer false "The pull request does not change the encryption library's source or dependencies."
fi

if [ -z "$author" ]; then
  answer false "The head commit's author could not be read."
fi

if [ "$author" != "$bot" ]; then
  answer true "The pull request changes the encryption library's source or dependencies."
fi

if [ ! -f "$head_files" ]; then
  answer false "The paths the head commit changes could not be listed."
fi

library_only=true
count=0
while IFS= read -r path || [ -n "$path" ]; do
  count=$((count + 1))
  case "$path" in
    "$MODULE/ios/Frameworks/"* | "$MODULE/android/src/main/jniLibs/"* | "$MODULE/checksums.txt") ;;
    *) library_only=false ;;
  esac
done <"$head_files"

if [ "$library_only" = true ] && [ "$count" -gt 0 ]; then
  answer false "The head is the bot's commit of the library built from the commit before it."
fi
answer true "The pull request changes the encryption library's source or dependencies, and the bot's commit at its head is not a library commit."
