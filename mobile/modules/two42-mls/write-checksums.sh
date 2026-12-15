#!/usr/bin/env bash
# Writes checksums.txt: the SHA-256 of every built library that is present,
# which the binaries workflow compares with what it builds.
set -euo pipefail

cd "$(dirname "$0")"
roots=()
for root in ios/Frameworks android/src/main/jniLibs; do
  if [ -d "$root" ]; then roots+=("$root"); fi
done

# Written beside the file and moved over it, so a failure leaves the old one.
trap 'rm -f checksums.txt.new' EXIT
if [ "${#roots[@]}" -gt 0 ]; then
  find "${roots[@]}" -type f \( -name '*.a' -o -name '*.so' \) |
    LC_ALL=C sort |
    while read -r file; do
      digest=$(shasum -a 256 "$file" | cut -d ' ' -f 1)
      printf '%s  %s\n' "$digest" "$file"
    done
fi >checksums.txt.new
mv checksums.txt.new checksums.txt
