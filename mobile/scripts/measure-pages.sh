#!/usr/bin/env bash
# npm run measure:pages -- [LABEL]: times the phone app's pages in a Release
# build on a fresh iPhone simulator, against a church of 300 made-up people
# (scripts/measure/church-300.sql). The app opens each page six times itself
# (src/app/(member)/measure.tsx); this script gives it a server, starts it, and
# reads the memory it holds at the start, after the pages and after opening 200
# more. Run it on two checkouts to compare them.
# The table lands in build/measure/LABEL.md ("pages" when no label is given),
# with the numbers it came from beside it.
# It runs its own Supabase stack in a temporary folder, never the shared one,
# and stops everything it started. It replaces the checkout's .next and
# mobile/ios folders, which are both generated, and it takes this Mac's one
# phone check turn: IOS_CHECK_WAIT is how many seconds to wait in line for it.
# EXPO_PUBLIC_MEASURE_DELAY_MS is the delay added to each request, 60 when
# unset, because the database on this Mac has no distance to it.
# Needs Docker, Xcode, jq, openjdk@21 from Homebrew, the packages of the root
# and of mobile/, and Maestro, which npm run ios:check downloads.
set -euo pipefail

cd "$(dirname "$0")/.."
label="${1:-pages}"
case "$label" in
  *[!A-Za-z0-9_-]*)
    echo "measure-pages.sh: a label holds letters, digits, - and _ only" >&2
    exit 2
    ;;
esac

if [ -z "${MEASURE_LOCKED:-}" ]; then
  MEASURE_LOCKED=1 exec scripts/phone-check-turn.sh "${IOS_CHECK_WAIT:-0}" bash scripts/measure-pages.sh "$@"
fi

# shellcheck source=mobile/scripts/stop-tree.sh disable=SC1091
. scripts/stop-tree.sh

say() { printf '› %s\n' "$*"; }
die() {
  printf '✗ %s\n' "$*" >&2
  exit 1
}

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
export JAVA_HOME="${JAVA_HOME:-$(brew --prefix openjdk@21)/libexec/openjdk.jdk/Contents/Home}"
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT="${MAESTRO_DRIVER_STARTUP_TIMEOUT:-120000}"
maestro=$(find "${XDG_CACHE_HOME:-$HOME/.cache}/two42-maestro" -path '*/maestro/bin/maestro' 2>/dev/null | sort | tail -1 || true)
[ -n "$maestro" ] || die "Maestro is missing; npm run ios:check downloads it."
PATH="$(dirname "$maestro"):$PATH"
export PATH

root=$(cd .. && pwd)
[ -x "$root/node_modules/.bin/supabase" ] || die "Run npm ci in $root first."
[ -d node_modules ] || die "Run npm ci in mobile/ first."
docker info >/dev/null 2>&1 || die "Docker isn't running."

out="$PWD/build/measure"
mkdir -p "$out"
work=$(mktemp -d "${TMPDIR:-/tmp}/two42-measure.XXXXXX")
# A project of its own for each run, so stopping it can never stop another stack.
project="two42-measure-$$"
stack="$work/stack"
stack_started='' web_pid='' udid=''

supabase_cli() { (cd "$root" && ./node_modules/.bin/supabase "$@" --workdir "$stack"); }

clean_up() {
  trap - EXIT
  [ -z "$web_pid" ] || stop_tree "$web_pid"
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" 2>/dev/null || true
    xcrun simctl delete "$udid" 2>/dev/null || true
  fi
  [ -z "$stack_started" ] || supabase_cli stop --no-backup >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap clean_up EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

# Eight free ports together: the stack's and the web app's. Below 49152, where macOS
# takes the port of any outgoing connection, which could hold one of them.
first_port=
for candidate in $(seq 45100 20 46900); do
  free=1
  for offset in 0 1 2 3 4 5 6 7; do
    if nc -z 127.0.0.1 $((candidate + offset)) 2>/dev/null; then free=0; fi
  done
  if [ "$free" = 1 ]; then
    first_port=$candidate
    break
  fi
done
[ -n "$first_port" ] || die "No free ports between 45100 and 46900."
api_url="http://127.0.0.1:$first_port"
web_port=$((first_port + 7))
web_url="http://127.0.0.1:$web_port"

say "Starting a database of its own (project $project)"
mkdir -p "$stack/supabase"
cat >"$stack/supabase/config.toml" <<EOF
project_id = "$project"

[api]
port = $first_port

[db]
port = $((first_port + 1))
shadow_port = $((first_port + 2))

[db.pooler]
port = $((first_port + 3))

[db.seed]
enabled = true
sql_paths = ["./seed.sql"]

[studio]
port = $((first_port + 4))

[local_smtp]
port = $((first_port + 5))

[analytics]
port = $((first_port + 6))

[auth]
site_url = "$web_url"
EOF
cp -R "$root/supabase/migrations" "$stack/supabase/migrations"
cp "$root/supabase/seed.sql" "$stack/supabase/seed.sql"
stack_started=1
supabase_cli start -x imgproxy,studio,edge-runtime,logflare,vector,supavisor >"$work/stack.log" 2>&1 ||
  { tail -n 20 "$work/stack.log" >&2; die "The database did not start."; }
docker exec -i "supabase_db_$project" psql -q -v ON_ERROR_STOP=1 -U postgres -d postgres \
  <scripts/measure/church-300.sql >/dev/null
keys=$(supabase_cli status -o env 2>/dev/null)
publishable=$(sed -n 's/^PUBLISHABLE_KEY="\(.*\)"$/\1/p' <<<"$keys")
secret=$(sed -n 's/^SECRET_KEY="\(.*\)"$/\1/p' <<<"$keys")
[ -n "$publishable" ] && [ -n "$secret" ] || die "Couldn't read the database's keys."

say "Building the web app"
export NEXT_PUBLIC_SITE_URL="$web_url" NEXT_PUBLIC_SUPABASE_URL="$api_url"
export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$publishable" SUPABASE_SECRET_KEY="$secret" RESEND_API_KEY=
PRAYER_BODY_KEY=$(openssl rand -base64 32)
PRAYER_AUTHOR_KEY=$(openssl rand -base64 32)
export PRAYER_BODY_KEY PRAYER_AUTHOR_KEY
(cd "$root" && npm run build) >"$out/$label-web-build.log" 2>&1 || die "The web build failed; see $out/$label-web-build.log"
(cd "$root" && exec node_modules/.bin/next start -H 127.0.0.1 -p "$web_port") >"$out/$label-web.log" 2>&1 &
web_pid=$!
for _ in $(seq 1 60); do
  curl -fs -o /dev/null "$web_url/login" && break
  kill -0 "$web_pid" 2>/dev/null || die "The web app stopped; see $out/$label-web.log"
  sleep 1
done
curl -fs -o /dev/null "$web_url/login" || die "The web app did not answer; see $out/$label-web.log"

say "Building the app"
export EXPO_PUBLIC_MEASURE=1
export EXPO_PUBLIC_MEASURE_DELAY_MS="${EXPO_PUBLIC_MEASURE_DELAY_MS:-60}"
export EXPO_PUBLIC_SUPABASE_URL="$api_url" EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$publishable"
export EXPO_PUBLIC_API_URL="$web_url"
unset EXPO_PUBLIC_DEMO_MODE EXPO_PUBLIC_NO_KEYCHAIN
# Signed to run on this Mac: an unsigned app has no Keychain, and a real sign-in is kept there.
build_app() {
  npx expo prebuild --platform ios --clean &&
    node scripts/check-native-patches.js &&
    xcodebuild -workspace ios/two42.xcworkspace -scheme two42 -configuration Release \
      -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
      -derivedDataPath build/ios-derived CODE_SIGN_IDENTITY=- build
}
build_app >"$out/$label-app-build.log" 2>&1 || die "The app build failed; see $out/$label-app-build.log"

say "Starting a simulator and signing in"
runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')
type=$(xcrun simctl list runtimes -j | jq -r --arg rt "$runtime" \
  '[.runtimes[] | select(.identifier == $rt) | .supportedDeviceTypes[] | select(.name | test("^iPhone [0-9]+$"))] | last | .identifier')
udid=$(xcrun simctl create "measure-pages" "$type" "$runtime")
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b >/dev/null
# iOS 27.2's background task service locks up as this simulator starts, and every app that then
# asks about notifications waits forever, this one before its first page. Without the service nothing
# waits. Drop this once a newer simulator shows the app's Home after a sign-in on its own.
xcrun simctl spawn "$udid" launchctl disable user/foreground/com.apple.dasd
xcrun simctl spawn "$udid" launchctl bootout user/foreground/com.apple.dasd || true
xcrun simctl install "$udid" build/ios-derived/Build/Products/Release-iphonesimulator/two42.app
maestro --device "$udid" test -e EMAIL=admin@local.dev .maestro/sign-in.yaml
# iOS offers to save the password, over the app and holding its timers. Closing the app takes the
# offer away, and the sign-in is kept.
sleep 15
# Starting the simulator slows every page, so wait up to ten minutes for the Mac to settle. The app is
# opened after that, not before: left waiting on the page that times the others, it never got past
# Messages' loading state.
for _ in $(seq 1 60); do
  sysctl -n vm.loadavg | awk -v cores="$(sysctl -n hw.ncpu)" '{ exit !($2 < cores) }' && break
  sleep 10
done
xcrun simctl terminate "$udid" app.two42.mobile
xcrun simctl launch "$udid" app.two42.mobile >/dev/null
sleep 5
maestro --device "$udid" test -e LINK=two42://measure -e "ARRIVED=Measuring pages" .maestro/open-first-link.yaml

# Other work on this Mac slows every page, so the table says how busy it was.
load() { sysctl -n vm.loadavg | awk '{ print $2 ", " $3 ", " $4 }'; }
load_start=$(load)
say "Measuring; the simulator opens pages by itself for about half an hour"
documents="$(xcrun simctl get_app_container "$udid" app.two42.mobile data)/Documents"
result="$documents/measure.json"
app_pid() { xcrun simctl spawn "$udid" launchctl list | awk '/UIKitApplication:app\.two42\.mobile/ { print $1 }'; }
# Megabytes the app holds.
held() {
  footprint -f bytes "$(app_pid)" </dev/null |
    awk '/Footprint:/ { for (i = 1; i < NF; i++) if ($i == "Footprint:") { printf "%.0f\n", $(i + 1) / 1048576; exit } }'
}

memory_start='' memory_pages='' memory_many=''
# The app waits for this file, so nothing Maestro does falls in the timing.
touch "$documents/measure-go"
started=$(date +%s)
deadline=$((started + 5400))
while :; do
  stage=$(jq -r .stage "$result" 2>/dev/null || true)
  case "$stage" in
    start) [ -n "$memory_start" ] || memory_start=$(held) ;;
    pages) [ -n "$memory_pages" ] || memory_pages=$(held) ;;
    many) [ -n "$memory_many" ] || memory_many=$(held) ;;
    done) break ;;
    failed)
      xcrun simctl spawn "$udid" log show --last 5m --predicate 'process == "two42"' >"$out/$label-app.log" 2>&1 || true
      die "The app stopped measuring, with this still loading: $(jq -c .loading "$result"). See $out/$label-app.log"
      ;;
  esac
  if [ -z "$stage" ] && [ "$(date +%s)" -gt $((started + 180)) ]; then
    xcrun simctl io "$udid" screenshot "$out/$label-stuck.png" >/dev/null 2>&1 || true
    die "The app did not start measuring within 3 minutes; see $out/$label-stuck.png"
  fi
  [ "$(date +%s)" -lt "$deadline" ] || die "The app did not finish within 90 minutes."
  sleep 2
done

load_end=$(load)
cp "$result" "$out/$label.json"
device=$(xcrun simctl list devicetypes -j | jq -r --arg t "$type" '.devicetypes[] | select(.identifier == $t) | .name')
{
  echo "$device simulator, ${runtime##*.}, Release build, 300 people, $EXPO_PUBLIC_MEASURE_DELAY_MS ms added to each request."
  echo "Load average of the Mac over 1, 5 and 15 minutes: $load_start at the start of the timing, $load_end at the end."
  echo
  echo "| Page | Kind | First opening, ms | Later openings, ms (median of 5) | Requests, first | Requests, later |"
  echo "|---|---|---|---|---|---|"
  jq -r 'def ms: if . == null then "still loading" else round end;
    .pages[] | "| \(.name) | \(.kind) | \(.first.ms | ms) | \(.again.ms | ms) | \(.first.requests) | \(.again.requests) |"' "$out/$label.json"
  echo
  echo "| Memory | MB |"
  echo "|---|---|"
  echo "| Before opening pages | $memory_start |"
  echo "| After the pages above | $memory_pages |"
  echo "| After 200 more openings | $memory_many |"
} >"$out/$label.md"
cat "$out/$label.md"
say "Saved in $out/$label.md"
