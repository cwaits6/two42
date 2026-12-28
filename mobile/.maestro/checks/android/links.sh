#!/usr/bin/env bash
# After links.yaml on Android: checks the app's https links, which the flow
# does not open, because it uses the app's own scheme. The demo APK is signed
# with the debug key, so Android never verifies them; this turns them on as a
# person would in the app's settings, and off again when it ends. Fails unless
# Android gives the app each link it has a screen for and no other two42 link,
# and an invite and an event link open their screens with no app named. The
# flow leaves somebody signed in, with the event's answer saved.
# Usage: links.sh SERIAL SINCE
# SINCE, when the flow started, is not used.
set -euo pipefail

serial=$1
package=app.two42.mobile
host=two42.io
group=c0000000-0000-0000-0000-00000000000b
event=e0000000-0000-0000-0000-00000000000a
invite=d1000000-0000-4000-8000-000000000002
device() { "${ADB:-adb}" -s "$serial" shell "$@" </dev/null | tr -d '\r'; }
links() { device pm set-app-links-user-selection --user 0 --package "$package" "$1" "$host"; }

trap 'links false >/dev/null 2>&1 || true' EXIT
links true

failed=0
fail() {
  echo "links check: $1" >&2
  failed=1
}

# What opens PATH on the web app's host, as package/activity.
opens() {
  device cmd package resolve-activity --brief -a android.intent.action.VIEW \
    -c android.intent.category.BROWSABLE -d "https://$host$1" | tail -n 1
}
for path in "/join/$invite" "/join/family/$invite" /setup-account "/g/$group/calendar/$event" \
  "/g/$group/announcements" "/g/$group/serving/$event" /serving/go; do
  found=$(opens "$path")
  echo "links check: $path opens $found"
  case "$found" in "$package"/*) ;; *) fail "$path does not open the app" ;; esac
done
for path in / /join "/g/$group/calendar" "/g/$group/calendar/new" "/g/$group/calendar/$event/edit" \
  "/g/$group/prayer" "/g/$group/serving/$event/extra"; do
  found=$(opens "$path")
  echo "links check: $path opens $found"
  case "$found" in "$package"/*) fail "$path opens the app, which has no screen for it" ;; esac
done

# Opens PATH as an email would and waits for WANTED, a pattern, on the screen.
screen=/sdcard/two42-links-check.xml
arrives() {
  local path=$1 wanted=$2 shown=
  device am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "'https://$host$path'"
  for _ in $(seq 1 20); do
    # A dump fails while the screen is still moving.
    shown=$(device "rm -f $screen; uiautomator dump $screen >/dev/null 2>&1; cat $screen 2>/dev/null" || true)
    if grep -qF "package=\"$package\"" <<<"$shown" && grep -qE "$wanted" <<<"$shown"; then
      echo "links check: $path arrived"
      return
    fi
    sleep 1
  done
  fail "$path did not open its screen in the app"
}
# Maestro's driver can outlive its flow, and only one reader of the screen may run.
device am force-stop dev.mobile.maestro.test
device am force-stop dev.mobile.maestro
# The invite first: the flow ends on the event, which would pass for a link that did nothing.
arrives "/join/$invite" "text=\"(Join Group C|You[^\"]*re already in Group C)\""
# The event's page may still be scrolled down to the answer, past its name.
arrives "/g/$group/calendar/$event" "text=\"Harvest Picnic\"|resource-id=\"([^\"]*/)?answer-folded\""
device rm -f "$screen"
exit "$failed"
