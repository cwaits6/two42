#!/usr/bin/env bash
# Downloads the RFC 9420 interoperability test vectors the crate's tests run
# (src/interop_vectors.rs) into the folder named as the first argument, from
# one pinned commit of mlswg/mls-implementations, and checks each file's
# SHA-256. They are not committed: that repository carries no license.
#
#   ./fetch-test-vectors.sh "$TMPDIR/mls-vectors"
#   MLS_TEST_VECTORS="$TMPDIR/mls-vectors" cargo test
#
# To move the pin, change COMMIT, run it, and replace each hash with the one
# the failure prints once the new files have been read.
set -euo pipefail

COMMIT=66e31c515528f7e69c4ad440fcedb733f4b0bf33
FILES=(
  "passive-client-welcome.json 92ebb04b67b1aca4290965ae363650921842ceebe275bd79a2733414078d849c"
  "passive-client-handling-commit.json b24949fdf857bf79d511f57504a8bdc7ce3247eb199684745e439c11b1a1da21"
  "passive-client-random.json 0095d863e9d316872e237fc708debcd20ba2687ee905a3e831f97dd3e578d3c1"
  "messages.json b194abe1561995223482dbad51c180146920dc2f637e74d01e07a388308791fb"
  "welcome.json 06be9d5c99817ef2545e4b15b8e73fd9b604685a8e55b59ca168eda98e236502"
)

folder=${1:?usage: fetch-test-vectors.sh <folder>}
mkdir -p "$folder"

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}

for entry in "${FILES[@]}"; do
  read -r name expected <<<"$entry"
  file="$folder/$name"
  if [ ! -f "$file" ] || [ "$(sha256 "$file")" != "$expected" ]; then
    curl --fail --silent --show-error --location --retry 3 --output "$file" \
      "https://raw.githubusercontent.com/mlswg/mls-implementations/$COMMIT/test-vectors/$name"
  fi
  actual=$(sha256 "$file")
  if [ "$actual" != "$expected" ]; then
    echo "$name: SHA-256 $actual, expected $expected" >&2
    exit 1
  fi
done
echo "MLS interop vectors from $COMMIT are in $folder"
