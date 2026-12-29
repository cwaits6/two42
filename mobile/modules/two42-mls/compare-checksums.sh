#!/usr/bin/env bash
# compare-checksums.sh ios|android: run after that platform's build script.
# Fails when the files it built are not the committed ones, byte for byte, or
# when the checksums.txt it wrote is not the committed one.
set -euo pipefail

cd "$(dirname "$0")"
case "${1:-}" in
  ios) folder=ios/Frameworks library='*.a' ;;
  android) folder=android/src/main/jniLibs library='*.so' ;;
  *)
    echo "usage: compare-checksums.sh ios|android" >&2
    exit 2
    ;;
esac

report() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then tee -a "$GITHUB_STEP_SUMMARY"; else cat; fi
}

if [ ! -d "$folder" ] || [ -z "$(find "$folder" -type f -name "$library")" ]; then
  echo "No library was built under $folder." | report
  exit 1
fi

# File modes are left out: the release bot commits a new file as 100644.
changed=$(git -c core.fileMode=false diff --name-only --no-renames --relative HEAD -- "$folder" checksums.txt)
extra=$(git ls-files --others -- "$folder" checksums.txt)
different=$(printf '%s\n%s\n' "$changed" "$extra" | sed '/^$/d' | LC_ALL=C sort -u)
if [ -z "$different" ]; then
  echo "The files built under $folder match the committed ones." | report
  exit 0
fi

digest() { shasum -a 256 | cut -d ' ' -f 1; }
{
  echo "The files built under $folder are not the committed ones."
  echo '```'
  while IFS= read -r file; do
    built="(none)"
    committed="(none)"
    if [ -f "$file" ]; then built=$(digest <"$file"); fi
    if git cat-file -e "HEAD:./$file" 2>/dev/null; then
      committed=$(git cat-file blob "HEAD:./$file" | digest)
    fi
    echo "$file"
    echo "  built:     $built"
    echo "  committed: $committed"
  done <<<"$different"
  echo '```'
  echo "Commit the files from this run's two42-mls-$1 artifact, as \"Rebuilding the libraries\" in mobile/modules/two42-mls/README.md describes."
} | report
exit 1
