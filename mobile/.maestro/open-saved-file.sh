#!/usr/bin/env bash
# Checks a file a flow saved with steps/save-shared-file.yaml: it is in the
# emulator's Downloads, whole, and the file app opens it and shows it. Run by
# the flow's own check in checks/android/. The emulator is new for each run and
# run-android.sh empties its Downloads before each flow, so an earlier file
# cannot pass for this one.
# Usage: open-saved-file.sh SERIAL NAME FIRST LAST
# NAME is a pattern for the file's name. FIRST and LAST are text from the
# file's start and end.
set -euo pipefail

serial=$1 name=$2 first=$3 last=$4
package=me.zhanghai.android.files
device() { "${ADB:-adb}" -s "$serial" shell "$@" </dev/null | tr -d '\r'; }
fail() {
  echo "saved file check: $1" >&2
  exit 1
}
# Whether the text on standard input has both FIRST and LAST.
whole() {
  local text
  text=$(cat)
  grep -qF -- "$first" <<<"$text" && grep -qF -- "$last" <<<"$text"
}

file=
for _ in $(seq 1 15); do
  file=$(device ls /sdcard/Download | grep -xE -- "$name" | head -n 1 || true)
  if [ -n "$file" ] && device cat "/sdcard/Download/$file" | whole; then break; fi
  file=
  sleep 1
done
[ -n "$file" ] || fail "no whole file named $name is in Downloads"

# Maestro's driver can outlive its run, and only one program at a time can
# read the screen.
device am force-stop dev.mobile.maestro.test
device am force-stop dev.mobile.maestro
# The file app cannot read a path through the /sdcard link: it asks for root.
device am start -n "$package/.viewer.text.TextEditorActivity" -a android.intent.action.VIEW \
  -t text/plain -d "file:///storage/emulated/0/Download/$file" >/dev/null
opened=false
for _ in $(seq 1 15); do
  dumped=$(device uiautomator dump /sdcard/saved-file.xml 2>&1 || true)
  screen=$(device cat /sdcard/saved-file.xml 2>/dev/null | sed 's/&quot;/"/g' || true)
  if grep -qF -- "$package:id/textEdit" <<<"$screen" && whole <<<"$screen"; then
    opened=true
    break
  fi
  sleep 1
done
if ! $opened; then
  # The flows' people are made up, so what is on the screen can be printed.
  {
    echo "saved file check: the last read of the screen said: $dumped"
    device dumpsys window | grep -E 'mCurrentFocus|mFocusedApp' || true
    grep -oE '(text|resource-id)="[^"]+"' <<<"$screen" | head -n 40 || true
  } >&2
fi
device rm -f /sdcard/saved-file.xml
device am force-stop "$package"
$opened || fail "$file is in Downloads but the file app does not show what it holds"
echo "saved file check: $file was saved to Downloads, and the file app opens it"
