#!/usr/bin/env bash
# Installs the simulator build on a standard iPhone, or with --all on every
# screen shape, and runs the flows in this folder. Screenshots land in
# OUT/screenshots; devices.txt records the simulator each shape ran on and
# which flows were chosen.
# Four kinds of run:
# - With --changed FILE (a pull request), FILE lists the changed paths from
#   the repository root, one per line. The tab flow always runs; each path adds
#   the flow groups the path table below gives it, a flow file the groups that
#   run it. A path the table does not name, a path it marks "all", or an empty
#   or missing FILE runs every flow group but reduce-transparency. A shared
#   path it marks "with" adds the groups the other paths call for, and every
#   group when they call for none. --added FILE lists the paths the change
#   adds; an added file under mobile/src/ but outside mobile/src/app/ that the
#   table does not name counts as "with", since only what imports it, changed
#   in the same list, can reach a screen. All of it once, at the default text
#   size, in light mode. A group that runs as several roles runs only as a leader; its member
#   and church admin runs wait for the nightly --all run. The tabs, setup and
#   directory flows still run as a member.
# - With --groups "NAME ...", the tab flow and the named groups, by the same
#   rules as a pull request; "all" names every group but reduce-transparency,
#   which runs only when named, and "tabs" adds nothing. An unknown name is
#   an error.
# - With neither --changed, --groups nor --all, every flow group at the
#   default text size, in light mode.
# - With --all (nightly, or by hand), every shape runs the tab and setup flows
#   at the default and the largest accessibility text size, and the standard
#   iPhone also runs every other group, then the tab, roles, groups and areas
#   groups again in dark mode. --changed is ignored.
# With --shard K/N (implies --all), only part K of N of the --all run: the
#   other shapes go whole to parts 1 to N-1 in turn, and the standard iPhone's
#   runs are cut in order so each part takes about as long, counting a first
#   boot as three runs; the last part takes the rest, dark mode included.
#   Together the N parts make exactly the --all run.
# With --dry-run, it prints one line per flow run it would make (label, text
# size, flow, then each KEY=VALUE) and touches no simulator.
# With --boot, it only creates and starts booting the first shape's simulator
# and records it in STATE, so a run given --prebooted STATE skips that boot;
# the first boot of a new simulator takes about ten minutes, which then
# overlaps the app build.
# SIM_PREFIX (default ci) starts the name of each simulator it creates.
# Usage: run-devices.sh [--all | --shard K/N] --boot STATE
#        run-devices.sh [--all | --shard K/N | --changed FILE [--added FILE] | --groups NAMES] [--prebooted STATE] APP OUT
#        run-devices.sh [--all | --shard K/N | --changed FILE [--added FILE] | --groups NAMES] --dry-run
set -euo pipefail

all=false
boot=
prebooted=
changed=
changed_given=false
added=
dry_run=false
groups_given=false
named=
shard=
while [ $# -gt 0 ]; do
  case "$1" in
    --all) all=true; shift ;;
    --shard) shard=$2; all=true; shift 2 ;;
    --groups) named=$2; groups_given=true; shift 2 ;;
    --boot) boot=$2; shift 2 ;;
    --prebooted) prebooted=$2; shift 2 ;;
    --changed) changed=$2; changed_given=true; shift 2 ;;
    --added) added=$2; shift 2 ;;
    --dry-run) dry_run=true; shift ;;
    *) break ;;
  esac
done
HERE="$(cd "$(dirname "$0")" && pwd)"
SELF="$HERE/$(basename "$0")"
sim_prefix=${SIM_PREFIX:-ci}

# Flow groups, and the flow each one runs:
#   tabs       tabs.yaml as a member (always runs)
#   setup      setup.yaml as the member with first-time setup to do
#   roles      roles.yaml as a leader and as the church admin
#   directory  directory.yaml as a member
#   groups     groups.yaml as a member, a leader and the church admin
#   areas      serving-supper.yaml as a member, a leader and the church admin
#   account    settings.yaml as a member, a leader and the church admin
#   events     events.yaml as a member, a leader and the church admin
#   links      links.yaml as a member, a leader and the church admin
#   announcements  announcements.yaml as a member, a leader and the church admin
#   people     people.yaml as a member, a leader and the church admin
#   group-settings  group-settings.yaml as a member, a leader and the church admin
#   prayer     prayer.yaml as a member, a leader and the church admin
#   teams      teams.yaml as a member, a leader and the church admin
#   church-admin  church-admin.yaml as the church admin, a leader and a member
#   reduce-transparency  tabs.yaml with Reduce Transparency on
every_group="setup roles directory groups areas account events links announcements people group-settings prayer teams church-admin reduce-transparency"
# What a pull request or --groups all runs when every group is called for.
pr_every_group="${every_group% reduce-transparency}"
# Every flow file a group runs, and the ones other flows run and that never run
# alone. A .yaml here that is in neither list runs by itself, as a member,
# whenever every group runs, so a new flow is never skipped.
group_flows="tabs.yaml setup.yaml roles.yaml directory.yaml groups.yaml serving-supper.yaml settings.yaml events.yaml links.yaml announcements.yaml people.yaml group-settings.yaml prayer.yaml teams.yaml church-admin.yaml"
helper_flows="give.yaml lessons.yaml open-link.yaml open-tab.yaml"

fail_usage() {
  echo "run-devices.sh: $1" >&2
  exit 2
}

if $groups_given; then
  $changed_given && fail_usage "--groups and --changed can't be given together"
  [ -n "${named// /}" ] || fail_usage "--groups needs at least one group"
  for group in $named; do
    case " all tabs $every_group " in
      *" $group "*) ;;
      *) fail_usage "no flow group is named $group; the groups are: all tabs $every_group" ;;
    esac
  done
fi
if [ -n "$shard" ]; then
  case "$shard" in
    [1-9]/[1-9]) ;;
    *) fail_usage "--shard takes K/N, part K of N, such as 2/3" ;;
  esac
  [ "${shard%/*}" -le "${shard#*/}" ] || fail_usage "--shard $shard: there is no part ${shard%/*} of ${shard#*/}"
fi

# Changed path to flow groups: "groups|pattern", the first matching line wins.
# "all" runs every group, "none" adds nothing to the tab flow, "with" adds
# what the rest of the change calls for, and "flow" the groups that run the
# flow file. A pattern is a shell glob in which * also crosses folders; a
# [groupId] folder is written as *. A path no line matches runs every group,
# so only list a path here when no other flow can show what it changes.
# Rows in paths/*.txt, in the same form, are read after this table, so a file
# of an area's own rows is the simplest place to add one.
# "with" is for the files every feature adds a member to: type check, lint
# and the unit tests cover their other members, and the screens that use a
# new one change in the same pull request.
path_table='
none|*.test.ts
none|*.test.tsx
none|*.test.sh
none|*.md
none|*.mdx
none|docs/*
none|docs-site/*
none|mobile/scripts/*
none|mobile/ios-entitlements.json
none|mobile/.maestro/test-changes/*
with|mobile/src/data/backend.ts
with|mobile/src/data/supabaseBackend.ts
with|mobile/src/data/types.ts
with|mobile/src/demo/backend.ts
with|mobile/src/demo/types.ts
with|mobile/.maestro/run-devices.sh
with|mobile/.maestro/paths/*
flow|mobile/.maestro/*.yaml
all|*/_layout.tsx
all|mobile/src/theme/*
all|mobile/src/ui/*
all|mobile/package-lock.json
all|mobile/package.json
all|mobile/app.config.ts
all|.github/workflows/mobile.yml
areas teams|mobile/src/screens/serving/*
areas|mobile/src/screens/supperClub/*
areas teams|mobile/src/app/(member)/g/*/group/serving/*
areas|mobile/src/app/(member)/g/*/group/supper-club/*
areas roles|mobile/src/screens/homeCards/*
groups|mobile/src/screens/about/*
groups|mobile/src/screens/groups/*
groups|mobile/src/app/(member)/find-a-group/*
groups|mobile/src/app/(member)/g/*/group/about.tsx
groups|mobile/src/app/(member)/g/*/group/about-edit/*
groups|mobile/src/app/(member)/profile/add-group.tsx
groups|mobile/src/app/(member)/profile/find-a-group.tsx
account|mobile/src/screens/account/*
account|mobile/src/app/(member)/profile/settings.tsx
account|mobile/src/app/(member)/profile/feedback.tsx
account|mobile/src/app/(member)/profile/delete-account.tsx
account|mobile/src/app/(member)/profile/notifications.tsx
links|mobile/src/screens/links/*
links|mobile/src/app/join/*
links|mobile/src/app/setup-account.tsx
links|mobile/src/app/serving-link.tsx
links|mobile/src/app/+native-intent.tsx
announcements|mobile/src/screens/announcements/*
announcements|mobile/src/app/(member)/g/*/(home)/announcements/*
people group-settings|mobile/src/screens/groupSettings/sections.ts
people group-settings|mobile/src/screens/groupSettings/GroupSettings.tsx
group-settings|mobile/src/screens/groupSettings/Details.tsx
group-settings|mobile/src/screens/groupSettings/PrayerTeamSection.tsx
group-settings|mobile/src/screens/groupSettings/Privacy.tsx
group-settings|mobile/src/screens/groupSettings/Permissions*.tsx
group-settings|mobile/src/screens/groupSettings/permissionsList.ts
group-settings|mobile/src/screens/groupSettings/detailsDraft.ts
group-settings|mobile/src/app/(member)/g/*/group/settings/details.tsx
group-settings|mobile/src/app/(member)/g/*/group/settings/privacy.tsx
group-settings|mobile/src/app/(member)/g/*/group/settings/permission*.tsx
people|mobile/src/screens/groupSettings/*
teams|mobile/src/app/(member)/g/*/group/settings/teams.tsx
people|mobile/src/app/(member)/g/*/group/settings/*
directory roles people|mobile/src/app/(member)/g/*/directory/add-*
directory roles people|mobile/src/app/(member)/g/*/directory/edit-member/*
church-admin|mobile/src/screens/churchAdmin/*
church-admin|mobile/src/app/(member)/profile/admin/*
roles people church-admin|mobile/src/screens/home/ToDo.tsx
roles people|mobile/src/screens/home/toDoRows.ts
setup|mobile/src/screens/setup/*
setup|mobile/src/app/(member)/setup/*
directory roles|mobile/src/app/(member)/g/*/directory/*
directory roles|mobile/src/app/(member)/profile/household*
roles|mobile/src/screens/home/*
events roles|mobile/src/screens/calendar/*
roles|mobile/src/app/(member)/g/*/(home)/*
events roles|mobile/src/app/(member)/g/*/calendar/*
roles|mobile/src/app/(member)/g/*/group/give/*
roles|mobile/src/app/(member)/g/*/group/lessons/*
prayer|mobile/src/app/(member)/g/*/prayer/*
prayer|mobile/src/screens/Prayer*
prayer|mobile/src/screens/prayer*
prayer|mobile/src/screens/usePrayer*
prayer|mobile/src/screens/usePraying.ts
prayer|mobile/src/screens/commentPoster.ts
'

# The rows in paths/*.txt, in name order; blank and # lines are skipped.
path_files() {
  local file
  for file in "$HERE"/paths/*.txt; do
    [ -e "$file" ] || continue
    grep -v -e '^[[:space:]]*#' -e '^[[:space:]]*$' "$file" || true
  done
}
path_rows="$path_table
$(path_files)"

# Sets $found to the groups the rows give one path, or to "unlisted" when no
# row names it.
groups_for() {
  local line pattern
  found=unlisted
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    pattern=${line#*|}
    # shellcheck disable=SC2254 # the pattern is a glob on purpose
    case "$1" in
      $pattern)
        found=${line%%|*}
        break
        ;;
    esac
  done <<<"$path_rows"
  [ "$found" != flow ] || flow_groups "$1"
}

# "group flow" for each flow file each group runs besides the tab flow's, and
# "tabs flow" for the tab flow's; read once from dry runs.
flow_map=
load_flow_map() {
  [ -z "$flow_map" ] || return 0
  local base group
  base=$("$SELF" --groups tabs --dry-run 2>/dev/null </dev/null)
  flow_map=$(awk '{ print "tabs", $3 }' <<<"$base")
  for group in $pr_every_group; do
    flow_map="$flow_map
$("$SELF" --groups "$group" --dry-run 2>/dev/null </dev/null | grep -vxF "$base" | awk -v g="$group" '{ print g, $3 }' || true)"
  done
}

# Sets $found to the groups that run a flow file, directly or through the
# flows that run it: "none" when only the tab flow does, and "all" when
# nothing does, so a flow no group names runs on its own.
flow_groups() {
  local name=${1#mobile/.maestro/} queue next group file groups="" known=false seen=" "
  case "$name" in
    */*)
      found=all
      return 0
      ;;
  esac
  load_flow_map
  queue=$name
  while [ -n "$queue" ]; do
    next=${queue%% *}
    queue=${queue#"$next"}
    queue=${queue# }
    case "$seen" in *" $next "*) continue ;; esac
    seen="$seen$next "
    while IFS= read -r group; do
      [ -n "$group" ] || continue
      known=true
      [ "$group" != tabs ] || continue
      case " $groups " in
        *" $group "*) ;;
        *) groups="$groups $group" ;;
      esac
    done <<<"$(awk -v f="$next" '$2 == f { print $1 }' <<<"$flow_map")"
    while IFS= read -r file; do
      [ -n "$file" ] || continue
      file=$(basename "$file")
      [ "$file" = "$next" ] || queue="$queue $file"
    done <<<"$(grep -lE "(^|[^A-Za-z0-9_.-])${next//./\\.}([^A-Za-z0-9_.-]|\$)" "$HERE"/*.yaml 2>/dev/null || true)"
    queue=${queue# }
  done
  if [ -n "$groups" ]; then
    found=${groups# }
  elif $known; then
    found=none
  else
    found=all
  fi
}

# Whether the --added list names the path.
is_added() {
  [ -n "$added" ] && [ -s "$added" ] && grep -qxF -- "$1" "$added"
}

# Sets $chosen to the groups to run besides the tab flow, and $why to the
# reason when that is every group.
choose() {
  chosen=
  why=
  local path group
  if $all; then
    chosen=$every_group
    why="--all"
    return 0
  fi
  if $groups_given; then
    local expanded=
    for group in $named; do
      if [ "$group" = all ]; then
        expanded="$expanded $pr_every_group"
        why="every group was named"
      else
        expanded="$expanded $group"
      fi
    done
    for group in $expanded; do
      [ "$group" != tabs ] || continue
      case " $chosen " in
        *" $group "*) ;;
        *) chosen="$chosen $group" ;;
      esac
    done
    if [ -z "$why" ] && wants_every "$pr_every_group"; then
      why="every group was named"
    fi
    chosen=${chosen# }
    return 0
  fi
  if ! $changed_given; then
    chosen=$every_group
    why="no list of changed paths was given"
    return 0
  fi
  if [ ! -s "$changed" ]; then
    chosen=$pr_every_group
    why="the list of changed paths is missing or empty"
    return 0
  fi
  local shared=
  while IFS= read -r path || [ -n "$path" ]; do
    [ -n "$path" ] || continue
    groups_for "$path"
    if [ "$found" = unlisted ]; then
      found=all
      case "$path" in
        mobile/src/app/*) ;;
        # Metro picks an added platform file for importers that never changed.
        *.ios.ts | *.ios.tsx | *.native.ts | *.native.tsx) ;;
        mobile/src/*) ! is_added "$path" || found=with ;;
      esac
    fi
    case "$found" in
      all)
        chosen=$pr_every_group
        why="$path changed"
        return 0
        ;;
      none) continue ;;
      with)
        shared=${shared:-$path}
        continue
        ;;
    esac
    for group in $found; do
      case " $chosen " in
        *" $group "*) ;;
        *) chosen="$chosen $group" ;;
      esac
    done
  done <"$changed"
  chosen=${chosen# }
  if [ -z "$chosen" ] && [ -n "$shared" ]; then
    chosen=$pr_every_group
    why="$shared changed, and no other path names a flow group"
  fi
}

wants() {
  case " $chosen " in
    *" $1 "*) return 0 ;;
    *) return 1 ;;
  esac
}

# Whether $chosen holds every group in $1.
wants_every() {
  local group
  for group in $1; do
    wants "$group" || return 1
  done
}

# The flow files in this folder that neither list above names.
unnamed_flows() {
  local file name
  for file in "$HERE"/*.yaml; do
    [ -e "$file" ] || continue
    name=$(basename "$file")
    case " $group_flows $helper_flows " in
      *" $name "*) ;;
      *) echo "$name" ;;
    esac
  done
}

# The labels of the runs this part of a --shard run makes, one per line, in
# --all order. The weights are minutes, roughly: a flow run takes three to
# five and a first boot about ten.
shard_labels() {
  "$SELF" --all --dry-run 2>/dev/null | awk -v k="${shard%/*}" -v n="${shard#*/}" \
    -v slugs="iphone-se iphone-standard iphone-pro-max iphone-widest ipad" '
    BEGIN { boot = 3; std = "iphone-standard"; ns = split(slugs, slug, " ") }
    {
      label[NR] = $1
      shape = ""
      for (i = 1; i <= ns; i++) if (index($1, slug[i] "-") == 1) shape = slug[i]
      if (shape == "") { print "run-devices.sh: no shape for " $1 > "/dev/stderr"; exit 1 }
      shape_of[NR] = shape
      if (shape == std) { nstd++; std_line[nstd] = NR; next }
      if (!(shape in runs)) { nother++; other[nother] = shape }
      runs[shape]++
    }
    END {
      for (s = 1; s <= n; s++) w[s] = 0
      for (j = 1; j <= nother; j++) {
        s = (n == 1) ? 1 : ((j - 1) % (n - 1)) + 1
        part[other[j]] = s
        w[s] += runs[other[j]] + boot
      }
      total = NR + boot * (nother + (nstd > 0 ? n : 0))
      target = int((total + n - 1) / n)
      pos = 0
      for (s = 1; s < n; s++) {
        x = target - w[s] - boot
        if (x > nstd - pos - 1) x = nstd - pos - 1
        if (x < 0) x = 0
        for (i = 1; i <= x; i++) std_part[std_line[pos + i]] = s
        pos += x
      }
      for (i = pos + 1; i <= nstd; i++) std_part[std_line[i]] = n
      for (i = 1; i <= NR; i++) {
        s = (shape_of[i] == std) ? std_part[i] : part[shape_of[i]]
        if (s == k) print label[i]
      }
    }'
}

mine=
if [ -n "$shard" ]; then
  mine=$(shard_labels)
fi

# Whether this part makes the run with this label; every run is mine unless
# --shard was given.
owns() {
  [ -n "$shard" ] || return 0
  case $'\n'"$mine"$'\n' in
    *$'\n'"$1"$'\n'*) return 0 ;;
    *) return 1 ;;
  esac
}

# Whether this part makes any run on the shape, or any of its dark-mode runs.
owns_shape() {
  [ -n "$shard" ] || return 0
  grep -q "^$1-" <<<"$mine"
}
owns_dark() {
  [ -n "$shard" ] || return 0
  grep -q "^$1-.*-dark\$\|^$1-dark\$" <<<"$mine"
}

# A line for the log and devices.txt; a dry run keeps its output to the flow list.
note() {
  if $dry_run; then
    echo "$1" >&2
  else
    echo "$1" | tee -a "$OUT/devices.txt"
  fi
}

runtime=
if ! $dry_run; then
  runtime=$(xcrun simctl list runtimes -j | jq -r '[.runtimes[] | select(.platform == "iOS" and .isAvailable)] | last | .identifier')
fi

# The newest device type whose name matches, among those the runtime supports.
pick() {
  xcrun simctl list runtimes -j | jq -r --arg rt "$runtime" --arg re "$1" \
    '.runtimes[] | select(.identifier == $rt) | [.supportedDeviceTypes[] | select(.name | test($re))] | sort_by(.name) | last | .name // empty'
}

# slug|wanted device name|fallback. The widest iPhone stands in for a phone
# that unfolds wider than a Pro Max.
if $all; then
  shapes=(
    "iphone-se|^iPhone SE|^iPhone 1[0-9]e$"
    "iphone-standard|^iPhone 17$|^iPhone 1[0-9]$"
    "iphone-pro-max|Pro Max$|Pro Max$"
    "iphone-widest|^iPhone Air$|Plus$"
    "ipad|^iPad Pro 13|^iPad Air 13"
  )
else
  shapes=("iphone-standard|^iPhone 17$|^iPhone 1[0-9]$")
fi

# A fresh simulator shows the keyboard's swipe-typing introduction the first
# time a field takes focus, and that swallows the text Maestro types.
quiet_keyboard() {
  local key
  for key in DidShowContinuousPathIntroduction DidShowGestureKeyboardIntroduction; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool true || return 1
  done
  for key in KeyboardAutocorrection KeyboardPrediction KeyboardContinuousPathEnabled; do
    xcrun simctl spawn "$1" defaults write com.apple.Preferences "$key" -bool false || return 1
  done
}

# One more attempt when a flow fails: the driver on a shared runner stalls now
# and then. The first attempt's Maestro output is kept beside the second's.
run_flow() {
  local udid=$1 label=$2 size=$3
  shift 3
  owns "$label" || return 0
  if $dry_run; then
    echo "$label $size ${1:-tabs.yaml}${2:+ ${*:2}}"
    return 0
  fi
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" "$@" && return 0
  echo "$label: retrying" | tee -a "$OUT/devices.txt"
  rm -rf "$OUT/maestro-$label-first-try"
  mv "$OUT/maestro-$label" "$OUT/maestro-$label-first-try" 2>/dev/null || true
  "$HERE/run-flow.sh" "$udid" "$label" "$size" "$OUT" "$@"
}

# A pull request runs each multi-role group as a leader, who sees the most; its
# member and church admin runs come in the nightly --all run.
one_role=false
if { $changed_given || $groups_given; } && ! $all; then
  one_role=true
fi
runs_as() { ! $one_role || [ "$1" = leader ]; }

# The roles flow as a leader and as the church admin. The suffix marks the
# labels of a run in another mode, such as -dark.
run_roles() {
  local status=0
  run_flow "$1" "$2-leader$3" large roles.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-church-admin$3" large roles.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# The groups flow: About, Edit About for the two who lead, Find a group and the
# Add or Request a group form, as a member, a leader and the church admin.
run_groups() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-groups-member$3" large groups.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-groups-leader$3" large groups.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-groups-church-admin$3" large groups.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Serving and Supper club as the member, a leader and the church admin.
run_areas() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-areas-member$3" large serving-supper.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-areas-leader$3" large serving-supper.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-areas-church-admin$3" large serving-supper.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Settings, Notifications' email switches, Send feedback, the data download and
# the Delete my account review, as the member, a leader and the church admin.
run_account() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-account-member$3" large settings.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-account-leader$3" large settings.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-account-church-admin$3" large settings.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Calendar's add button and an event's actions: the member sees neither, and a
# leader and the church admin add an event, edit it and delete it.
run_events() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-events-member$3" large events.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-events-leader$3" large events.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-events-church-admin$3" large events.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# The invite and account setup links, signed out and then signed in, as the
# member, a leader and the church admin.
run_links() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-links-member$3" large links.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-links-leader$3" large links.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-links-church-admin$3" large links.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Announcements, and for a leader and the church admin Drafts and scheduled and
# the add, edit and delete forms, as the member, a leader and the church admin.
run_announcements() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-announcements-member$3" large announcements.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-announcements-leader$3" large announcements.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-announcements-church-admin$3" large announcements.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Home's To do, Requests to join, Group settings, Invite links, Labels and the
# Directory's member actions, as the member, a leader and the church admin.
run_people() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-people-member$3" large people.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-people-leader$3" large people.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-people-church-admin$3" large people.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Details, Privacy and joining and Permissions under Group settings, as the member, a leader
# and the church admin.
run_group_settings() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-group-settings-member$3" large group-settings.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-group-settings-leader$3" large group-settings.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-group-settings-church-admin$3" large group-settings.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Share a request, search, Mark answered, and deleting a comment and a request,
# as the member, a leader and the church admin.
run_prayer() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-prayer-member$3" large prayer.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-prayer-leader$3" large prayer.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-prayer-church-admin$3" large prayer.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Group settings › Teams, a team's roster, Team settings and Email the team, as the
# member, a leader and the church admin.
run_teams() {
  local status=0
  ! runs_as member || run_flow "$1" "$2-teams-member$3" large teams.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  run_flow "$1" "$2-teams-leader$3" large teams.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as admin || run_flow "$1" "$2-teams-church-admin$3" large teams.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  return "$status"
}

# Church admin's pages as the church admin, whose run is the one a pull request needs, and their
# absence for a leader and a member.
run_church_admin() {
  local status=0
  run_flow "$1" "$2-church-admin-pages$3" large church-admin.yaml ROLE=admin EMAIL=admin@local.dev || status=1
  run_flow "$1" "$2-church-admin-pages-leader$3" large church-admin.yaml ROLE=leader EMAIL=zoe.dummyfield@example.test || status=1
  ! runs_as member || run_flow "$1" "$2-church-admin-pages-member$3" large church-admin.yaml ROLE=member EMAIL=henry.mockingham@example.test || status=1
  return "$status"
}

# simctl has no switch for Reduce Transparency; this is the setting the
# Settings app writes. The flow's clean launch starts the app after it.
reduce_transparency() {
  $dry_run && return 0
  xcrun simctl spawn "$1" defaults write com.apple.Accessibility EnhancedBackgroundContrastEnabled -bool "$2"
}

if [ -n "$boot" ]; then
  for shape in "${shapes[@]}"; do
    IFS='|' read -r slug want fallback <<<"$shape"
    owns_shape "$slug" && break
  done
  name=$(pick "$want")
  [ -n "$name" ] || name=$(pick "$fallback")
  [ -n "$name" ] || exit 0
  udid=$(xcrun simctl create "$sim_prefix-$slug" "$name" "$runtime")
  xcrun simctl boot "$udid"
  echo "$slug $udid" >"$boot"
  echo "$slug: booting $name"
  exit 0
fi

if $dry_run; then
  APP=
  OUT=
else
  APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
  mkdir -p "$2"
  OUT="$(cd "$2" && pwd)"
  echo "iOS runtime: $runtime" | tee "$OUT/devices.txt"
fi

choose
if [ -n "$shard" ]; then
  note "part $shard of the --all run: $(grep -c . <<<"$mine") flow runs"
fi
if [ -n "$why" ]; then
  note "flows: every group ($why)"
else
  note "flows: tabs${chosen:+ $chosen}"
fi

ready_slug=
ready_udid=
if [ -n "$prebooted" ] && [ -s "$prebooted" ]; then
  read -r ready_slug ready_udid <"$prebooted"
fi

# Every flow chosen for one simulator.
run_shape() {
  local udid=$1 slug=$2 status=0 size sizes=large label name
  if $all; then
    sizes="large accessibility-extra-extra-extra-large"
  fi
  for size in $sizes; do
    label="$slug-$([ "$size" = large ] && echo default || echo largest-text)"
    run_flow "$udid" "$label" "$size" || status=1
    if wants setup; then
      run_flow "$udid" "$label-setup" "$size" setup.yaml || status=1
    fi
  done
  [ "$slug" = iphone-standard ] || return "$status"
  if wants roles; then
    run_roles "$udid" "$slug" "" || status=1
  fi
  if wants directory; then
    run_flow "$udid" "$slug-directory" large directory.yaml || status=1
  fi
  if wants groups; then
    run_groups "$udid" "$slug" "" || status=1
  fi
  if wants areas; then
    run_areas "$udid" "$slug" "" || status=1
  fi
  if wants account; then
    run_account "$udid" "$slug" "" || status=1
  fi
  if wants events; then
    run_events "$udid" "$slug" "" || status=1
  fi
  if wants links; then
    run_links "$udid" "$slug" "" || status=1
  fi
  if wants announcements; then
    run_announcements "$udid" "$slug" "" || status=1
  fi
  if wants people; then
    run_people "$udid" "$slug" "" || status=1
  fi
  if wants group-settings; then
    run_group_settings "$udid" "$slug" "" || status=1
  fi
  if wants prayer; then
    run_prayer "$udid" "$slug" "" || status=1
  fi
  if wants teams; then
    run_teams "$udid" "$slug" "" || status=1
  fi
  if wants church-admin; then
    run_church_admin "$udid" "$slug" "" || status=1
  fi
  if [ -n "$why" ]; then
    while IFS= read -r name; do
      [ -n "$name" ] || continue
      run_flow "$udid" "$slug-${name%.yaml}" large "$name" ROLE=member EMAIL=henry.mockingham@example.test || status=1
    done <<<"$(unnamed_flows)"
  fi
  if wants reduce-transparency && owns "$slug-reduce-transparency"; then
    if reduce_transparency "$udid" true; then
      run_flow "$udid" "$slug-reduce-transparency" large || status=1
      reduce_transparency "$udid" false || true
    else
      note "$slug: Reduce Transparency could not be switched on"
      status=1
    fi
  fi
  # Nightly and by hand only: with the dark repeats a pull request's run
  # outgrows its time limit. Last, so a failed switch back cannot darken the
  # light runs.
  if $all && owns_dark "$slug"; then
    if $dry_run || xcrun simctl ui "$udid" appearance dark; then
      run_flow "$udid" "$slug-dark" large || status=1
      run_roles "$udid" "$slug" -dark || status=1
      run_groups "$udid" "$slug" -dark || status=1
      run_areas "$udid" "$slug" -dark || status=1
      $dry_run || xcrun simctl ui "$udid" appearance light || true
    else
      note "$slug: dark mode could not be switched on"
      status=1
    fi
  fi
  return "$status"
}

# Simulators run one at a time: booting the next one alongside left the
# Maestro driver too little of the runner to start in time.
failed=0
for shape in "${shapes[@]}"; do
  IFS='|' read -r slug want fallback <<<"$shape"
  owns_shape "$slug" || continue
  if $dry_run; then
    run_shape dry-run "$slug"
    continue
  fi
  name=$(pick "$want")
  [ -n "$name" ] || name=$(pick "$fallback")
  if [ -z "$name" ]; then
    echo "$slug: no simulator matches on $runtime" | tee -a "$OUT/devices.txt"
    failed=1
    continue
  fi
  echo "$slug: $name" | tee -a "$OUT/devices.txt"
  udid=
  if [ "$slug" = "$ready_slug" ]; then
    udid=$ready_udid
  elif udid=$(xcrun simctl create "$sim_prefix-$slug" "$name" "$runtime"); then
    xcrun simctl boot "$udid" || true
  fi
  # A shape whose simulator will not boot or take the app fails on its own;
  # the shapes after it still run. A first boot takes about ten minutes, and a
  # stalled one never returns.
  if [ -z "$udid" ] ||
    ! perl -e 'alarm 900; exec @ARGV or die' xcrun simctl bootstatus "$udid" -b >/dev/null ||
    ! quiet_keyboard "$udid" ||
    ! xcrun simctl install "$udid" "$APP"; then
    echo "$slug: simulator setup failed" | tee -a "$OUT/devices.txt"
    failed=1
  else
    run_shape "$udid" "$slug" || failed=1
  fi
  if [ -n "$udid" ]; then
    xcrun simctl shutdown "$udid" || true
    xcrun simctl delete "$udid" || true
  fi
done

exit "$failed"
