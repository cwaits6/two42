#!/usr/bin/env bash
# Checks what makes a committed encryption library fail its check
# (modules/two42-mls/compare-checksums.sh). Works on small stand-in files in
# a temporary git repository; builds nothing.
# Usage: compare-checksums.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MODULE="$HERE/../modules/two42-mls"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
unset GITHUB_STEP_SUMMARY
failures=0

IOS=ios/Frameworks/Two42MlsCore.xcframework
ANDROID=android/src/main/jniLibs
repo="$tmp/repo/mobile/modules/two42-mls"
mkdir -p "$repo/$IOS/ios-arm64/Headers" "$repo/$ANDROID/arm64-v8a" "$repo/$ANDROID/x86_64"
cp "$MODULE/compare-checksums.sh" "$MODULE/write-checksums.sh" "$repo/"
cd "$repo"
echo ios-library >"$IOS/ios-arm64/libtwo42_mls_core.a"
echo header >"$IOS/ios-arm64/Headers/two42_mls.h"
echo plist >"$IOS/Info.plist"
echo arm-library >"$ANDROID/arm64-v8a/libtwo42_mls_core.so"
echo intel-library >"$ANDROID/x86_64/libtwo42_mls_core.so"
chmod +x "$ANDROID"/*/*.so
./write-checksums.sh
git init -q "$tmp/repo"
git add -A
git -c user.name=test -c user.email=test@example.com -c commit.gpgsign=false commit -q --no-verify -m built

# expect WANT WHAT PLATFORM: WANT is pass or fail, for the files as they are
# now. Puts the committed files back afterwards.
expect() {
  local want=$1 what=$2 platform=$3 got=pass
  ./compare-checksums.sh "$platform" >"$tmp/out" 2>&1 || got=fail
  if [ "$got" = "$want" ]; then
    echo "ok: $platform is a $want for $what"
  else
    echo "FAILED: $platform should be a $want for $what, but it is a $got"
    cat "$tmp/out"
    failures=$((failures + 1))
  fi
  git reset -q --hard
  git clean -fdxq
}

expect pass "the committed files" ios
expect pass "the committed files" android

chmod -x "$ANDROID"/*/*.so
expect pass "a change of file mode alone" android

echo other >"$ANDROID/x86_64/libtwo42_mls_core.so"
./write-checksums.sh
expect fail "a changed library" android
hash=$(echo other | shasum -a 256 | cut -d ' ' -f 1)
committed=$(echo intel-library | shasum -a 256 | cut -d ' ' -f 1)
if grep -q "built: *$hash" "$tmp/out" && grep -q "committed: *$committed" "$tmp/out"; then
  echo "ok: both hashes of the changed library are printed"
else
  echo "FAILED: both hashes of the changed library should be printed"
  cat "$tmp/out"
  failures=$((failures + 1))
fi

echo other >"$IOS/ios-arm64/libtwo42_mls_core.a"
expect fail "a changed library" ios
echo other >"$IOS/Info.plist"
expect fail "a changed Info.plist" ios
echo other >>checksums.txt
expect fail "a changed checksums.txt" ios
echo other >>checksums.txt
expect fail "a changed checksums.txt" android

echo extra >"$ANDROID/x86_64/libother.so"
expect fail "a file that is not committed" android
echo '*.so' >"$tmp/repo/.git/info/exclude"
echo extra >"$ANDROID/x86_64/libother.so"
expect fail "a file that is not committed and that git ignores" android
: >"$tmp/repo/.git/info/exclude"
rm "$IOS/ios-arm64/Headers/two42_mls.h"
expect fail "a committed file the build does not make" ios
rm -r "${ANDROID:?}/x86_64"
expect fail "a committed library the build does not make" android

rm -r "$ANDROID"
expect fail "no build" android
rm "$IOS/ios-arm64/libtwo42_mls_core.a"
expect fail "a build that left no library" ios

echo other >"$ANDROID/x86_64/libtwo42_mls_core.so"
expect pass "a change to the Android files" ios
echo other >"$IOS/Info.plist"
expect pass "a change to the iOS files" android

expect fail "an unknown platform" windows

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
