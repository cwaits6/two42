#!/usr/bin/env bash
# Runs setup-google.sh with stand-ins for tofu and gcloud. Nothing reaches Google.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/setup-google.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
failed=0

mkdir "$work/bin"
printf '#!/bin/sh\necho token\n' >"$work/bin/gcloud"
# Keeps its state where OpenTofu would, and empties the local one on a move.
cat >"$work/bin/tofu" <<'SH'
#!/usr/bin/env bash
dir=${1#-chdir=}; shift
case "$1" in
  init) case "$*" in *-migrate-state*) mv "$dir/terraform.tfstate" "$dir/terraform.tfstate.backup"; [ "${BREAK:-}" != move ] || exit 1; echo x >>"$dir/moved" ;; esac ;;
  plan) [ -e "$dir/applied" ] || exit 2 ;;
  apply) echo x >>"$dir/applied"; [ -e "$dir/backend.tf" ] || echo '{}' >"$dir/terraform.tfstate" ;;
  state) [ "${BREAK:-}" != read ] || exit 1; [ ! -e "$dir/moved" ] || echo '"mode": "managed"' ;;
esac
SH
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"

setup() { echo yes$'\n'yes | "$script" "$@" >"$work/log" 2>&1; }
check() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; sed 's/^/      /' "$work/log"; failed=1; fi; }
refuses() { local name=$1 want=$2; shift 2; if setup "$@"; then check "$name" false; else check "$name" "grep -q -- '$want' '$work/log'"; fi; }

billing=(--billing-account 012345-6789AB-CDEF01)
new=(--dir "$work/new" --name-prefix prod-example "${billing[@]}")

refuses "needs a prefix" "are required" --dir "$work/x"
refuses "a prefix with capitals" "name-prefix has" --dir "$work/x" --name-prefix Prod_Example "${billing[@]}"
refuses "a new project without billing" "needs --billing-account" --dir "$work/x" --name-prefix prod-example
refuses "a quote in a value" "not an email" --dir "$work/x" --name-prefix prod-example "${billing[@]}" --alert-email 'a"b@example.com'
refuses "part of a budget" "whole number" --dir "$work/x" --name-prefix prod-example "${billing[@]}" --monthly-budget 1.5
refuses "a folder in this repository" "outside this repository" --dir "$(dirname "$script")/x" --name-prefix prod-example "${billing[@]}"

setup "${new[@]}" || true
check "names the bucket from the prefix" "grep -q 'bucket = \"prod-example-tofu-state\"' '$work/new/maps/backend.tf'"
check "leaves no state on the computer" "[ -z \"\$(find '$work/new' -name '*.tfstate*')\" ]"
check "applies each part once" "[ \$(cat '$work/new/bootstrap/applied' '$work/new/maps/applied' | wc -l) -eq 2 ]"

setup --dir "$work/old" --name-prefix prod-example --existing-project --existing-bucket || true
check "uses what exists" "grep -q 'create_project  = false' '$work/old/bootstrap/main.tf' && grep -q 'create_state_bucket = false' '$work/old/bootstrap/main.tf'"

broken=(--dir "$work/broken" --name-prefix prod-example "${billing[@]}")
BREAK="move" setup "${broken[@]}" || true
check "keeps the state when the move breaks" "[ -s '$work/broken/bootstrap/before-move.tfstate' ]"
refuses "a preview while a move is unfinished" "without --plan-only" "${broken[@]}" --plan-only
setup "${broken[@]}" || true
check "then moves it without making anything twice" "[ -e '$work/broken/bootstrap/moved' ] && [ \$(wc -l <'$work/broken/bootstrap/applied') -eq 1 ]"

unread=(--dir "$work/unread" --name-prefix prod-example "${billing[@]}")
BREAK="read" setup "${unread[@]}" || true
check "keeps a copy when the bucket can't be read" "[ -s '$work/unread/bootstrap/before-move.tfstate' ]"
setup "${unread[@]}" || true
check "never moves over a state already in the bucket" "[ \$(wc -l <'$work/unread/bootstrap/moved') -eq 1 ] && [ ! -e '$work/unread/bootstrap/before-move.tfstate' ]"
check "keeps each project's state apart" "grep -q 'prefix = \"prod-example/maps\"' '$work/new/maps/backend.tf'"

exit "$failed"
