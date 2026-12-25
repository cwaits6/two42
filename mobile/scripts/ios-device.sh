#!/usr/bin/env bash
# Builds "two42 Dev" and installs it on the iPhone plugged into this Mac, next
# to the TestFlight app. Regenerates the iOS project first whenever it has no
# pods or is not already the development variant (missing, or left by a release
# or demo build), because building the other variant would replace the
# TestFlight app.
# Extra arguments go to `expo run:ios`, e.g. --configuration Release.
set -euo pipefail

cd "$(dirname "$0")/.."

export EXPO_PUBLIC_APP_VARIANT=development
dev_id=app.two42.mobile.dev

if [ ! -d ios/Pods ] || ! grep -qs "PRODUCT_BUNDLE_IDENTIFIER = $dev_id;" ios/*.xcodeproj/project.pbxproj; then
  npx expo prebuild --platform ios --clean
fi
# A project kept from an earlier run may predate a patch.
node scripts/check-native-patches.js

npx expo run:ios --device "$@"
