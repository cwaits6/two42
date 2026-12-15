#!/usr/bin/env bash
# Writes checksums.txt: the SHA-256 of every built library that is present,
# which the binaries workflow compares with what it builds.
set -euo pipefail

cd "$(dirname "$0")"
{
  find ios/Frameworks android/src/main/jniLibs -type f \( -name '*.a' -o -name '*.so' \) 2>/dev/null |
    LC_ALL=C sort |
    while read -r file; do
      digest=$(shasum -a 256 "$file" | cut -d ' ' -f 1)
      printf '%s  %s\n' "$digest" "$file"
    done
} >checksums.txt
