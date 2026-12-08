#!/usr/bin/env bash
# Checks which flows run-devices.sh chooses for a list of changed paths, from
# its --dry-run output. Needs no Mac: a dry run touches no simulator.
# Usage: run-devices.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

member="ROLE=member EMAIL=henry.mockingham@example.test"
leader="ROLE=leader EMAIL=zoe.dummyfield@example.test"
admin="ROLE=admin EMAIL=admin@local.dev"

tabs="iphone-standard-default large tabs.yaml"
setup="iphone-standard-default-setup large setup.yaml"
roles="iphone-standard-leader large roles.yaml $leader
iphone-standard-church-admin large roles.yaml $admin"
directory="iphone-standard-directory large directory.yaml"
groups="iphone-standard-groups-member large groups.yaml $member
iphone-standard-groups-leader large groups.yaml $leader
iphone-standard-groups-church-admin large groups.yaml $admin"
areas="iphone-standard-areas-member large serving-supper.yaml $member
iphone-standard-areas-leader large serving-supper.yaml $leader
iphone-standard-areas-church-admin large serving-supper.yaml $admin"
account="iphone-standard-account-member large settings.yaml $member
iphone-standard-account-leader large settings.yaml $leader
iphone-standard-account-church-admin large settings.yaml $admin"
events="iphone-standard-events-member large events.yaml $member
iphone-standard-events-leader large events.yaml $leader
iphone-standard-events-church-admin large events.yaml $admin"
links="iphone-standard-links-member large links.yaml $member
iphone-standard-links-leader large links.yaml $leader
iphone-standard-links-church-admin large links.yaml $admin"
announcements="iphone-standard-announcements-member large announcements.yaml $member
iphone-standard-announcements-leader large announcements.yaml $leader
iphone-standard-announcements-church-admin large announcements.yaml $admin"
people="iphone-standard-people-member large people.yaml $member
iphone-standard-people-leader large people.yaml $leader
iphone-standard-people-church-admin large people.yaml $admin"
group_settings="iphone-standard-group-settings-member large group-settings.yaml $member
iphone-standard-group-settings-leader large group-settings.yaml $leader
iphone-standard-group-settings-church-admin large group-settings.yaml $admin"
prayer="iphone-standard-prayer-member large prayer.yaml $member
iphone-standard-prayer-leader large prayer.yaml $leader
iphone-standard-prayer-church-admin large prayer.yaml $admin"
teams="iphone-standard-teams-member large teams.yaml $member
iphone-standard-teams-leader large teams.yaml $leader
iphone-standard-teams-church-admin large teams.yaml $admin"
church_admin="iphone-standard-church-admin-pages large church-admin.yaml $admin
iphone-standard-church-admin-pages-leader large church-admin.yaml $leader
iphone-standard-church-admin-pages-member large church-admin.yaml $member"
reduce="iphone-standard-reduce-transparency large tabs.yaml"
everything="$tabs
$setup
$roles
$directory
$groups
$areas
$account
$events
$links
$announcements
$people
$group_settings
$prayer
$teams
$church_admin
$reduce"
# What a pull request runs when every group is called for: no Reduce
# Transparency pass.
pr_everything=$(echo "$everything" | grep -v reduce-transparency)

# One shape's tab and setup flows at both text sizes.
both_sizes() {
  local largest=accessibility-extra-extra-extra-large
  echo "$1-default large tabs.yaml"
  echo "$1-default-setup large setup.yaml"
  echo "$1-largest-text $largest tabs.yaml"
  echo "$1-largest-text-setup $largest setup.yaml"
}
weekly="$(both_sizes iphone-se)
$(both_sizes iphone-standard)
$roles
$directory
$groups
$areas
$account
$events
$links
$announcements
$people
$group_settings
$prayer
$teams
$church_admin
$reduce
iphone-standard-dark large tabs.yaml
iphone-standard-leader-dark large roles.yaml $leader
iphone-standard-church-admin-dark large roles.yaml $admin
iphone-standard-groups-member-dark large groups.yaml $member
iphone-standard-groups-leader-dark large groups.yaml $leader
iphone-standard-groups-church-admin-dark large groups.yaml $admin
iphone-standard-areas-member-dark large serving-supper.yaml $member
iphone-standard-areas-leader-dark large serving-supper.yaml $leader
iphone-standard-areas-church-admin-dark large serving-supper.yaml $admin
$(both_sizes iphone-pro-max)
$(both_sizes iphone-widest)
$(both_sizes ipad)"

check() {
  local title=$1 want=$2 got=$3
  if [ "$got" = "$want" ]; then
    echo "ok: $title"
  else
    echo "FAILED: $title"
    diff <(echo "$want") <(echo "$got") | sed 's/^/  /' || true
    failures=$((failures + 1))
  fi
}

# The flows chosen when the given paths changed.
chosen_for() {
  printf '%s\n' "$@" >"$tmp/paths"
  "$HERE/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null
}

# A pull request runs each group as a leader only, so a list it chooses from
# drops the member and church admin runs.
leader_only() {
  echo "$1" | grep -Ev '^[^ ]*-(member|church-admin) ' || true
}

expect() {
  local title=$1 want=$2
  shift 2
  check "$title" "$(leader_only "$want")" "$(chosen_for "$@")"
}

expect "a serving screen runs the tab flow, Serving and Supper club, and Teams" "$tabs
$areas
$teams" "mobile/src/screens/serving/ServingView.tsx"
expect "a serving route runs Serving and Supper club, and Teams" "$tabs
$areas
$teams" "mobile/src/app/(member)/g/[groupId]/group/serving/team-settings.tsx"
expect "the Teams page under Group settings" "$tabs
$teams" "mobile/src/app/(member)/g/[groupId]/group/settings/teams.tsx"
expect "a Supper club route" "$tabs
$areas" "mobile/src/app/(member)/g/[groupId]/group/supper-club/index.tsx"
expect "a Home card" "$tabs
$roles
$areas" "mobile/src/screens/homeCards/ServingCard.tsx"
expect "an About screen" "$tabs
$groups" "mobile/src/screens/about/AboutView.tsx"
expect "Settings and the account screens" "$tabs
$account" "mobile/src/app/(member)/profile/delete-account.tsx" "mobile/src/screens/account/shareDataFile.ts"
expect "an Announcements screen or route" "$tabs
$announcements" "mobile/src/screens/announcements/AnnouncementForm.tsx" \
  "mobile/src/app/(member)/g/[groupId]/(home)/announcements/drafts.tsx"
expect "Find a group" "$tabs
$groups" "mobile/src/app/(member)/find-a-group/index.tsx"
expect "a first-time setup step" "$tabs
$setup" "mobile/src/app/(member)/setup/contact.tsx"
expect "a Directory route" "$tabs
$roles
$directory" "mobile/src/app/(member)/g/[groupId]/directory/index.tsx"
expect "the Household page" "$tabs
$roles
$directory" "mobile/src/app/(member)/profile/household-edit.tsx"
expect "a Calendar screen" "$tabs
$roles
$events" "mobile/src/screens/calendar/WeekView.tsx"
expect "the Event form" "$tabs
$roles
$events" "mobile/src/screens/calendar/EventForm.tsx" "mobile/src/app/(member)/g/[groupId]/calendar/edit/[eventId].tsx"
expect "a Give route" "$tabs
$roles" "mobile/src/app/(member)/g/[groupId]/group/give/index.tsx"
expect "a link screen" "$tabs
$links" "mobile/src/screens/links/JoinGroup.tsx" "mobile/src/app/join/family/[token].tsx" "mobile/src/app/+native-intent.tsx"
expect "a Group settings page" "$tabs
$people" "mobile/src/app/(member)/g/[groupId]/group/settings/invites.tsx" "mobile/src/screens/groupSettings/LabelsList.tsx"
expect "a Group settings page of the leader's own" "$tabs
$group_settings" "mobile/src/screens/groupSettings/Details.tsx" "mobile/src/app/(member)/g/[groupId]/group/settings/permission.tsx"
expect "Group settings' list of sections" "$tabs
$people
$group_settings" "mobile/src/screens/groupSettings/sections.ts"
expect "Add member in the Directory" "$tabs
$roles
$directory
$people" "mobile/src/app/(member)/g/[groupId]/directory/add-member.tsx"
expect "Home's To do" "$tabs
$roles
$people
$church_admin" "mobile/src/screens/home/ToDo.tsx"
expect "a Church admin screen or route" "$tabs
$church_admin" "mobile/src/screens/churchAdmin/Members.tsx" "mobile/src/app/(member)/profile/admin/members/[id].tsx"
expect "a Prayer route or screen runs the prayer flow" "$tabs
$prayer" "mobile/src/app/(member)/g/[groupId]/prayer/index.tsx" "mobile/src/screens/PrayerThread.tsx" \
  "mobile/src/screens/prayerRules.ts" "mobile/src/screens/usePrayerActions.ts"

for path in \
  mobile/README.md \
  mobile/src/screens/serving/dates.test.ts \
  mobile/src/data/types.test.ts \
  mobile/src/screens/EventDetail.test.tsx \
  docs/design/IPHONE-APP.md \
  docs-site/content/docs/run/iphone-app.mdx \
  mobile/scripts/phone-dev.sh \
  mobile/ios-entitlements.json \
  mobile/.maestro/tabs.yaml \
  mobile/.maestro/run-devices.test.sh; do
  expect "$path runs the tab flow only" "$tabs" "$path"
done

for path in \
  mobile/src/theme/palette.ts \
  mobile/src/data/backend.ts \
  mobile/src/demo/fixtures.ts \
  "mobile/src/app/(member)/g/[groupId]/group/serving/_layout.tsx" \
  mobile/src/app/_layout.tsx \
  mobile/src/ui/Button.tsx \
  mobile/.maestro/run-flow.sh \
  mobile/.maestro/run-devices.sh \
  mobile/.maestro/paths/prayer.txt \
  mobile/src/data/supabaseBackend.ts \
  mobile/src/data/homeReads.ts \
  mobile/src/demo/backend.ts \
  mobile/src/demo/seedPeople.ts \
  mobile/package-lock.json \
  mobile/package.json \
  mobile/app.config.ts \
  .github/workflows/mobile.yml \
  mobile/src/screens/GroupChip.tsx \
  mobile/src/shared/names.ts \
  "mobile/src/app/(member)/profile/my-profile.tsx" \
  lib/types.ts \
  supabase/seed.sql \
  some/unknown/path.txt; do
  expect "$path runs every flow but Reduce Transparency" "$pr_everything" "$path"
done

# A flow file runs the groups that run it, or that run a flow that runs it.
expect "a group's flow file runs that group" "$tabs
$prayer" "mobile/.maestro/prayer.yaml"
expect "the Teams flow runs Teams" "$tabs
$teams" "mobile/.maestro/teams.yaml"
expect "the Serving and Supper club flow runs that group" "$tabs
$areas" "mobile/.maestro/serving-supper.yaml"
expect "the Settings flow runs the account group" "$tabs
$account" "mobile/.maestro/settings.yaml"
expect "a flow other flows run selects the groups that run them" "$tabs
$roles" "mobile/.maestro/give.yaml"
expect "the link helper runs the links group" "$tabs
$links" "mobile/.maestro/open-link.yaml"

# An area's own data and demo files run that area.
expect "the prayer board reads run the prayer flow" "$tabs
$prayer" "mobile/src/data/prayerBoard.ts"
expect "a serving data file runs Serving, Teams and Home" "$tabs
$roles
$areas
$teams" "mobile/src/data/servingTeamWrites.ts"
expect "the demo Group settings run that group" "$tabs
$group_settings" "mobile/src/demo/groupSettings.ts"

# Shared files add what the rest of the change calls for, and never nothing.
expect "the shared backend files with a prayer screen run the prayer flow" "$tabs
$prayer" "mobile/src/data/backend.ts" "mobile/src/data/supabaseBackend.ts" "mobile/src/demo/backend.ts" \
  "mobile/src/data/types.ts" "mobile/src/screens/PrayerCard.tsx"
expect "the shared backend files with only docs and tests run every flow" "$pr_everything" \
  "mobile/src/data/backend.ts" "mobile/README.md" "mobile/src/data/backend.test.ts"
expect "the flow runner with a new group's flow runs that group" "$tabs
$teams" "mobile/.maestro/run-devices.sh" "mobile/.maestro/teams.yaml"

# Why every group runs, from the line the dry run logs.
reason_for() {
  printf '%s\n' "$@" >"$tmp/paths"
  "$HERE/run-devices.sh" --changed "$tmp/paths" --dry-run 2>"$tmp/reason" >/dev/null
  cat "$tmp/reason"
}
check "a shared file alone names itself as the reason" \
  "flows: every group (mobile/src/data/backend.ts changed, and no other path names a flow group)" \
  "$(reason_for mobile/src/data/backend.ts)"

# --added: a new file outside the routes reaches a screen only through what
# imports it, which the same change lists.
added_for() {
  local spec
  : >"$tmp/paths"
  : >"$tmp/added"
  for spec in "$@"; do
    echo "${spec#? }" >>"$tmp/paths"
    [ "${spec%% *}" != A ] || echo "${spec#? }" >>"$tmp/added"
  done
  "$HERE/run-devices.sh" --changed "$tmp/paths" --added "$tmp/added" --dry-run 2>/dev/null
}
check "a new data file alone runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/src/data/churchAdminWrites.ts")"
check "a new data file with a Give route runs what the route calls for" "$(leader_only "$tabs
$roles")" "$(added_for "A mobile/src/data/churchAdminWrites.ts" "M mobile/src/app/(member)/g/[groupId]/group/give/index.tsx")"
check "a new route the table does not name runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/src/app/(member)/new-page.tsx" "M mobile/src/screens/PrayerCard.tsx")"
check "a new copy with a prayer screen runs the prayer flow" "$(leader_only "$tabs
$prayer")" "$(added_for "A mobile/src/shared/newCopy.ts" "M mobile/src/screens/PrayerCard.tsx")"
check "a new platform file runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/src/shared/newCopy.ios.ts" "M mobile/src/screens/PrayerCard.tsx")"
check "a changed copy the table does not name still runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "M mobile/src/shared/newCopy.ts" "M mobile/src/screens/PrayerCard.tsx")"
expect "without --added a new file the table does not name runs every flow" "$pr_everything" \
  "mobile/src/shared/newCopy.ts" "mobile/src/screens/PrayerCard.tsx"

# Feature pull requests' own lists of changed paths, A for an added file and
# M for a changed one, in test-changes/.
change_list() {
  local spec specs=()
  while IFS= read -r spec; do
    [ -z "${2:-}" ] || ! grep -qE -- "$2" <<<"$spec" || continue
    specs+=("$spec")
  done <"$HERE/test-changes/$1.txt"
  added_for "${specs[@]}"
}
check "a prayer feature runs the prayer flow alone" "$(leader_only "$tabs
$prayer")" "$(change_list prayer-actions)"
check "a serving teams feature that changes a layout and a shared control runs every flow" \
  "$(leader_only "$pr_everything")" "$(change_list serving-teams)"
check "a serving teams feature's own files run Serving, Teams, Home and Group settings" "$(leader_only "$tabs
$roles
$areas
$people
$group_settings
$teams")" "$(change_list serving-teams '_layout\.tsx|SwitchRow')"
check "a Group settings feature that changes shared screens runs every flow" \
  "$(leader_only "$pr_everything")" "$(change_list group-settings)"
check "a Group settings feature's own files run Group settings and what its demo changes" "$(leader_only "$tabs
$roles
$areas
$people
$group_settings
$teams")" "$(change_list group-settings 'subscribe-calendar|switch-group|AllGroupsHome|GroupChip|groupAreas|^M mobile/src/shared/|mobile/src/(theme|ui)/')"

expect "two areas run both" "$tabs
$groups
$areas
$teams" "mobile/README.md" "mobile/src/screens/serving/ServingView.tsx" "mobile/src/screens/groups/FindAGroup.tsx"
expect "an area and a shared path run every flow but Reduce Transparency" "$pr_everything" \
  "mobile/src/screens/serving/ServingView.tsx" "mobile/src/theme/tokens.ts"

: >"$tmp/empty"
check "an empty list runs every flow but Reduce Transparency" "$(leader_only "$pr_everything")" \
  "$("$HERE/run-devices.sh" --changed "$tmp/empty" --dry-run 2>/dev/null)"
check "a missing list runs every flow but Reduce Transparency" "$(leader_only "$pr_everything")" \
  "$("$HERE/run-devices.sh" --changed "$tmp/missing" --dry-run 2>/dev/null)"
check "no list runs every flow" "$everything" \
  "$("$HERE/run-devices.sh" --dry-run 2>/dev/null)"

got=$(chosen_for "mobile/src/theme/palette.ts")
case "$got" in
  *-dark* | *largest-text*)
    echo "FAILED: a pull request run repeats a flow in dark mode or at the largest text size"
    failures=$((failures + 1))
    ;;
  *) echo "ok: a pull request run has no dark-mode or largest-text repeat" ;;
esac

case "$got" in
  *reduce-transparency*)
    echo "FAILED: a pull request run has a Reduce Transparency pass"
    failures=$((failures + 1))
    ;;
  *) echo "ok: a pull request run has no Reduce Transparency pass" ;;
esac

case "$got" in
  *-member\ * | *-church-admin\ *)
    echo "FAILED: a pull request run repeats a group as a member or the church admin"
    failures=$((failures + 1))
    ;;
  *) echo "ok: a pull request run has each group as a leader only" ;;
esac

check "--all runs every flow in every mode it covers" "$weekly" \
  "$("$HERE/run-devices.sh" --all --dry-run 2>/dev/null)"
check "--all ignores the list of changed paths" "$weekly" \
  "$(printf '%s\n' mobile/README.md >"$tmp/paths" && "$HERE/run-devices.sh" --all --changed "$tmp/paths" --dry-run 2>/dev/null)"

# A flow file no group names still runs. The checks above already fail when
# this folder holds one, since it would add a line to every full list.
mkdir "$tmp/maestro"
cp "$HERE"/*.sh "$HERE"/*.yaml "$tmp/maestro/"
cp -R "$HERE/paths" "$tmp/maestro/"
cp "$HERE/tabs.yaml" "$tmp/maestro/new-area.yaml"
printf '%s\n' mobile/.maestro/new-area.yaml >"$tmp/paths"
check "a new flow file runs on the pull request that adds it" "$(leader_only "$tabs
$setup
$roles
$directory
$groups
$areas
$account
$events
$links
$announcements
$people
$group_settings
$prayer
$teams
$church_admin
iphone-standard-new-area large new-area.yaml $member")" "$("$tmp/maestro/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
case "$("$tmp/maestro/run-devices.sh" --all --dry-run 2>/dev/null)" in
  *"iphone-standard-new-area large new-area.yaml"*) echo "ok: a new flow file runs with --all" ;;
  *)
    echo "FAILED: a new flow file runs with --all"
    failures=$((failures + 1))
    ;;
esac

# Rows in paths/*.txt: read after the inline table and before the paths no
# row names.
printf '%s\n' "# a comment" "" "account|mobile/src/data/homeReads.ts" "account|mobile/src/screens/serving/*" \
  >"$tmp/maestro/paths/zz-test.txt"
printf '%s\n' mobile/src/data/homeReads.ts >"$tmp/paths"
check "a row in a paths file selects its group" "$(leader_only "$tabs
$account")" "$("$tmp/maestro/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
printf '%s\n' mobile/src/screens/serving/ServingView.tsx >"$tmp/paths"
check "the inline table wins over a paths file" "$(leader_only "$tabs
$areas
$teams")" "$("$tmp/maestro/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
rm "$tmp/maestro/paths/zz-test.txt"

# --groups, the local check's choice: the tab flow and the named groups, by a
# pull request's rules.
named() {
  "$HERE/run-devices.sh" --groups "$1" --dry-run 2>/dev/null
}
check "--groups with one group" "$(leader_only "$tabs
$areas")" "$(named areas)"
check "--groups with several groups, in the usual order" "$(leader_only "$tabs
$setup
$groups
$people")" "$(named "people groups setup")"
check "--groups tabs runs the tab flow only" "$tabs" "$(named tabs)"
check "--groups all runs what a pull request runs for every group" \
  "$(leader_only "$pr_everything")" "$(named all)"
check "--groups all keeps Reduce Transparency named after it" \
  "$(leader_only "$pr_everything")
$reduce" "$(named "all reduce-transparency")"
check "--groups all keeps Reduce Transparency named before it" \
  "$(leader_only "$pr_everything")
$reduce" "$(named "reduce-transparency all")"
check "--groups runs Reduce Transparency only when named" "$tabs
$reduce" "$(named reduce-transparency)"
got=$(named "areas account events")
case "$got" in
  *-dark* | *largest-text* | *-member\ * | *-church-admin\ *)
    echo "FAILED: --groups runs once, as a leader, at the default size, in light mode"
    failures=$((failures + 1))
    ;;
  *) echo "ok: --groups runs once, as a leader, at the default size, in light mode" ;;
esac

refused() {
  local title=$1
  shift
  if "$HERE/run-devices.sh" "$@" --dry-run >/dev/null 2>&1; then
    echo "FAILED: $title"
    failures=$((failures + 1))
  else
    echo "ok: $title"
  fi
}
refused "--groups refuses a name that is no group" --groups "areas nonsense"
refused "--groups refuses an empty list" --groups " "
refused "--groups and --changed can't be given together" --groups areas --changed "$tmp/empty"
refused "--shard refuses a part past the last" --shard 4/3
refused "--shard refuses part 0" --shard 0/3
refused "--shard refuses a value that is not K/N" --shard 2

# --shard: the nightly run split across simulator jobs. Each part has runs of
# its own, no run is in two parts, and the parts together are the --all run.
all_sorted=$(echo "$weekly" | sort)
for n in 1 2 3 4 5; do
  union=
  for k in $(seq 1 "$n"); do
    part=$("$HERE/run-devices.sh" --shard "$k/$n" --dry-run 2>/dev/null)
    if [ -z "$part" ]; then
      echo "FAILED: --shard $k/$n has runs"
      failures=$((failures + 1))
    else
      echo "ok: --shard $k/$n has runs"
    fi
    check "--shard $k/$n keeps the --all order" "$(echo "$weekly" | grep -Fx -f <(echo "$part") || true)" "$part"
    union="$union${union:+
}$part"
  done
  check "the $n parts are the --all run, each run once" "$all_sorted" "$(echo "$union" | sort)"
done
check "--shard 1/1 is the --all run" "$weekly" "$("$HERE/run-devices.sh" --shard 1/1 --dry-run 2>/dev/null)"
dark_runs=$(echo "$weekly" | grep -e '-dark ')
check "the last of five parts makes every dark-mode run" "$dark_runs" \
  "$("$HERE/run-devices.sh" --shard 5/5 --dry-run 2>/dev/null | grep -e '-dark ')"
check "the last of five parts makes the Reduce Transparency run" "$reduce" \
  "$("$HERE/run-devices.sh" --shard 5/5 --dry-run 2>/dev/null | grep reduce-transparency)"
for k in 1 2 3 4; do
  case "$("$HERE/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null)" in
    *-dark\ * | *reduce-transparency*)
      echo "FAILED: part $k of five switches no mode"
      failures=$((failures + 1))
      ;;
    *) echo "ok: part $k of five switches no mode" ;;
  esac
done
# The full run's five parts are close in size: none has more than half as
# many flow runs again as another.
sizes=$(for k in 1 2 3 4 5; do "$HERE/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null | grep -c .; done | sort -n)
check "the five parts are close in size" yes \
  "$(echo "$sizes" | awk 'NR == 1 { lo = $1 } { hi = $1 } END { print (hi * 2 <= lo * 3) ? "yes" : "no" }')"
# A shape is never split: each part runs all of a shape's runs or none, but
# the standard iPhone's, which are cut in order.
for slug in iphone-se iphone-pro-max iphone-widest ipad; do
  holders=0
  for k in 1 2 3 4 5; do
    part=$("$HERE/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null)
    if grep -q "^$slug-" <<<"$part"; then
      holders=$((holders + 1))
    fi
  done
  check "one of five parts runs every $slug run" 1 "$holders"
done
# A new flow file lands in some part.
case "$(for k in 1 2 3 4 5; do "$tmp/maestro/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null; done)" in
  *"iphone-standard-new-area large new-area.yaml"*) echo "ok: a new flow file runs in one of the parts" ;;
  *)
    echo "FAILED: a new flow file runs in one of the parts"
    failures=$((failures + 1))
    ;;
esac

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
