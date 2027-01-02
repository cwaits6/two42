import { act, cleanup, fireEvent, render, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";

import Directory from "@/app/(member)/g/[groupId]/directory/index";
import DirectoryFilter from "@/app/(member)/g/[groupId]/directory/filter";
import HouseholdScreen from "@/app/(member)/g/[groupId]/directory/household/[householdId]";
import PersonScreen from "@/app/(member)/g/[groupId]/directory/person/[personId]";
import RosterScreen from "@/app/(member)/g/[groupId]/directory/roster/[rosterId]";
import BlockedPeopleScreen from "@/app/(member)/profile/blocked-people";
import DeleteAccount from "@/app/(member)/profile/delete-account";
import SendFeedback from "@/app/(member)/profile/feedback";
import Household from "@/app/(member)/profile/household";
import AddMember from "@/app/(member)/profile/household-add-member";
import AddPerson from "@/app/(member)/profile/household-add-person";
import EditHousehold from "@/app/(member)/profile/household-edit";
import EditHouseholdMember from "@/app/(member)/profile/household-member/[id]";
import ProfileMenu from "@/app/(member)/profile/index";
import MyProfile from "@/app/(member)/profile/my-profile";
import Notifications from "@/app/(member)/profile/notifications";
import PasskeysScreen from "@/app/(member)/profile/passkeys";
import PreviewEntry from "@/app/(member)/profile/preview";
import EditProfile from "@/app/(member)/profile/profile-edit";
import Settings from "@/app/(member)/profile/settings";
import ProfileSignOut from "@/app/(member)/profile/sign-out";
import ReportScreen from "@/app/(member)/report";
import { ReadError } from "@/data/backend";
import type { Backend } from "@/data/backend";
import type { GroupMembership, Viewer } from "@/data/types";
import { SEED_PASSWORD } from "@/demo/seedPeople";
import type { Notices } from "@/licenses/notices";
import { GroupContext } from "@/member/GroupContext";
import { backend, pushDevices } from "@/services";

import { LicensesPage } from "./licenses/LicensesPage";
import { SELF, shell } from "./memberPages.mocks";
import { setReportTarget } from "./reportTarget";

export const GROUP_A = "c0000000-0000-0000-0000-00000000000a";
export const AVA = "a0000000-0000-0000-0000-000000000101";
export const CHLOE = "a0000000-0000-0000-0000-000000000112";
export const RUTH = "a0000000-0000-0000-0000-000000000120";
export const JACK = "d0000000-0000-0000-0000-000000000013";
export const SOPHIE = "d0000000-0000-0000-0000-000000000014";
export const MOCKINGHAM = "f0000000-0000-0000-0000-000000000005";

const NOTICES: Notices = {
  two42: { name: "two42", license: "GNU Affero General Public License v3.0", source: "https://example.test/two42", texts: [0] },
  packages: [{ kind: "npm", name: "sample", version: "1.0.0", license: "MIT", copyright: "Copyright Sample", text: 1 }],
  texts: ["First paragraph.\n\nSecond paragraph.", "Sample notice."],
};

const PASSKEYS = [
  { id: "k1", name: "Password app", createdAt: "2026-11-02T15:00:00Z", lastUsedAt: "2026-12-01T15:00:00Z", opensBackup: false },
  { id: "k2", name: null, createdAt: "2026-11-03T15:00:00Z", lastUsedAt: null, opensBackup: true },
];

/** Signs in Henry Mockingham, a member of two groups and his household's primary. */
export async function signInMember() {
  await backend.auth.signInWithPassword({ email: "henry.mockingham@example.test", password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  shell.member = { ...shell.member, viewer, groups: await backend.memberships(viewer) };
}

/** Sets the page's surroundings back to an iPhone's own, and the reads several pages share. */
export function resetPages() {
  shell.window = { width: 390, height: 844, scale: 3, fontScale: 1 };
  shell.params = {};
  shell.focused = true;
  shell.preventRemove = false;
  shell.bar = {};
  Object.values(shell.router).forEach((call) => call.mockClear());
  jest.spyOn(backend.passkeys, "state").mockResolvedValue({ passkeys: PASSKEYS, deletedOpensBackup: false, offerDue: false });
  jest.spyOn(backend, "signOutChoice").mockResolvedValue("lock");
}

export const viewer = () => shell.member.viewer as Viewer;
export const groupA = () => (shell.member.groups as GroupMembership[]).find((g) => g.groupId === GROUP_A)!;

export const inGroup = (page: ReactElement) => <GroupContext.Provider value={{ viewer: viewer(), group: groupA() }}>{page}</GroupContext.Provider>;
const reporting = () => {
  setReportTarget({ kind: "profile", id: AVA, writer: "Ava Sampleton", text: "", where: "Profile and photo in the directory" });
  return { kind: "profile", id: AVA };
};

export type MemberPage = {
  page: () => ReactElement;
  /** Its route's parameters, and anything else it stands on. */
  params?: () => Record<string, string>;
  /** The read the page stands on: it fails to show the failed state, and never answers to show the loading one. */
  read?: keyof Backend;
  /** What that read answers when there is nothing to show. */
  empty?: unknown;
};

const NO_DIRECTORY = { people: [], households: [], rosters: {}, orgName: "Sample Organization", orgVisible: false, discoveryOn: false, viewerFamilyId: null };

/** Every Directory, profile and account page, as a member opens it. */
export const MEMBER_PAGES: [name: string, page: MemberPage][] = [
  ["Directory", { page: () => <Directory />, read: "directory", empty: NO_DIRECTORY }],
  ["Directory filter", { page: () => <DirectoryFilter />, params: () => ({ group: GROUP_A }), read: "groupRoster", empty: { teams: [], labels: [], index: new Map() } }],
  ["person", { page: () => <PersonScreen />, params: () => ({ personId: AVA, group: GROUP_A, scope: GROUP_A }), read: "directory", empty: NO_DIRECTORY }],
  ["own entry", { page: () => <PersonScreen />, params: () => ({ personId: SELF, scope: GROUP_A }) }],
  ["person who hides their details", { page: () => <PersonScreen />, params: () => ({ personId: RUTH }) }],
  ["household in the Directory", { page: () => <HouseholdScreen />, params: () => ({ householdId: MOCKINGHAM }), read: "directory", empty: NO_DIRECTORY }],
  ["roster", { page: () => <RosterScreen />, params: () => ({ rosterId: GROUP_A }), read: "directory", empty: NO_DIRECTORY }],
  ["Profile", { page: () => <ProfileMenu /> }],
  ["My profile", { page: () => <MyProfile />, read: "ownProfile", empty: null }],
  ["Edit profile", { page: () => <EditProfile />, read: "ownProfile" }],
  ["How others see you", { page: () => <PreviewEntry />, read: "ownDirectoryEntry" }],
  ["Household", { page: () => <Household />, read: "ownProfile" }],
  ["Edit household", { page: () => <EditHousehold />, read: "ownProfile", empty: null }],
  ["Add a member", { page: () => <AddMember />, read: "ownProfile", empty: null }],
  ["Add someone without an account", { page: () => <AddPerson />, read: "ownProfile", empty: null }],
  ["household member", { page: () => <EditHouseholdMember />, params: () => ({ id: CHLOE }), read: "ownProfile", empty: null }],
  ["household member without an account", { page: () => <EditHouseholdMember />, params: () => ({ id: JACK, kind: "person" }) }],
  ["Settings", { page: () => <Settings /> }],
  ["Notifications", { page: () => <Notifications /> }],
  ["Blocked people", { page: () => <BlockedPeopleScreen />, read: "blockedPeople", empty: [] }],
  ["Report", { page: () => <ReportScreen />, params: reporting }],
  ["Report with nothing to report", { page: () => <ReportScreen /> }],
  ["Send feedback", { page: () => <SendFeedback /> }],
  ["Delete my account", { page: () => <DeleteAccount />, read: "deletionReview" }],
  ["Licenses", { page: () => <LicensesPage notices={NOTICES} /> }],
  ["Passkeys", { page: () => <PasskeysScreen /> }],
  ["Sign out", { page: () => <ProfileSignOut />, read: "signOutChoice" }],
];

export const memberPage = (name: string) => MEMBER_PAGES.find(([known]) => known === name)![1];

/** The page as the member opens it. */
export function opened({ page, params }: MemberPage): ReactElement {
  shell.params = params?.() ?? {};
  return inGroup(page());
}

/** Draws the page once its reads have answered. */
export async function open(name: string) {
  await cleanup();
  shell.options = {};
  await render(opened(memberPage(name)));
  // Some reads start only when another has answered.
  for (let i = 0; i < 4; i += 1) await act(async () => {});
}

/** Draws the household member without an account as an adult whose birth year and open invite a change to Child deletes. */
export async function openListedAdult() {
  const jack = await backend.householdPersonForEdit(viewer(), MOCKINGHAM, JACK);
  answering("householdPersonForEdit", { ...jack, relationship: "sibling", birth_year: 1980 });
  answering("hasOpenInvite", true);
  await open("household member without an account");
}
export const CHILD_LOSS = "Saving deletes Jack's birth year and open invite. The invite link stops working. This can't be undone.";

const read = (name: keyof Backend) => jest.spyOn(backend, name as never) as unknown as jest.SpyInstance;
export const waiting = (name: keyof Backend) => read(name).mockImplementation(() => new Promise(() => {}));
export const failing = (name: keyof Backend) => read(name).mockImplementation(async () => Promise.reject(new ReadError("ABCD2345")));
export const answering = (name: keyof Backend, answer: unknown) => read(name).mockResolvedValue(answer);

const settle = () => act(async () => {});

/** The member's own entry, with a birthday they can hide. */
export function openOwnBirthday() {
  answering("liveDirectory", {
    mode: "live",
    unavailable: false,
    people: { [SELF]: { birthday: { state: "shown", value: { month: 4, day: 4 } } } },
    households: {},
    children: {},
    canHide: { person: SELF, household: null },
  });
  return open("own entry");
}

/** Directory taps the server refuses, each of which only a message can tell the member. */
export const REFUSED_TAPS: [what: string, message: string, tap: (message: string) => Promise<unknown>][] = [
  ["hiding a birthday", "Couldn't hide that. Try again.", async (message) => {
    await openOwnBirthday();
    answering("setLiveHidden", { ok: false, message });
    await fireEvent.press(screen.getByLabelText("Don't show: birthday"));
    await settle();
    expect(backend.setLiveHidden).toHaveBeenCalledWith("birthday", true);
  }],
  ["joining a group", "Couldn't join the group. Try again.", async (message) => {
    answering("directoryGroups", [
      { id: "g-open", name: "Sample Open Group", description: null, is_private: false, join_policy: "open", member_count: 3, viewer_role: null, request_status: null },
    ]);
    answering("joinGroup", { ok: false, message });
    await open("Directory");
    await fireEvent.press(screen.getByTestId("directory-view-groups"));
    await settle();
    await fireEvent.press(screen.getByText("Sample Open Group"));
    await settle();
    expect(backend.joinGroup).toHaveBeenCalledWith("g-open");
  }],
];

const messagesSwitch = () => {
  const { on, value } = screen.getByLabelText("Messages").props;
  return on ?? value;
};

/** Refused taps whose message has a heading of its own. */
export const REFUSED_UNDER_A_HEADING: [what: string, heading: string, message: string, tap: (message: string) => Promise<unknown>][] = [
  ["changing the Messages switch", "Not saved", "Couldn't save that. Try again.", async (message) => {
    let answer: (result: { ok: false; message: string }) => void = () => {};
    const saved = jest.spyOn(pushDevices!, "saveSettings").mockImplementation(() => new Promise((done) => (answer = done)));
    await open("Notifications");
    expect(messagesSwitch()).toBe(true);
    await fireEvent(screen.getByLabelText("Messages"), "valueChange", false);
    await settle();
    expect(saved).toHaveBeenCalledWith("token", { messages: false });
    expect(messagesSwitch()).toBe(false);
    await act(async () => answer({ ok: false, message }));
    expect(messagesSwitch()).toBe(true);
  }],
  ["starting a message to a person", "Message not started", "That person can’t be messaged.", async (message) => {
    answering("startDirect", { ok: false, message });
    await open("person");
    await fireEvent.press(screen.getByTestId("person-message"));
    await settle();
    expect(backend.startDirect).toHaveBeenCalledWith(viewer(), AVA);
    expect(shell.router.navigate).not.toHaveBeenCalled();
  }],
];

const BIRTHDAY_KEPT = "The household still lists this birthday. A church admin can remove it.";
const CHURCH_VALUE_BACK = "Your church's value is back.";

/** Opens the page with one detail changed in two42, and puts the church's value back. */
async function putBack(name: string, records: "ownProfileRecords" | "ownHouseholdRecords", values: object) {
  answering(records, { settings: {}, values, noticeDue: false });
  await open(name);
  await fireEvent.press(screen.getByText("Use your church's value"));
  await settle();
}

/** What a member is told once a save has gone through, which nothing else on the page says. */
export const SAVED_MESSAGES: [what: string, message: string, save: () => Promise<unknown>][] = [
  ["the household keeps a birthday its member cleared", `Profile saved. ${BIRTHDAY_KEPT}`, async () => {
    answering("clearClaimedBirthday", { ok: true, kept: true });
    answering("saveProfile", { ok: true });
    await open("Edit profile");
    expect(screen.getByLabelText("Month").props.value).toBe("4");
    for (const part of ["Month", "Day", "Year"]) await fireEvent.changeText(screen.getByLabelText(part), "");
    await fireEvent.press(screen.getByText("Save profile"));
    await settle();
    expect(backend.clearClaimedBirthday).toHaveBeenCalledTimes(1);
    expect(backend.saveProfile).toHaveBeenCalledWith(viewer(), expect.objectContaining({ birth_month: null, birth_day: null }));
  }],
  ["the household keeps a birthday the church's records hold only the year of", `${CHURCH_VALUE_BACK} ${BIRTHDAY_KEPT}`, async () => {
    answering("clearClaimedBirthday", { ok: true, kept: true });
    answering("saveProfile", { ok: true });
    const yearOnly = { birth_month: null, birth_day: null, birth_year: 1980 };
    await putBack("Edit profile", "ownProfileRecords", { birthday: { state: "edited", churchValue: yearOnly } });
    expect(backend.saveProfile).toHaveBeenCalledWith(viewer(), yearOnly);
  }],
  ["the church's value is back on a profile", CHURCH_VALUE_BACK, async () => {
    answering("saveProfile", { ok: true });
    await putBack("Edit profile", "ownProfileRecords", { suffix: { state: "edited", churchValue: { suffix: "Jr." } } });
  }],
  ["the church's value is back on a household", CHURCH_VALUE_BACK, async () => {
    answering("saveHousehold", { ok: true });
    await putBack("Edit household", "ownHouseholdRecords", { phone_home: { state: "edited", churchValue: { phone_home: "5555550100" } } });
  }],
  ["a household member's relationship is saved", "Relationship saved.", async () => {
    answering("setMemberRelationship", { ok: true });
    await open("household member");
    await fireEvent.press(screen.getByText("Sibling"));
    await settle();
    expect(backend.setMemberRelationship).toHaveBeenCalledWith(viewer(), CHLOE, "sibling");
  }],
];
