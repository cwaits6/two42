#!/usr/bin/env bash
# After directory.yaml on Android: the file of Save everyone to my contacts,
# shared to a file app, was saved whole and opens. Riley Sampleton's card is the
# demo group's last, so a file cut short lacks it.
# Usage: directory.sh SERIAL SINCE
set -euo pipefail

exec "$(dirname "$0")/../../open-saved-file.sh" "$1" 'Group-A-contacts\.vcf' 'BEGIN:VCARD' 'FN:Riley Sampleton'
