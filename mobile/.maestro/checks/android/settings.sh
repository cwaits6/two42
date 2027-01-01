#!/usr/bin/env bash
# After settings.yaml on Android: the file of Download my data, shared to a
# file app, was saved whole and opens.
# Usage: settings.sh SERIAL SINCE
set -euo pipefail

exec "$(dirname "$0")/../../open-saved-file.sh" "$1" 'my-two42-data\.json' '"profile": {' '"access_requests": ['
