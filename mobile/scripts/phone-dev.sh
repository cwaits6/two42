#!/usr/bin/env bash
# Runs everything "two42 Dev" on an iPhone or the Android emulator needs, on this Mac:
#   - a throwaway Supabase stack (two42-phone-tmp, API :56721), built from the
#     checkout's migrations and seed. It is separate from the shared local
#     stack (:54321), which is never touched;
#   - the web app on :3100 (prayer, photos and web pages go through it);
#   - the Expo code server on :8081.
# Inside herdr, the two servers open in one tab ("two42 dev") in the current
# workspace. Elsewhere they run in the background, logging to mobile/.phone-dev/logs.
#
# Usage (from mobile/):
#   npm run phone:dev -- up [--checkout PATH] [--fresh]
#   npm run phone:dev -- status
#   npm run phone:dev -- down [--db]
#
#   --checkout PATH  the checkout or worktree to serve (default: the one this
#                    script is in). Its migrations go on the throwaway
#                    database, so a branch with a migration can be tried on
#                    the phone.
#   --fresh          rebuild the throwaway database from scratch: needed when
#                    it holds migrations the checkout doesn't have (another
#                    branch's), or a migration fails. Erases anything made on
#                    the phone since the last rebuild.
#   down --db        also stop the throwaway database.
#
# Needs Docker, the root and mobile/ packages installed, and jq inside herdr.
# Saved state (database config, throwaway prayer keys, logs) lives in the main
# checkout's mobile/.phone-dev/, shared by every worktree, and is git-ignored.
set -euo pipefail

SELF_CHECKOUT="$(cd "$(dirname "$0")/../.." && pwd)"
# Worktrees share one throwaway database, so they share its saved state too.
MAIN="$(cd "$(git -C "$SELF_CHECKOUT" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)"
STATE="$MAIN/mobile/.phone-dev"
STACK="$STATE/stack"
LOGS="$STATE/logs"
KEYS="$STATE/prayer-keys.env"

PROJECT=two42-phone-tmp
API_PORT=56721
DB_CONTAINER="supabase_db_$PROJECT"
WEB_PORT=3100
METRO_PORT=8081
TAB_LABEL="two42 dev"
# First line of every mobile/.env.local this script writes, so it knows which
# ones are its own to replace.
ENV_MARKER="# Written by mobile/scripts/phone-dev.sh"

say() { printf '› %s\n' "$*"; }
die() { printf '✗ %s\n' "$*" >&2; exit 1; }

listening_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1 || true; }
pid_cwd() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; }
# The checkout a server was started from, read from its working directory.
pid_checkout() {
  local dir; dir="$(pid_cwd "$1")"
  [ -n "$dir" ] && git -C "$dir" rev-parse --show-toplevel 2>/dev/null || true
}

wifi_ip() {
  local ip
  for dev in en0 en1; do ip="$(ipconfig getifaddr "$dev" 2>/dev/null || true)"; [ -n "$ip" ] && { echo "$ip"; return; }; done
  die "No Wi-Fi address found. The phone and this Mac need to be on the same network."
}

db_running() { docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; }

supabase_cli() { (cd "$CHECKOUT" && ./node_modules/.bin/supabase "$@" --workdir "$STACK"); }

write_stack_config() {
  local ip="$1"
  mkdir -p "$STACK/supabase"
  cat > "$STACK/supabase/config.toml" <<EOF
project_id = "$PROJECT"

[api]
port = $API_PORT

[db]
port = 56722
shadow_port = 56720

[db.pooler]
port = 56729

[db.seed]
enabled = true
sql_paths = ["./seed.sql"]

[studio]
port = 56723

[local_smtp]
port = 56724

[analytics]
port = 56727

[auth]
site_url = "http://$ip:$WEB_PORT"
additional_redirect_urls = ["two42-dev://auth/callback", "two42://auth/callback", "http://$ip:$WEB_PORT/**"]

[auth.email.template.recovery]
subject = "Reset your two42 password"
content_path = "./supabase/templates/recovery.html"

[auth.email.template.email_change]
subject = "Confirm your new two42 email"
content_path = "./supabase/templates/email_change.html"
EOF
}

sync_migrations() {
  rsync -a --delete "$CHECKOUT/supabase/migrations/" "$STACK/supabase/migrations/"
  rsync -a --delete "$CHECKOUT/supabase/templates/" "$STACK/supabase/templates/"
  cp "$CHECKOUT/supabase/seed.sql" "$STACK/supabase/seed.sql"
}

start_db() {
  say "Starting the throwaway database (first start takes a few minutes)"
  supabase_cli start -x realtime,imgproxy,studio,edge-runtime,logflare,vector,supavisor >/dev/null
}

stop_db() { supabase_cli stop --no-backup >/dev/null 2>&1 || true; }

# Brings the throwaway database in line with the checkout's migrations.
ensure_db() {
  sync_migrations
  if [ "$FRESH" = 1 ]; then
    say "Rebuilding the throwaway database from scratch"
    stop_db
  fi
  # A start can restore an older volume (after Docker or the Mac restarts),
  # so the migration check below runs either way.
  if ! db_running; then start_db; fi

  local applied files extra pending
  applied="$(docker exec "$DB_CONTAINER" psql -U postgres -d postgres -tAc \
    "select version from supabase_migrations.schema_migrations order by 1")"
  files="$(ls "$CHECKOUT/supabase/migrations" | sed -n 's/^\([0-9]\{14\}\)_.*\.sql$/\1/p' | sort)"
  extra="$(comm -23 <(echo "$applied") <(echo "$files") | grep . || true)"
  pending="$(comm -13 <(echo "$applied") <(echo "$files") | grep . || true)"

  if [ -n "$extra" ]; then
    die "The throwaway database has migrations this checkout doesn't: $(echo $extra). Run again with --fresh to rebuild it."
  fi
  if [ -z "$pending" ]; then say "Database is up to date with this checkout"; return; fi

  say "Applying $(echo "$pending" | wc -l | tr -d ' ') new migration(s)"
  supabase_cli migration up || die "A migration failed. Run again with --fresh to rebuild the database from scratch."
}

db_keys() {
  local env; env="$(supabase_cli status -o env 2>/dev/null)"
  PUBLISHABLE="$(sed -n 's/^PUBLISHABLE_KEY="\(.*\)"$/\1/p' <<<"$env")"
  SECRET="$(sed -n 's/^SECRET_KEY="\(.*\)"$/\1/p' <<<"$env")"
  [ -n "$PUBLISHABLE" ] && [ -n "$SECRET" ] || die "Couldn't read the throwaway database's keys."
}

ensure_prayer_keys() {
  [ -f "$KEYS" ] && return
  mkdir -p "$STATE"
  ( umask 077
    printf 'export PRAYER_BODY_KEY=%s\nexport PRAYER_AUTHOR_KEY=%s\n' \
      "$(openssl rand -base64 32)" "$(openssl rand -base64 32)" > "$KEYS" )
  say "Made throwaway prayer keys in $KEYS"
}

write_mobile_env() {
  local ip="$1" file="$CHECKOUT/mobile/.env.local" new
  new="$(printf '%s\nEXPO_PUBLIC_SUPABASE_URL=http://%s:%s\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=%s\nEXPO_PUBLIC_API_URL=http://%s:%s\n' \
    "$ENV_MARKER" "$ip" "$API_PORT" "$PUBLISHABLE" "$ip" "$WEB_PORT")"
  if [ -f "$file" ] && [ "$(cat "$file")" = "$new" ]; then return; fi
  if [ -f "$file" ] && [ "$(head -1 "$file")" != "$ENV_MARKER" ]; then
    cp "$file" "$file.bak"
    say "Kept your own $file as $file.bak"
  fi
  printf '%s\n' "$new" > "$file"
  ENV_CHANGED=1
  say "Wrote $file"
}

# The command each server runs, as one shell line.
web_cmd() {
  printf 'cd %q && . %q && NEXT_PUBLIC_SITE_URL=http://%s:%s NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:%s NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=%s SUPABASE_SECRET_KEY=%s RESEND_API_KEY= npm run dev -- -H 0.0.0.0 -p %s' \
    "$CHECKOUT" "$KEYS" "$1" "$WEB_PORT" "$API_PORT" "$PUBLISHABLE" "$SECRET" "$WEB_PORT"
}
metro_cmd() {
  printf 'cd %q && EXPO_PUBLIC_APP_VARIANT=development npx expo start --dev-client --clear --port %s' \
    "$CHECKOUT/mobile" "$METRO_PORT"
}

# Checks a server that's already running is serving this checkout.
check_running() {
  local name="$1" port="$2" pid from
  pid="$(listening_pid "$port")"; [ -z "$pid" ] && return 1
  from="$(pid_checkout "$pid")"
  if [ -n "$from" ] && [ "$from" != "$CHECKOUT" ]; then
    die "The $name on :$port is serving $from, not $CHECKOUT. Run 'npm run phone:dev -- down' first."
  fi
  say "The $name is already running on :$port"
  return 0
}

launch() {
  local web="$1" metro="$2"
  if [ "${HERDR_ENV:-}" = 1 ] && command -v herdr >/dev/null; then
    local tab pane1 pane2 ws
    # The workspace the script was run from; otherwise the one named "two42".
    ws="${HERDR_WORKSPACE_ID:-$(herdr workspace list | jq -r '.result.workspaces[] | select(.label == "two42") | .workspace_id' | head -1)}"
    tab="$(herdr tab create ${ws:+--workspace "$ws"} --label "$TAB_LABEL" --cwd "$CHECKOUT" --no-focus)"
    pane1="$(jq -r '.result.root_pane.pane_id' <<<"$tab")"
    if [ -n "$web" ]; then herdr pane run "$pane1" "$web" >/dev/null; fi
    if [ -n "$metro" ]; then
      if [ -n "$web" ]; then
        pane2="$(herdr pane split "$pane1" --direction right --cwd "$CHECKOUT/mobile" --no-focus | jq -r '.result.pane.pane_id')"
      else
        pane2="$pane1"
      fi
      herdr pane run "$pane2" "$metro" >/dev/null
    fi
    say "Servers started in the herdr tab \"$TAB_LABEL\""
  else
    mkdir -p "$LOGS"
    [ -n "$web" ] && nohup bash -c "$web" > "$LOGS/web.log" 2>&1 &
    [ -n "$metro" ] && nohup bash -c "$metro" > "$LOGS/metro.log" 2>&1 &
    say "Servers started in the background; logs in $LOGS"
  fi
}

wait_for() {
  local name="$1" url="$2"
  for _ in $(seq 1 90); do
    [ "$(curl -s -o /dev/null -w '%{http_code}' "$url")" != 000 ] && { say "$name answers at $url"; return; }
    sleep 2
  done
  die "$name didn't answer at $url within 3 minutes."
}

cmd_up() {
  [ -d "$CHECKOUT/supabase/migrations" ] || die "$CHECKOUT isn't a two42 checkout."
  [ -x "$CHECKOUT/node_modules/.bin/supabase" ] || die "Run 'npm ci' in $CHECKOUT first."
  [ -d "$CHECKOUT/mobile/node_modules" ] || die "Run 'npm ci' in $CHECKOUT/mobile first."
  docker info >/dev/null 2>&1 || die "Docker isn't running."

  local ip; ip="$(wifi_ip)"
  say "Serving $CHECKOUT ($(git -C "$CHECKOUT" branch --show-current)) on $ip"
  write_stack_config "$ip"
  ensure_db
  db_keys
  ensure_prayer_keys
  ENV_CHANGED=0
  write_mobile_env "$ip"

  local web="" metro=""
  check_running "web app" "$WEB_PORT" || web="$(web_cmd "$ip")"
  if check_running "code server" "$METRO_PORT"; then
    [ "$ENV_CHANGED" = 1 ] && say "The app settings changed: run 'npm run phone:dev -- down' then 'up' so the code server picks them up."
  else
    metro="$(metro_cmd)"
  fi
  if [ -n "$web$metro" ]; then launch "$web" "$metro"; fi

  wait_for "Web app" "http://$ip:$WEB_PORT/login"
  wait_for "Code server" "http://$ip:$METRO_PORT/status"
  local sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  cat <<EOF

Ready. On the iPhone, open "two42 Dev" and connect to http://$ip:$METRO_PORT
On the Android emulator (start one with: "$sdk/emulator/emulator" -avd <name>):
  "$sdk/platform-tools/adb" shell am start -a android.intent.action.VIEW -d "two42-dev://expo-development-client/?url=http%3A%2F%2F$ip%3A$METRO_PORT" app.two42.mobile.dev
Sign in as henry.mockingham@example.test / password123
EOF
}

cmd_status() {
  local ip; ip="$(wifi_ip)"
  printf 'Wi-Fi address  %s\n' "$ip"
  if db_running; then printf 'Database       running on :%s\n' "$API_PORT"; else printf 'Database       stopped\n'; fi
  local pid
  for pair in "Web app:$WEB_PORT" "Code server:$METRO_PORT"; do
    pid="$(listening_pid "${pair#*:}")"
    if [ -n "$pid" ]; then printf '%-14s running on :%s, from %s\n' "${pair%%:*}" "${pair#*:}" "$(pid_checkout "$pid")"
    else printf '%-14s stopped\n' "${pair%%:*}"; fi
  done
}

cmd_down() {
  local pid
  for port in "$WEB_PORT" "$METRO_PORT"; do
    pid="$(listening_pid "$port")"
    if [ -n "$pid" ]; then
      # Stop the listener and the node/npm processes above it, never the shell
      # or terminal that launched them.
      local p="$pid" parent targets="$pid"
      while parent="$(ps -o ppid= -p "$p" | tr -d ' ')" && [ -n "$parent" ] && [ "$parent" != 1 ] &&
            ps -o args= -p "$parent" | grep -qE '(^|/)(node|npm|npx)( |$)|next-server|expo'; do
        targets="$targets $parent"; p="$parent"
      done
      kill $targets 2>/dev/null || true
      say "Stopped the server on :$port"
    fi
  done
  if [ "${HERDR_ENV:-}" = 1 ] && command -v herdr >/dev/null; then
    herdr tab list | jq -r --arg l "$TAB_LABEL" '.result.tabs[] | select(.label | endswith($l)) | .tab_id' |
      while read -r tab; do herdr tab close "$tab" >/dev/null 2>&1 || true; done
  fi
  if [ "$STOP_DB" = 1 ]; then
    CHECKOUT=""
    for dir in "$SELF_CHECKOUT" "$MAIN"; do
      [ -x "$dir/node_modules/.bin/supabase" ] && { CHECKOUT="$dir"; break; }
    done
    [ -n "$CHECKOUT" ] || die "No Supabase CLI found; run 'npm ci' at the repo root first."
    supabase_cli stop --no-backup >/dev/null || die "Couldn't stop the throwaway database."
    say "Stopped the throwaway database"
  fi
}

ACTION="${1:-}"; shift || true
CHECKOUT="$SELF_CHECKOUT"; FRESH=0; STOP_DB=0
while [ $# -gt 0 ]; do
  case "$1" in
    --checkout) CHECKOUT="$(cd "$2" && git rev-parse --show-toplevel)"; shift 2 ;;
    --fresh) FRESH=1; shift ;;
    --db) STOP_DB=1; shift ;;
    *) die "Unknown option $1" ;;
  esac
done

case "$ACTION" in
  up) cmd_up ;;
  status) cmd_status ;;
  down) cmd_down ;;
  *) sed -n '2,28p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
