#!/usr/bin/env bash
# After links.yaml on Android: checks the app's https links, which the flow
# does not open, because it uses the app's own scheme. The demo APK is signed
# with the debug key, so Android never verifies them; this turns them on as a
# person would in the app's settings, and off again when it ends. Fails unless
# Android gives the app each link it has a screen for and no other two42 link,
# an invite and an event link open their screens with no app named, and the
# app reopened later does not follow its old link again. The flow leaves
# somebody signed in, with the event's answer saved.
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

# What opens PATH on the web app's host, as package/activity. Android applies
# the link settings to a query only when it names both categories.
opens() {
  device cmd package resolve-activity --brief -a android.intent.action.VIEW \
    -c android.intent.category.BROWSABLE -c android.intent.category.DEFAULT \
    -d "https://$host$1" | tail -n 1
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

# Waits for WANTED, a pattern, on the app's screen. With "down", scrolls down
# between looks.
screen=/sdcard/two42-links-check.xml
shown=
shows() {
  local wanted=$1 scroll=${2:-}
  shown=
  for _ in $(seq 1 20); do
    # A dump fails while the screen is still moving.
    shown=$(device "rm -f $screen; uiautomator dump $screen >/dev/null 2>&1; cat $screen 2>/dev/null" || true)
    if grep -qF "package=\"$package\"" <<<"$shown" && grep -qE "$wanted" <<<"$shown"; then return 0; fi
    [ "$scroll" != down ] || device input swipe 540 1600 540 900 400
    sleep 1
  done
  return 1
}
# Fails with the words and ids that were on the screen instead.
fail_shown() {
  fail "$1; the screen had:"
  grep -oE '(text|resource-id|package)="[^"]+"' <<<"$shown" | sort -u | head -n 60 >&2 || true
}
# Opens PATH as an email would and waits for WANTED.
arrives() {
  device am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d "'https://$host$1'"
  if shows "$2" "${3:-}"; then
    echo "links check: $1 arrived"
  else
    fail_shown "$1 did not open its screen in the app"
  fi
}
in_front() {
  local resumed
  resumed=$(device dumpsys activity activities | grep ResumedActivity || true)
  grep -qF "$package/" <<<"$resumed"
}
# Waits up to 15 seconds for a command to succeed.
until_ok() {
  for _ in $(seq 1 15); do
    if "$@"; then return 0; fi
    sleep 1
  done
  return 1
}
away() { ! in_front; }
# Ends the app's process as Android does to free memory; it only takes one in the background.
ended() {
  device am kill "$package"
  [ -z "$(device pidof "$package" || true)" ]
}

# Maestro's driver can outlive its flow, and only one reader of the screen may run.
device am force-stop dev.mobile.maestro.test
device am force-stop dev.mobile.maestro
# The invite first: the flow ends on the event, which would pass for a link that did nothing.
joining="text=\"(Join Group C|You[^\"]*re already in Group C)\""
arrives "/join/$invite" "$joining"
# These are on the event's own page only; a list shows the event's name too.
arrives "/g/$group/calendar/$event" "resource-id=\"([^\"]*/)?(answer-folded|event-change-answer|event-subscribe)\"" down

# A link opens once: reopened without it, the app shows its first screen,
# sign-in once the demo app has forgotten who was signed in, or Home. The
# invite opens for anyone, so it would show if the old link were followed.
first_screen="resource-id=\"([^\"]*/)?(sign-in-email|menu-button)\""
device am force-stop "$package"
arrives "/join/$invite" "$joining"
device input keyevent KEYCODE_HOME
if until_ok away && until_ok ended; then
  device am start -W -a android.intent.action.MAIN -c android.intent.category.LAUNCHER -n "$package/.MainActivity"
  shows "$first_screen" || fail_shown "the app ended in the background followed its old link when reopened"
else
  fail "the app did not end in the background"
fi

# Recents restarts a closed app with the intent that first opened it, marked as
# history. The mark is sent here: Back only moves the app to the background, so
# its card in Recents would show the running app and prove nothing.
device am force-stop "$package"
device am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE \
  --activity-launched-from-history -d "'https://$host/join/$invite'"
shows "$first_screen" || fail_shown "the closed app reopened from Recents followed its old link"
# The same link tapped again on purpose still opens.
arrives "/join/$invite" "$joining"

device rm -f "$screen"
exit "$failed"
