#!/usr/bin/env bash
# After contact-form.yaml on Android, the form of checks/contact-form.sh:
# reads the contacts the phone's new-contact form saved from the emulator's
# own contacts, which Maestro cannot read. Fails unless the flow's two saves
# of Henry Mockingham are there, one with the birthday without a year and one
# with the year, each with the note that says where the contact came from: an
# Android contact takes one with no permission from anyone. Only contacts
# changed since SINCE are read, so an earlier run's cannot pass for them.
# Usage: contact-form.sh SERIAL SINCE
# SINCE is when the flow started, in seconds from 1970.
set -euo pipefail

serial=$1 since=$2
query() { "${ADB:-adb}" -s "$serial" shell "content query --uri content://com.android.contacts/$1" </dev/null | tr -d '\r'; }

# Contacts keeps the time in milliseconds.
ids=$(query "contacts --projection _id:contact_last_updated_timestamp --where \"display_name='Henry Mockingham'\"" |
  sed -nE 's/^Row: [0-9]+ _id=([0-9]+), contact_last_updated_timestamp=([0-9]+)$/\1 \2/p' |
  awk -v since="$since" '$2 >= since * 1000 { print $1 }')
rows=
for id in $ids; do
  # A birthday is an event of type 3.
  birthday=$(query "data --projection data1 --where \"contact_id=$id and mimetype='vnd.android.cursor.item/contact_event' and data2=3\"" |
    sed -n 's/^Row: [0-9]* data1=//p' | head -n 1)
  note=$(query "data --projection data1 --where \"contact_id=$id and mimetype='vnd.android.cursor.item/note'\"" |
    sed -n 's/^Row: [0-9]* data1=//p' | head -n 1)
  rows="$rows${birthday:-none}|$note
"
done
rows=${rows%?}
echo "contact-form check: saved contacts (birthday|note):"
echo "${rows:-  none}" | sed 's/^/  /'

failed=0
fail() {
  echo "contact-form check: $1" >&2
  failed=1
}
[ -n "$rows" ] || fail "no contact was saved"
! grep -q '^none|' <<<"$rows" || fail "a saved contact has no birthday"
grep -q '^--04-04|' <<<"$rows" || fail "no saved contact has the birthday April 4 without a year"
grep -q '^1980-04-04|' <<<"$rows" || fail "no saved contact has the birthday April 4, 1980"
[ -z "$rows" ] || ! grep -qvE '\|Added from two42 on ' <<<"$rows" || fail "a saved contact has no note of where it came from"
exit "$failed"
