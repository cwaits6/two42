import { readdirSync, readFileSync } from "fs";
import { pathToFileURL } from "url";

import { startsOnEveryPullRequest, unwatched, watchedPathLists } from "../workflowPaths";

const SRC = new URL("../", pathToFileURL(`${__dirname}/`));
const REPO = new URL("../../", SRC);

// Each hand copy of a web-app module and the file it copies. The copy may only
// differ in its header line and where its imports point.
const COPIES: Record<string, string> = {
  "shared/address-case.ts": "supabase/functions/_shared/address-case.ts",
  "shared/announcementFormat.ts": "supabase/functions/_shared/announcement-format.ts",
  "shared/announcementResponses.ts": "lib/announcementResponses.ts",
  "shared/assignCopy.ts": "lib/serving/assignCopy.ts",
  "shared/couple.ts": "lib/serving/couple.ts",
  "shared/answerDetails.ts": "lib/events/answerDetails.ts",
  "shared/answerNotices.ts": "lib/events/answerNotices.ts",
  "shared/attendees.ts": "lib/events/attendees.ts",
  "shared/teamNote.ts": "lib/serving/teamNote.ts",
  "shared/teamPage.ts": "lib/serving/teamPage.ts",
  "shared/pdfContent.ts": "lib/serving/pdfContent.ts",
  "shared/webLinks.ts": "lib/webLinks.ts",
  "shared/teamRequests.ts": "lib/serving/teamRequests.ts",
  "shared/reactionUsage.ts": "lib/reactions/mostUsed.ts",
  "shared/cancelled.ts": "lib/events/cancelled.ts",
  "shared/cancelledEventsHeader.ts": "lib/supabase/cancelledEventsHeader.ts",
  "shared/cancelledNotices.ts": "lib/events/cancelledNotices.ts",
  "shared/coHosts.ts": "lib/events/coHosts.ts",
  "shared/copyEvent.ts": "lib/events/copyEvent.ts",
  "shared/coverPhoto.ts": "lib/events/coverPhoto.ts",
  "shared/gettingThere.ts": "lib/events/gettingThere.ts",
  "shared/hostNotes.ts": "lib/events/hostNotes.ts",
  "shared/tell.ts": "lib/events/tell.ts",
  "shared/eventChat.ts": "lib/events/chat.ts",
  "shared/eventItems.ts": "lib/events/items.ts",
  "shared/tellGroup.ts": "lib/events/tellGroup.ts",
  "shared/eventReplyLink.ts": "supabase/functions/_shared/event-reply-link.ts",
  "shared/notificationChoices.ts": "lib/notifications/choices.ts",
  "shared/everyDate.ts": "lib/events/everyDate.ts",
  "shared/directoryScope.ts": "components/directory/scope.ts",
  "shared/birthday.ts": "components/profile/birthday.ts",
  "shared/contactDetails.ts": "lib/directory/contactDetails.ts",
  "shared/contactList.ts": "lib/directory/print/contactList.ts",
  "shared/contactListHtml.ts": "lib/directory/print/contactListHtml.ts",
  "shared/contactListPages.ts": "lib/directory/print/contactListPages.ts",
  "shared/contactListPhotos.ts": "lib/directory/print/contactListPhotos.ts",
  "shared/nameCards.ts": "lib/directory/print/nameCards.ts",
  "shared/nameCardsHtml.ts": "lib/directory/print/nameCardsHtml.ts",
  "shared/nameCardPhotos.ts": "lib/directory/print/nameCardPhotos.ts",
  "shared/grade.ts": "lib/grade.ts",
  "shared/headCounts.ts": "lib/events/headCounts.ts",
  "shared/hostMessages.ts": "lib/events/hostMessages.ts",
  "shared/householdForm.ts": "app/admin/families/householdForm.ts",
  "shared/householdReply.ts": "lib/events/householdReply.ts",
  "shared/householdUpdates.ts": "app/api/household/householdUpdates.ts",
  "shared/meetings.ts": "lib/meetings.ts",
  "shared/memberAccountResponse.ts": "app/api/groups/[groupId]/members/[profileId]/response.ts",
  "shared/memberSince.ts": "lib/directory/memberSince.ts",
  "shared/name-case.ts": "supabase/functions/_shared/name-case.ts",
  "shared/nameField.ts": "lib/nameField.ts",
  "shared/photoCrop.ts": "lib/photoCrop.ts",
  "shared/passwordRules.ts": "app/(auth)/_components/passwordRules.ts",
  "shared/names.ts": "lib/names.ts",
  "shared/prayer.ts": "lib/prayer/wallRow.ts",
  "shared/questions.ts": "lib/events/questions.ts",
  "shared/recurrence.ts": "lib/recurrence.ts",
  "shared/repeatEvery.ts": "lib/events/repeatEvery.ts",
  "shared/replies.ts": "lib/events/replies.ts",
  "shared/sanitize.ts": "lib/sanitize.ts",
  "shared/signOutOtherSessions.ts": "lib/auth/signOutOtherSessions.ts",
  "shared/spots.ts": "lib/events/spots.ts",
  "shared/socialProfiles.ts": "lib/profile/socialProfiles.ts",
  "shared/moreDetailsForm.ts": "components/profile/moreDetailsForm.ts",
  "shared/storagePaths.ts": "lib/storage/paths.ts",
  "shared/zone.ts": "lib/time/zone.ts",
  "shared/inviteCsv.ts": "app/admin/invite/csv.ts",
  "shared/inviteLimits.ts": "lib/members/inviteLimits.ts",
  "shared/prayerRetention.ts": "lib/prayer/retention.ts",
};

// Copies that hold only some of their owner's members; each member they hold must match.
const MEMBER_COPIES: Record<string, string> = {
  "log.ts": "lib/log/core.ts",
  "shared/avatarCrop.ts": "lib/avatarCrop.ts",
  "shared/branding.ts": "lib/branding.ts",
  "shared/calendarViewState.ts": "components/events/calendarViewState.ts",
  "shared/celebrations.ts": "components/directory/celebrations.ts",
  "shared/deletionCopy.ts": "lib/account/deletionCopy.ts",
  "shared/directoryDates.ts": "components/directory/utils.ts",
  "shared/householdPeople.ts": "components/directory/householdPeople.ts",
  "shared/invites.ts": "lib/groups/invites.ts",
  "shared/joining.ts": "lib/groups/joining.ts",
  "shared/prayerComments.ts": "lib/prayer/comments.ts",
  "shared/printFlow.ts": "components/directory/print/printFlow.ts",
  "shared/prayerThread.ts": "components/prayer/PrayerThread.tsx",
  "shared/recordsCopy.ts": "supabase/functions/_shared/records-copy.ts",
  "shared/recordsHouseholds.ts": "supabase/functions/_shared/records-households.ts",
  "shared/recordsLabels.ts": "lib/integrations/records/labels.ts",
  "shared/weekGrid.ts": "components/events/weekGrid.ts",
  "shared/aboutChanges.ts": "app/g/[groupId]/about/edit/aboutChanges.ts",
  "shared/announcements.ts": "lib/announcements.ts",
  "shared/assignable.ts": "lib/serving/assignable.ts",
  "shared/bookingOutcome.ts": "lib/serving/bookingOutcome.ts",
  "shared/bringList.ts": "lib/supperClub/bringList.ts",
  "shared/calendarSubscriptionRows.ts": "app/g/[groupId]/settings/details/CalendarSubscriptionCard.tsx",
  "shared/calendarSharing.ts": "lib/calendar/sharing.ts",
  "shared/contrast.ts": "lib/contrast.ts",
  "shared/datetimeLocal.ts": "lib/time/datetimeLocal.ts",
  "shared/deleteEventCopy.ts": "app/g/[groupId]/calendar/[id]/edit/DeleteEventDialog.tsx",
  "shared/emailAddress.ts": "lib/email/address.ts",
  "shared/emailOutcome.ts": "lib/supperClub/emailOutcome.ts",
  "shared/errorCopy.ts": "lib/errorCopy.ts",
  "shared/detailsChanges.ts": "app/g/[groupId]/settings/details/detailsChanges.ts",
  "shared/eventReminderSchedule.ts": "supabase/functions/_shared/event-reminder-schedule.ts",
  "shared/eventReminders.ts": "lib/events/reminders.ts",
  "shared/eventTimes.ts": "components/events/eventTimes.ts",
  "shared/fetchAll.ts": "lib/supabase/fetchAll.ts",
  "shared/genderFilter.ts": "components/directory/genderFilter.ts",
  "shared/givingFunds.ts": "lib/giving/funds.ts",
  "shared/givingMethods.ts": "lib/giving/methods.ts",
  "shared/groupCreation.ts": "lib/groups/creation.ts",
  "shared/groupSettings.ts": "lib/groups/settings.ts",
  "shared/groupPath.ts": "lib/groups/active.ts",
  "shared/hostingFields.ts": "components/supperClub/HostingFields.tsx",
  "shared/household.ts": "lib/household.ts",
  "shared/householdJoin.ts": "app/join/family/[token]/joinVerdict.ts",
  "shared/inviteLinksCopy.ts": "app/g/[groupId]/settings/invites/InviteLinksManager.tsx",
  "shared/labelForm.ts": "app/g/[groupId]/settings/labels/labelForm.ts",
  "shared/labelsCopy.ts": "app/g/[groupId]/settings/labels/LabelsManager.tsx",
  "shared/lastLeader.ts": "lib/groups/lastLeader.ts",
  "shared/lessonDraft.ts": "app/g/[groupId]/lectures/lessonDraft.ts",
  "shared/lessons.ts": "lib/lessons.ts",
  "shared/liveDetails.ts": "components/directory/liveDetails.ts",
  "shared/livePlan.ts": "lib/integrations/records/livePlan.ts",
  "shared/meetingFields.ts": "components/events/MeetingFieldsSection.tsx",
  "shared/linkToAccount.ts": "components/directory/roster/LinkToAccountDialog.tsx",
  "shared/memberAccountCopy.ts": "components/directory/tabs/MembersTab.tsx",
  "shared/memberInvite.ts": "components/directory/roster/memberInvite.ts",
  "shared/memberSearch.ts": "components/directory/memberSearch.ts",
  "shared/memberWithoutAccount.ts": "components/directory/roster/MemberWithoutAccountFields.tsx",
  "shared/ownEntry.ts": "components/directory/ownEntry.ts",
  "shared/permissions.ts": "lib/groups/permissions.ts",
  "shared/permissionSources.ts": "lib/groups/permissionSources.ts",
  "shared/rotationDelete.ts": "lib/supperClub/rotationDelete.ts",
  "shared/rotationTitle.ts": "lib/supperClub/rotationTitle.ts",
  "shared/rotationValues.ts": "lib/supperClub/rotationValues.ts",
  "shared/roles.ts": "lib/roles.ts",
  "shared/roleShortcuts.ts": "lib/groups/roleShortcuts.ts",
  "shared/rosterFilter.ts": "components/directory/rosterFilter.ts",
  "shared/samePerson.ts": "lib/households/samePerson.ts",
  "shared/servingCards.ts": "lib/groups/groupHome.ts",
  "shared/servingDates.ts": "lib/serving/dates.ts",
  "shared/servingDisplay.ts": "lib/serving/display.ts",
  "shared/suggestedChildren.ts": "components/household/SuggestedChildren.tsx",
  "shared/supperAttention.ts": "lib/supperClub/attention.ts",
  "shared/supperDates.ts": "lib/supperClub/dates.ts",
  "shared/supperHistory.ts": "lib/supperClub/history.ts",
  "shared/supperFormat.ts": "lib/supperClub/shuffle.ts",
  "shared/supperLabels.ts": "lib/supperClub/labels.ts",
  "shared/supperShuffle.ts": "lib/supperClub/shuffle.ts",
  "shared/supperParty.ts": "supabase/functions/_shared/supper-labels.ts",
  "shared/deleteTeamCopy.ts": "app/g/[groupId]/settings/teams/DeleteTeamDialog.tsx",
  "shared/emailTeam.ts": "components/serving/EmailTeamButton.tsx",
  "shared/iconNames.ts": "app/g/[groupId]/settings/teams/IconPicker.tsx",
  "shared/servingReminders.ts": "lib/serving/reminders.ts",
  "shared/servingSettingsForm.ts": "components/serving/ServingSettingsDialog.tsx",
  "shared/servingStatsRanges.ts": "app/g/[groupId]/settings/teams/ServingStats.tsx",
  "shared/tablesEditor.ts": "components/supperClub/TablesEditor.tsx",
  "shared/teamPermissions.ts": "lib/groups/permissions.ts",
  "shared/teamRoster.ts": "components/serving/TeamRoster.tsx",
  "shared/teamsCopy.ts": "app/g/[groupId]/settings/teams/TeamsManager.tsx",
  "shared/withoutAccountResponse.ts": "app/api/groups/[groupId]/members/without-account/response.ts",
  "shared/adminSearch.ts": "components/admin/adminSearch.ts",
  "shared/groupLeaders.ts": "components/admin/groupLeaders.ts",
  "shared/inviteForm.ts": "lib/members/invite-form.ts",
  "shared/memberRoles.ts": "app/admin/members/memberRoles.ts",
  "shared/memberRows.ts": "app/admin/members/memberRows.ts",
  "shared/profileFormEmail.ts": "components/profile/ProfileForm.tsx",
  "shared/requestsWaiting.ts": "lib/admin/requestsWaiting.ts",
  "shared/groupCreationCopy.ts": "components/admin/OrgGroupControls.tsx",
  "shared/timeZones.ts": "components/admin/TimezoneSettings.tsx",
  "shared/usage.ts": "lib/analytics/usage.ts",
  "shared/usageKinds.ts": "lib/analytics/recordUsage.ts",
  "shared/roleChanges.ts": "lib/admin/roleChanges.ts",
  "shared/reportCopy.ts": "lib/reports/copy.ts",
  "shared/reportListCopy.ts": "lib/reports/listCopy.ts",
  "shared/inviteLinkPolicyCopy.ts": "components/admin/InviteLinkSettings.tsx",
};

// A new copy needs a row in one of the two lists above and nothing else: every pull request starts
// the mobile workflow, and on a push to main it watches app/, components/, lib/ and
// supabase/functions/_shared/ whole, so a change to an owner under them starts these checks. An
// owner anywhere else needs its folder added to the workflow's `paths:` list, which the tests
// below require.

const HEADER = /^\/\/ Copied from (\S+) in the web app; keep the two in step\.\n/;

/** Every app source file under src/, relative to it. */
const sourceFiles = () =>
  readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
    (path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path),
  );

/** The body with the header dropped and every import reduced to the module's file name. */
function normalised(text: string): string {
  return text
    .replace(HEADER, "")
    .replace(/from "(?:[^"]*\/)?([^"/]+?)(?:\.ts)?"/g, 'from "$1"');
}

const read = (path: string, base: URL) => readFileSync(new URL(path, base), "utf8");

/**
 * Each top-level declaration by name, without comment lines or `export`, since
 * the app may need a member its owner keeps to itself. The platform's
 * random source is the one expected difference: `crypto.` on the web, an
 * import from expo-crypto in the app.
 */
function members(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const body = text
    .split("\n")
    .filter((line) => !/^\s*\/\//.test(line) && !/^import /.test(line))
    .join("\n")
    .replace(/\bcrypto\.getRandomValues/g, "getRandomValues");
  for (const block of body.split(/\n(?=(?:export )?(?:async )?(?:const|function|type|interface) )/)) {
    const name = /^(?:export )?(?:async )?(?:const|function|type|interface) (\w+)/.exec(block)?.[1];
    if (name) found.set(name, block.replace(/^export /, "").replace(/\n\/\*\*[\s\S]*?\*\/\s*$/, "").trim());
  }
  return found;
}

describe("copies of web-app modules", () => {
  it("lists every file that says it is a copy, with the owner it names", () => {
    const declared = Object.fromEntries(
      sourceFiles().flatMap((path) => {
        const owner = HEADER.exec(read(path, SRC))?.[1];
        return owner ? [[path, owner]] : [];
      }),
    );
    expect(declared).toEqual({
      ...COPIES,
      ...MEMBER_COPIES,
      "data/profileColumns.ts": "lib/profileColumns.ts",
    });
  });

  it("starts on every pull request, and watches the owners' folders on a push to main", () => {
    expect(startsOnEveryPullRequest()).toBe(true);
    const lists = watchedPathLists();
    expect(lists).toHaveLength(1);
    expect(lists[0]).toEqual(expect.arrayContaining(["mobile/**", "app/**", "components/**", "lib/**"]));
  });

  it("runs the mobile checks when an owner changes, with no line of its own in the workflow", () => {
    const owners = [...Object.values(COPIES), ...Object.values(MEMBER_COPIES), "lib/profileColumns.ts"];
    expect(unwatched(owners)).toEqual([]);
    expect(unwatched(["app/a/new/owner.ts", "components/new/Owner.tsx", "lib/newOwner.ts"])).toEqual([]);
    expect(unwatched(["scripts/elsewhere.ts", "library/notLib.ts"])).toEqual(["scripts/elsewhere.ts", "library/notLib.ts"]);
  });

  it.each(Object.entries(COPIES))("%s matches %s", (copy, owner) => {
    expect(normalised(read(copy, SRC))).toBe(normalised(read(owner, REPO)));
  });

  it.each(Object.entries(MEMBER_COPIES))("every member of %s matches %s", (copy, owner) => {
    const web = members(read(owner, REPO));
    const app = members(read(copy, SRC));
    expect(app.size).toBeGreaterThan(0);
    for (const [name, text] of app) expect([name, text]).toEqual([name, web.get(name)]);
  });

  it("reads the same profile columns as the web app", () => {
    const columns = (text: string) => /PROFILE_COLUMNS =\s*"([^"]+)"/.exec(text)?.[1];
    const web = columns(read("lib/profileColumns.ts", REPO));
    expect(web).toBeDefined();
    expect(columns(read("data/profileColumns.ts", SRC))).toBe(web);
  });
});
