#!/usr/bin/env bash
# Builds the demo app for the iOS Simulator and runs .maestro/tabs.yaml and
# .maestro/setup.yaml on the booted iPhone simulator at the default and the
# largest text size, the same check the pull request job runs. Needs Xcode, jq, and openjdk@21 from
# Homebrew. Screenshots land in build/ios-check/screenshots.
set -euo pipefail

cd "$(dirname "$0")/.."

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export JAVA_HOME="${JAVA_HOME:-$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home}"

# Keep in step with MAESTRO_VERSION and MAESTRO_SHA256 in .github/workflows/mobile.yml.
maestro_version=cli-2.13.0
maestro_sha256=ccc536679ed35e3a84b7e9e5c364f2371204c291fb331fec8c00e3e496dda5ff
maestro_home="${XDG_CACHE_HOME:-$HOME/.cache}/two42-maestro/$maestro_version"
if [ ! -x "$maestro_home/maestro/bin/maestro" ]; then
  mkdir -p "$maestro_home"
  curl -fsSL -o "$maestro_home/maestro.zip" \
    "https://github.com/mobile-dev-inc/maestro/releases/download/$maestro_version/maestro.zip"
  echo "$maestro_sha256  $maestro_home/maestro.zip" | shasum -a 256 -c -
  unzip -q -o "$maestro_home/maestro.zip" -d "$maestro_home"
fi
export PATH="$maestro_home/maestro/bin:$PATH"

udid=$(xcrun simctl list devices booted -j |
  jq -r '[.devices[][] | select(.state == "Booted" and (.name | startswith("iPhone")))] | first | .udid // empty')
if [ -z "$udid" ]; then
  echo "Boot an iPhone simulator first, for example: open -a Simulator" >&2
  exit 1
fi

# The fixture backend; the Supabase values are never called in demo mode.
export EXPO_PUBLIC_DEMO_MODE=1
export EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co
export EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=local-placeholder
export EXPO_PUBLIC_API_URL=https://two42.io

[ -d node_modules ] || npm ci
npx expo prebuild --platform ios --clean
set -o pipefail
xcodebuild \
  -workspace ios/two42.xcworkspace \
  -scheme two42 \
  -configuration Release \
  -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath build/ios-derived \
  CODE_SIGNING_ALLOWED=NO \
  build | tail -n 50

out=build/ios-check
rm -rf "$out"
mkdir -p "$out"
xcrun simctl install "$udid" build/ios-derived/Build/Products/Release-iphonesimulator/two42.app
failed=0
.maestro/run-flow.sh "$udid" local-default large "$out" || failed=1
.maestro/run-flow.sh "$udid" local-largest-text accessibility-extra-extra-extra-large "$out" || failed=1
.maestro/run-flow.sh "$udid" local-default-setup large "$out" setup.yaml || failed=1
.maestro/run-flow.sh "$udid" local-largest-text-setup accessibility-extra-extra-extra-large "$out" setup.yaml || failed=1
xcrun simctl ui "$udid" content_size large
echo "Screenshots: $out/screenshots"
exit "$failed"
