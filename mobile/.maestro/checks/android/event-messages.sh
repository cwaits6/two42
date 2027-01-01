#!/usr/bin/env bash
# After event-messages.yaml on Android: the attendee list the leader shared to
# a file app was saved whole and opens.
# Usage: event-messages.sh SERIAL SINCE
set -euo pipefail

# Only the leader's run downloads the list.
[ "${ROLE:-}" != member ] || exit 0

exec "$(dirname "$0")/../../open-saved-file.sh" "$1" 'attendee-list-canoe-trip-.*\.csv' \
  'Name,Household,Answer' 'Jordan Sample,Sample Family,Maybe'
