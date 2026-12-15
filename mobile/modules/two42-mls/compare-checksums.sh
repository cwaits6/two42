#!/usr/bin/env bash
# compare-checksums.sh PREFIX COMMITTED: compares the libraries just built
# under PREFIX (ios/ or android/) with the checksums that were committed, and
# says which differ. Fails on a difference only when MLS_CHECKSUMS_STRICT=1.
set -euo pipefail

cd "$(dirname "$0")"
prefix=$1
committed=$2

built=$(grep "  $prefix" checksums.txt || true)
expected=$(grep "  $prefix" "$committed" || true)
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"

if [ -z "$built" ]; then
  echo "No library was built under $prefix." >&2
  exit 1
fi
if [ "$built" = "$expected" ]; then
  echo "The libraries under $prefix match the committed ones." | tee -a "$summary"
  exit 0
fi

{
  echo "The libraries built under $prefix differ from the committed ones."
  echo '```'
  echo "built:"
  echo "$built"
  echo "committed:"
  echo "${expected:-(none)}"
  echo '```'
} | tee -a "$summary"
if [ "${MLS_CHECKSUMS_STRICT:-0}" = 1 ]; then
  exit 1
fi
echo "::warning::The MLS libraries built under $prefix differ from the committed ones; take them from this run's artifact."
