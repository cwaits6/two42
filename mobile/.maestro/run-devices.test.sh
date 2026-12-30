#!/usr/bin/env bash
# Checks which flows run-devices.sh chooses for a list of changed paths, from
# its --dry-run output. Needs no Mac: a dry run touches no simulator.
# Two tiers, so that adding a flow group never edits this file:
# - The pinned tier runs against a copy of this folder holding only the groups,
#   flows and path files named below, and compares with lists written out by
#   hand. A group added later is not in the copy.
# - The live tier runs against this folder and checks only what holds for any
#   set of groups.
# Usage: run-devices.test.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
failures=0

PIN="$tmp/pinned"
mkdir -p "$PIN/groups" "$PIN/paths"
cp "$HERE"/*.sh "$PIN/"
cp -R "$HERE/test-changes" "$PIN/"
for name in 020-roles 030-directory 040-groups 050-areas 060-account 070-events 080-links \
  090-announcements 100-people 110-group-settings 120-prayer 130-teams 140-church-admin; do
  cp "$HERE/groups/$name.txt" "$PIN/groups/"
done
for name in announcements church-admin church-admin-groups church-admin-members directory events give \
  group-settings groups lessons links open-first-link open-link open-tab people prayer roles serving-supper \
  settings setup sign-in tabs teams wait-for-home; do
  cp "$HERE/$name.yaml" "$PIN/"
done
for name in account announcements areas events group-settings links people prayer roles; do
  cp "$HERE/paths/$name.txt" "$PIN/paths/"
done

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
iphone-standard-church-admin-members large church-admin-members.yaml $admin
iphone-standard-church-admin-groups large church-admin-groups.yaml $admin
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
  "$PIN/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null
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
  "app/g/[groupId]/calendar/[id]/page.tsx" \
  app/g/_layout.tsx \
  components/events/RsvpControl.tsx \
  lib/types.ts \
  lib/x.native.ts \
  supabase/migrations/20260803010000_serving_signup_rpc.sql \
  supabase/seed.sql \
  e2e/event-replies.spec.ts \
  some/unknown/path.txt \
  '"docs-site/public/caf\303\251.png"' \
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
  mobile/src/screens/GroupChip.tsx \
  mobile/src/shared/names.ts \
  mobile/src/shared/zone.ts \
  mobile/src/data/calendarLink.ts \
  mobile/src/shared/calendarSubscriptionRows.ts \
  "mobile/src/app/(member)/subscribe-calendar.tsx" \
  "mobile/src/app/(member)/g/[groupId]/calendar/_layout.tsx" \
  '"mobile/assets/caf\303\251.png"' \
  '"mobile/src/shared/caf\303\251.ts"' \
  "mobile/src/app/(member)/profile/my-profile.tsx"; do
  expect "$path runs every flow but Reduce Transparency" "$pr_everything" "$path"
done

# Files outside mobile/ add nothing, alone or beside the app's own files.
web_files=("app/g/[groupId]/calendar/page.tsx" components/events/RsvpControl.tsx lib/types.ts
  supabase/migrations/20260803010000_serving_signup_rpc.sql supabase/seed.sql e2e/event-replies.spec.ts)
expect "a list of only web files runs the tab flow only" "$tabs" "${web_files[@]}"
expect "web files beside a prayer screen run the prayer flow" "$tabs
$prayer" "${web_files[@]}" "mobile/src/screens/PrayerCard.tsx"
expect "web files beside an app file the table does not name run every flow" "$pr_everything" \
  "${web_files[@]}" "mobile/src/shared/names.ts"
expect "web files beside a file every feature edits run every flow" "$pr_everything" \
  "${web_files[@]}" "mobile/src/data/backend.ts"
expect "this check's workflow runs the tab flow only" "$tabs" "${web_files[@]}" ".github/workflows/mobile.yml"
expect "an app path git quotes runs every flow beside a prayer screen" "$pr_everything" \
  '"mobile/assets/caf\303\251.png"' "mobile/src/screens/PrayerCard.tsx"

# Event files outside screens/calendar/.
for file in member/replyChanges.ts shared/replies.ts shared/householdReply.ts screens/EventDetail.tsx \
  screens/EventRow.tsx screens/addToCalendar.ts data/currentEvents.ts data/eventRange.ts shared/coHosts.ts \
  shared/meetings.ts shared/recurrence.ts shared/deleteEventCopy.ts; do
  expect "$file runs the events flow and Home's" "$tabs
$roles
$events" "mobile/src/$file"
done
for file in data/eventColumns.ts shared/eventReminders.ts shared/eventReminderSchedule.ts; do
  expect "$file runs the events and Group settings flows" "$tabs
$events
$group_settings" "mobile/src/$file"
done
for file in shared/calendarSharing.ts shared/eventTimes.ts shared/meetingFields.ts shared/datetimeLocal.ts \
  shared/calendarViewState.ts shared/weekGrid.ts; do
  expect "$file runs the events flow" "$tabs
$events" "mobile/src/$file"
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
expect "the first-link helper runs the links group" "$tabs
$links" "mobile/.maestro/open-first-link.yaml"
expect "each Church admin flow runs the whole church admin group" "$tabs
$church_admin" "mobile/.maestro/church-admin.yaml"
expect "the Members flow of Church admin runs the whole church admin group" "$tabs
$church_admin" "mobile/.maestro/church-admin-members.yaml"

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
  "$PIN/run-devices.sh" --changed "$tmp/paths" --dry-run 2>"$tmp/reason" >/dev/null
  cat "$tmp/reason"
}
check "a shared file alone names itself as the reason" \
  "flows: every group (mobile/src/data/backend.ts changed, and no other path names a flow group)" \
  "$(reason_for mobile/src/data/backend.ts)"

# --touched, which npm run ios:check uses: a shared file under src/ adds what
# the rest of the change calls for, or a few groups.
touched_for() {
  printf '%s\n' "$@" >"$tmp/paths"
  "$PIN/run-devices.sh" --changed "$tmp/paths" --touched --dry-run 2>/dev/null
}
check "touched: a shared file with a prayer screen runs the prayer flow" \
  "$("$PIN/run-devices.sh" --groups prayer --dry-run 2>/dev/null)" \
  "$(touched_for "mobile/src/theme/tokens.ts" "mobile/src/screens/PrayerCard.tsx")"
check "touched: a shared file alone runs Home, the directory and events" \
  "$("$PIN/run-devices.sh" --groups "roles directory events" --dry-run 2>/dev/null)" \
  "$(touched_for "mobile/src/theme/tokens.ts")"
printf '%s\n' mobile/src/screens/BrandNew.tsx >"$tmp/paths"
check "touched: an added screen no row names runs every group" \
  "$("$PIN/run-devices.sh" --groups all --dry-run 2>/dev/null)" \
  "$("$PIN/run-devices.sh" --changed "$tmp/paths" --added "$tmp/paths" --touched --dry-run 2>/dev/null)"
check "touched: the flow script alone, or beside a shared file, runs every group" \
  "$("$PIN/run-devices.sh" --groups all --dry-run 2>/dev/null)" \
  "$(touched_for "mobile/.maestro/run-devices.sh" "mobile/src/theme/tokens.ts")"
check "touched: a dependency change still runs every group" \
  "$("$PIN/run-devices.sh" --groups all --dry-run 2>/dev/null)" \
  "$(touched_for "mobile/package.json")"
for path in "mobile/src/app/(member)/brand-new.tsx" mobile/src/screens/BrandNew.tsx mobile/src/theme/tokens.ios.ts; do
  check "touched: $path with a prayer screen still runs every group" \
    "$("$PIN/run-devices.sh" --groups all --dry-run 2>/dev/null)" \
    "$(touched_for "$path" "mobile/src/screens/PrayerCard.tsx")"
done
check "touched: a patch still runs every group" \
  "$("$PIN/run-devices.sh" --groups all --dry-run 2>/dev/null)" \
  "$(touched_for "mobile/patches/some-package.patch")"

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
  "$PIN/run-devices.sh" --changed "$tmp/paths" --added "$tmp/added" --dry-run 2>/dev/null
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
check "a new event file with no row runs what the rest of the change calls for" "$(leader_only "$tabs
$prayer")" "$(added_for "A mobile/src/shared/eventExtras.ts" "M mobile/src/screens/PrayerCard.tsx")"
check "a new event file with no row runs every flow beside only web files" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/src/shared/eventExtras.ts" "M lib/types.ts")"
check "a new platform file of an event screen runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/src/screens/EventDetail.ios.tsx" "M mobile/src/screens/EventDetail.tsx")"
check "a new image runs every flow" "$(leader_only "$pr_everything")" \
  "$(added_for "A mobile/assets/new.png" "M mobile/src/screens/PrayerCard.tsx")"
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
  done <"$PIN/test-changes/$1.txt"
  added_for "${specs[@]}"
}
check "a prayer feature runs the prayer flow alone" "$(leader_only "$tabs
$prayer")" "$(change_list prayer-actions)"
check "an events feature in both apps runs the events flow and Home's" "$(leader_only "$tabs
$roles
$events")" "$(change_list household-answers)"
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
  "$("$PIN/run-devices.sh" --changed "$tmp/empty" --dry-run 2>/dev/null)"
check "a missing list runs every flow but Reduce Transparency" "$(leader_only "$pr_everything")" \
  "$("$PIN/run-devices.sh" --changed "$tmp/missing" --dry-run 2>/dev/null)"
check "no list runs every flow" "$everything" \
  "$("$PIN/run-devices.sh" --dry-run 2>/dev/null)"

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
  "$("$PIN/run-devices.sh" --all --dry-run 2>/dev/null)"
check "--all ignores the list of changed paths" "$weekly" \
  "$(printf '%s\n' mobile/README.md >"$tmp/paths" && "$PIN/run-devices.sh" --all --changed "$tmp/paths" --dry-run 2>/dev/null)"

# A flow file no group names still runs.
cp -R "$PIN" "$tmp/maestro"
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
  "$PIN/run-devices.sh" --groups "$1" --dry-run 2>/dev/null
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
  if "$PIN/run-devices.sh" "$@" --dry-run >/dev/null 2>&1; then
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
    part=$("$PIN/run-devices.sh" --shard "$k/$n" --dry-run 2>/dev/null)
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
check "--shard 1/1 is the --all run" "$weekly" "$("$PIN/run-devices.sh" --shard 1/1 --dry-run 2>/dev/null)"
dark_runs=$(echo "$weekly" | grep -e '-dark ')
check "the last of five parts makes every dark-mode run" "$dark_runs" \
  "$("$PIN/run-devices.sh" --shard 5/5 --dry-run 2>/dev/null | grep -e '-dark ')"
check "the last of five parts makes the Reduce Transparency run" "$reduce" \
  "$("$PIN/run-devices.sh" --shard 5/5 --dry-run 2>/dev/null | grep reduce-transparency)"
for k in 1 2 3 4; do
  case "$("$PIN/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null)" in
    *-dark\ * | *reduce-transparency*)
      echo "FAILED: part $k of five switches no mode"
      failures=$((failures + 1))
      ;;
    *) echo "ok: part $k of five switches no mode" ;;
  esac
done
# The full run's five parts are close in size: none has more than half as
# many flow runs again as another.
sizes=$(for k in 1 2 3 4 5; do "$PIN/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null | grep -c .; done | sort -n)
check "the five parts are close in size" yes \
  "$(echo "$sizes" | awk 'NR == 1 { lo = $1 } { hi = $1 } END { print (hi * 2 <= lo * 3) ? "yes" : "no" }')"
# A shape is never split: each part runs all of a shape's runs or none, but
# the standard iPhone's, which are cut in order.
for slug in iphone-se iphone-pro-max iphone-widest ipad; do
  holders=0
  for k in 1 2 3 4 5; do
    part=$("$PIN/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null)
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

fail() {
  echo "FAILED: $1"
  failures=$((failures + 1))
}

# A pull request's flows split across simulator jobs: --parts says whether to
# split, and --shard K/N with the same choice is one part. Each part has runs,
# keeps the order, and the parts together are the choice, each run once.
split_check() {
  local title=$1 dir=$2 n=$3 whole part union="" k
  shift 3
  whole=$("$dir/run-devices.sh" "$@" --dry-run 2>/dev/null)
  for k in $(seq 1 "$n"); do
    part=$("$dir/run-devices.sh" "$@" --shard "$k/$n" --dry-run 2>/dev/null)
    [ -n "$part" ] || fail "$title: part $k of $n has runs"
    check "$title: part $k of $n keeps the order" "$(echo "$whole" | grep -Fx -f <(echo "$part") || true)" "$part"
    union="$union${union:+
}$part"
  done
  check "$title: the $n parts are the chosen flows, each run once" "$(echo "$whole" | sort)" "$(echo "$union" | sort)"
}
# Splits in three when --parts says to, and otherwise checks nothing more.
split_if_worth() {
  local title=$1 dir=$2 count
  shift 2
  count=$("$dir/run-devices.sh" "$@" --parts 3 2>/dev/null)
  case "$count" in
    3) split_check "$title" "$dir" 3 "$@" ;;
    1) echo "ok: $title: one job" ;;
    *) fail "$title: --parts 3 printed '$count'" ;;
  esac
}
parts_for() {
  "$PIN/run-devices.sh" "$@" --parts 3 2>/dev/null
}

check "every group is worth three jobs" 3 "$(parts_for --groups all)"
check "one area is one job" 1 "$(parts_for --groups prayer)"
check "the tab flow alone is one job" 1 "$(parts_for --groups tabs)"
check "six flow runs are one job" 1 "$(parts_for --groups "setup roles directory groups areas")"
check "seven flow runs are worth three jobs" 3 "$(parts_for --groups "setup roles directory groups areas account")"
check "seven flow runs are never worth more than seven jobs" 7 \
  "$("$PIN/run-devices.sh" --groups "setup roles directory groups areas account" --parts 9 2>/dev/null)"
printf '%s\n' mobile/src/theme/palette.ts >"$tmp/paths"
check "a shared path is worth three jobs" 3 "$(parts_for --changed "$tmp/paths")"
check "a missing list is worth three jobs" 3 "$(parts_for --changed "$tmp/missing")"
printf '%s\n' "mobile/src/app/(member)/g/[groupId]/prayer/index.tsx" >"$tmp/paths"
check "a prayer route is one job" 1 "$(parts_for --changed "$tmp/paths")"
check "--parts prints nothing else" 1 "$("$PIN/run-devices.sh" --groups prayer --parts 3 2>&1)"

split_check "every group" "$PIN" 3 --groups all
split_check "seven flow runs" "$PIN" 3 --groups "setup roles directory groups areas account"
split_check "seven flow runs in five parts" "$PIN" 5 --groups "setup roles directory groups areas account"
printf '%s\n' mobile/src/theme/palette.ts >"$tmp/paths"
split_check "a shared path" "$PIN" 3 --changed "$tmp/paths"
split_check "a missing list" "$PIN" 3 --changed "$tmp/missing"
check "the three parts of every group are 6, 6 and 6 flow runs" "6 6 6" \
  "$(for k in 1 2 3; do "$PIN/run-devices.sh" --groups all --shard "$k/3" --dry-run 2>/dev/null | grep -c .; done | xargs)"
for list in "$PIN"/test-changes/*.txt; do
  sed 's/^. //' "$list" >"$tmp/paths"
  grep '^A ' "$list" | sed 's/^. //' >"$tmp/added" || true
  split_if_worth "$(basename "$list" .txt)'s changes" "$PIN" --changed "$tmp/paths" --added "$tmp/added"
done
for group in setup roles directory groups areas account events links announcements people group-settings \
  prayer teams church-admin reduce-transparency; do
  split_if_worth "--groups $group" "$PIN" --groups "$group"
done
got=$("$PIN/run-devices.sh" --groups all --shard 2/3 --dry-run 2>/dev/null)
case "$got" in
  *-dark* | *largest-text* | *-member\ * | *iphone-se* | *ipad*)
    fail "a part of a pull request's flows stays on one iPhone, as a leader, in light mode"
    ;;
  *) echo "ok: a part of a pull request's flows stays on one iPhone, as a leader, in light mode" ;;
esac
printf '%s\n' mobile/README.md >"$tmp/paths"
check "--all --shard ignores the list of changed paths" "$("$PIN/run-devices.sh" --shard 2/5 --dry-run 2>/dev/null)" \
  "$("$PIN/run-devices.sh" --all --shard 2/5 --changed "$tmp/paths" --dry-run 2>/dev/null)"
refused "--parts refuses a value that is not a number" --groups all --parts three
refused "--parts and --shard can't be given together" --groups all --parts 3 --shard 1/3

# Adding a group is adding files: its list in groups/, its flow, and its rows
# in paths/.
ADD="$tmp/added-group"
cp -R "$PIN" "$ADD"
cp "$HERE/tabs.yaml" "$ADD/new-area.yaml"
printf '%s\n' "# A new area." "full|new-area-member|new-area.yaml|member" "pr|new-area-leader|new-area.yaml|leader" \
  >"$ADD/groups/150-new-area.txt"
printf '%s\n' "new-area|mobile/src/screens/newArea/*" >"$ADD/paths/new-area.txt"
new_area="iphone-standard-new-area-member large new-area.yaml $member
iphone-standard-new-area-leader large new-area.yaml $leader"
check "--groups takes a group added as a file" "$(leader_only "$tabs
$new_area")" "$("$ADD/run-devices.sh" --groups new-area --dry-run 2>/dev/null)"
printf '%s\n' mobile/.maestro/new-area.yaml >"$tmp/paths"
check "an added group's flow file runs that group" "$(leader_only "$tabs
$new_area")" "$("$ADD/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
printf '%s\n' mobile/.maestro/groups/150-new-area.txt mobile/.maestro/new-area.yaml mobile/.maestro/paths/new-area.txt \
  mobile/src/screens/newArea/NewArea.tsx >"$tmp/paths"
check "the pull request that adds a group runs it alone" "$(leader_only "$tabs
$new_area")" "$("$ADD/run-devices.sh" --changed "$tmp/paths" --added "$tmp/paths" --dry-run 2>/dev/null)"
printf '%s\n' mobile/.maestro/groups/150-new-area.txt >"$tmp/paths"
check "a group file alone runs every flow" "$(leader_only "$pr_everything
$new_area")" "$("$ADD/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
check "the full run holds an added group as every role" "$new_area" \
  "$("$ADD/run-devices.sh" --all --dry-run 2>/dev/null | grep new-area)"
check "one of the full run's five parts holds an added group" "$new_area" \
  "$(for k in 1 2 3 4 5; do "$ADD/run-devices.sh" --shard "$k/5" --dry-run 2>/dev/null; done | grep new-area)"
split_check "every group and an added one" "$ADD" 3 --groups all
cp "$HERE/tabs.yaml" "$ADD/other-area.yaml"
printf '%s\n' "pr|other-area|other-area.yaml|" "dark" >"$ADD/groups/150-other-area.txt"
check "two groups added under the same number both run, in name order" "$(leader_only "$pr_everything
$new_area")
iphone-standard-other-area large other-area.yaml" "$("$ADD/run-devices.sh" --groups all --dry-run 2>/dev/null)"
check "an added group marked dark repeats in dark mode" "iphone-standard-other-area-dark large other-area.yaml" \
  "$("$ADD/run-devices.sh" --all --dry-run 2>/dev/null | grep other-area-dark)"
printf '%s\n' "largest|other-area-largest-text|other-area.yaml|leader" >"$ADD/groups/150-other-area.txt"
largest_area="iphone-standard-other-area-largest-text accessibility-extra-extra-extra-large other-area.yaml $leader"
check "a run marked largest is made at the largest text size" "$tabs
$largest_area" "$("$ADD/run-devices.sh" --groups other-area --dry-run 2>/dev/null)"
printf '%s\n' mobile/.maestro/other-area.yaml >"$tmp/paths"
check "the flow of a run marked largest selects its group" "$tabs
$largest_area" "$("$ADD/run-devices.sh" --changed "$tmp/paths" --dry-run 2>/dev/null)"
check "the full run makes a run marked largest once" "$largest_area" \
  "$("$ADD/run-devices.sh" --all --dry-run 2>/dev/null | grep other-area)"
printf '%s\n' "sometimes|other-area|other-area.yaml|" >"$ADD/groups/150-other-area.txt"
if "$ADD/run-devices.sh" --groups tabs --dry-run >/dev/null 2>&1; then
  fail "a group file with a line of no known kind is refused"
else
  echo "ok: a group file with a line of no known kind is refused"
fi

# The live tier: this folder as it is, whatever groups it holds.
live() {
  "$HERE/run-devices.sh" "$@" --dry-run 2>/dev/null
}
live_groups=$(for file in "$HERE"/groups/*.txt; do basename "$file" .txt | sed 's/^[0-9]*-//'; done)
if live --groups tabs >/dev/null; then
  echo "ok: every group file reads"
else
  fail "every group file reads"
fi
named_flows=$(grep -hE '^(pr|full|largest|helper)\|' "$HERE"/groups/*.txt | awk -F'|' '{ print ($1 == "helper") ? $2 : $3 }' | sort -u)
for name in $named_flows; do
  [ -f "$HERE/$name" ] || fail "a group names $name, and this folder has no such flow"
done
# A flow no group names would run alone, as a member only, on every full run.
for file in "$HERE"/*.yaml; do
  name=$(basename "$file")
  case " tabs.yaml setup.yaml open-tab.yaml sign-in.yaml wait-for-home.yaml $(echo "$named_flows" | xargs) " in
    *" $name "*) ;;
    *) fail "$name is in no group file" ;;
  esac
done
echo "ok: the flows the group files name were compared with this folder's"
live_tabs=$(live --groups tabs)
union=$live_tabs
for group in setup $live_groups; do
  union="$union
$(live --groups "$group" | grep -vxF "$live_tabs" || true)"
done
check "this folder: --groups all is the tab flow and each group's own runs, in order" "$union" "$(live --groups all)"
live_all=$(live --all)
for n in 1 2 3 4 5; do
  union=
  for k in $(seq 1 "$n"); do
    part=$(live --shard "$k/$n")
    [ -n "$part" ] || fail "this folder: --shard $k/$n has runs"
    check "this folder: --shard $k/$n keeps the --all order" "$(echo "$live_all" | grep -Fx -f <(echo "$part") || true)" "$part"
    union="$union${union:+
}$part"
  done
  check "this folder: the $n parts are the --all run, each run once" "$(echo "$live_all" | sort)" "$(echo "$union" | sort)"
done
split_if_worth "this folder: every group" "$HERE" --groups all
for group in setup $live_groups; do
  split_if_worth "this folder: --groups $group" "$HERE" --groups "$group"
done
for file in LICENSE LICENSE-EXCEPTION.md; do
  [ -f "$HERE/../../$file" ] || fail "$file is at the repository root"
  printf '%s\n' "$file" >"$tmp/paths"
  check "this folder: $file runs the licenses flow" "$(live --groups licenses)" "$(live --changed "$tmp/paths")"
done

# A failed run's label gives back the group that runs it again.
flow_groups_for() { "$HERE/../scripts/flow-groups.sh" "$@" 2>/dev/null || echo none; }
check "flow-groups.sh names each run's group once" "tabs setup roles events" \
  "$(flow_groups_for iphone-standard-default iphone-standard-default-setup iphone-standard-leader iphone-standard-events-leader iphone-standard-leader)"
check "flow-groups.sh refuses a label no group makes" none "$(flow_groups_for iphone-standard-nothing)"

# The local check and the workflow choose alike only when both hand this
# folder's script the changed and the added paths, listed the same way.
# shellcheck disable=SC2016 # the variables are the text looked for
{
  local_check="$HERE/../scripts/ios-local-check.sh"
  workflow="$HERE/../../.github/workflows/mobile.yml"
  check "the local check passes both lists" 1 \
    "$(grep -cF 'selection=(--changed "$out/changed-paths" --added "$out/added-paths")' "$local_check" || true)"
  check "the local check quotes paths as GitHub's git does" "4 0" \
    "$(grep -cF 'git -c core.quotePath=true -C "$root" ' "$local_check" || true) $(grep -cE 'git -C "\$root" (diff|ls-files)' "$local_check" || true)"
  check "the workflow passes both lists each time it chooses flows" "2 2" \
    "$(grep -cF -- '--changed "$RUNNER_TEMP/changed-paths"' "$workflow" || true) $(grep -F -A1 -- '--changed "$RUNNER_TEMP/changed-paths"' "$workflow" | grep -cF -- '--added "$RUNNER_TEMP/added-paths"' || true)"
}

if [ "$failures" -gt 0 ]; then
  echo "$failures failed"
  exit 1
fi
echo "all passed"
