#!/usr/bin/env bash
# After directory.yaml on Android: the file of Save everyone to my contacts,
# shared to a file app, was saved whole and opens.
# Usage: directory.sh SERIAL SINCE
set -euo pipefail

exec "$(dirname "$0")/../../open-saved-file.sh" "$1" 'Group-A-contacts\.vcf' 'BEGIN:VCARD' 'END:VCARD'
