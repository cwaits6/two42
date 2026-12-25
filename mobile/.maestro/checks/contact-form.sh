#!/usr/bin/env bash
# After contact-form.yaml: reads the contacts the system's new-contact form
# saved from the simulator's own address book, which Maestro cannot read. Fails
# unless the flow's two saves of Henry Mockingham are there, one with the
# birthday without a year and one with the year, and none has a note. Only
# contacts made since SINCE are read, so an earlier run's cannot pass for them.
# The address book keeps a date as seconds from 2001 and a birthday without a
# year in the year 1604.
# Usage: contact-form.sh UDID SINCE
# SINCE is when the flow started, in seconds from 1970.
set -euo pipefail

udid=$1 since=$2
db="$HOME/Library/Developer/CoreSimulator/Devices/$udid/data/Library/AddressBook/AddressBook.sqlitedb"
[ -f "$db" ] || {
  echo "contact-form check: the simulator has no address book at $db" >&2
  exit 1
}

# CreationDate counts from 2001 too.
created="CreationDate >= $((since - 978307200))"
rows=$(sqlite3 -readonly "$db" "
  select coalesce(date(Birthday + 978307200, 'unixepoch'), 'none') || '|' || length(coalesce(Note, ''))
  from ABPerson where First = 'Henry' and Last = 'Mockingham' and $created and Birthday is not ''
  union all
  select 'none|' || length(coalesce(Note, ''))
  from ABPerson where First = 'Henry' and Last = 'Mockingham' and $created and Birthday is ''")
echo "contact-form check: saved contacts (birthday|note length):"
echo "${rows:-  none}" | sed 's/^/  /'

failed=0
fail() {
  echo "contact-form check: $1" >&2
  failed=1
}
[ -n "$rows" ] || fail "no contact was saved"
! grep -q '^none|' <<<"$rows" || fail "a saved contact has no birthday"
grep -q '^1604-04-04|' <<<"$rows" || fail "no saved contact has the birthday April 4 without a year"
grep -q '^1980-04-04|' <<<"$rows" || fail "no saved contact has the birthday April 4, 1980"
[ -z "$rows" ] || ! grep -qv '|0$' <<<"$rows" || fail "a saved contact has a note"
exit "$failed"
