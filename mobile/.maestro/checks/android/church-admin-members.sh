#!/usr/bin/env bash
# After church-admin-members.yaml on Android: the file of Export members, shared
# to a file app, was saved whole and opens.
# Usage: church-admin-members.sh SERIAL SINCE
set -euo pipefail

exec "$(dirname "$0")/../../open-saved-file.sh" "$1" 'members-hillside-church\.csv' \
  'First name,Last name,Email' 'Jordan,Sample,jordan@example.com'
