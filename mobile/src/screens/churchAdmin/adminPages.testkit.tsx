import { fireEvent, screen } from "@testing-library/react-native";
import type { ReactElement } from "react";

import AddLeader from "@/app/(member)/profile/admin/groups/[id]/add-leader";
import Group from "@/app/(member)/profile/admin/groups/[id]/index";
import Leaders from "@/app/(member)/profile/admin/groups/[id]/leaders";
import AddGroup from "@/app/(member)/profile/admin/groups/add";
import Groups from "@/app/(member)/profile/admin/groups/index";
import Household from "@/app/(member)/profile/admin/households/[id]";
import HouseholdForm from "@/app/(member)/profile/admin/households/form";
import Households from "@/app/(member)/profile/admin/households/index";
import HouseholdPerson from "@/app/(member)/profile/admin/households/person";
import Import from "@/app/(member)/profile/admin/import";
import ChurchAdmin from "@/app/(member)/profile/admin/index";
import Invite from "@/app/(member)/profile/admin/invite";
import Member from "@/app/(member)/profile/admin/members/[id]";
import DeleteMember from "@/app/(member)/profile/admin/members/delete/[id]";
import EditMember from "@/app/(member)/profile/admin/members/edit/[id]";
import Members from "@/app/(member)/profile/admin/members/index";
import InviteToTwo42 from "@/app/(member)/profile/admin/members/invite/[id]";
import LinkToAccount from "@/app/(member)/profile/admin/members/link/[id]";
import Requests from "@/app/(member)/profile/admin/requests";
import Settings from "@/app/(member)/profile/admin/settings";
import TimeZone from "@/app/(member)/profile/admin/time-zone";
import Usage from "@/app/(member)/profile/admin/usage";
import { ReadError } from "@/data/backend";
import type { ChurchMemberDetail } from "@/data/churchAdminBackend";
import type { ChurchHousehold, ListedPerson } from "@/data/churchHouseholdsBackend";
import type { OwnProfile, Viewer } from "@/data/types";
import { backend } from "@/services";
import { deletionCopy } from "@/shared/deletionCopy";

import { pickCsvFile } from "./csvFile";

const b = jest.mocked(backend);

export const ADMIN = {
  userId: "me",
  orgId: "o1",
  role: "admin",
  setupCompleted: true,
  firstName: "Local",
  preferredName: null,
  lastName: "Admin",
  suffix: null,
  timeZone: "America/New_York",
  churchName: "Sample Organization",
} as Viewer;

const person = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, preferred_name: null, suffix: null });

export const MEMBER: ChurchMemberDetail = {
  profile: {
    ...person("p1", "Ann", "Lee"),
    family_id: null,
    hide_email: false,
    is_unlisted: false,
    gender: null,
    relationship: "primary",
  } as OwnProfile,
  role: "member",
  email: "ann@example.test",
  hasLogin: true,
  adminCount: 2,
  household: null,
};

const household: ChurchHousehold = {
  id: "h1",
  family_name: "Lee",
  address_line1: "1 Main St",
  address_line2: null,
  city: "Austin",
  state: "TX",
  postal_code: "78701",
  phone_home: "5555550100",
  phone_profile_id: null,
  anniversary_month: null,
  anniversary_day: null,
  anniversary_year: null,
  members: [person("p1", "Ann", "Lee")],
};

export const SAM: ListedPerson = {
  id: "f1",
  first_name: "Sam",
  last_name: "Lee",
  preferred_name: null,
  relationship: "spouse",
  birth_month: 3,
  birth_day: 14,
  birth_year: 1980,
  claimed_profile_id: null,
  listed_as_adult: false,
};

/** What the church's pages read, before a page changes it for itself. */
export function answerReads() {
  b.churchRequestsWaiting.mockResolvedValue(3);
  b.churchRequests.mockResolvedValue({
    access: [{ id: "a1", name: "Nora Testwell", email: "nora@example.test", message: "We visited last Sunday.", created_at: "2026-12-01T15:00:00Z" }],
    group: [{ id: "r1", name: "Young adults", description: "Thursday nights", created_at: "2026-12-02T15:00:00Z", requester: { first_name: "Ann", last_name: "Lee" } }],
    join: [{ ...person("j1", "Sam", "Rivers"), email: null, created_at: "2026-12-03T15:00:00Z", group: { id: "g1", name: "Group A" } }],
    waiting: 3,
    failed: {},
  });
  b.churchPeople.mockResolvedValue({
    members: [
      { ...person("me", "Local", "Admin"), email: "admin@example.test", role: "admin", has_login: true },
      { ...person("p1", "Ann", "Lee"), email: "ann@example.test", role: "member", has_login: true },
      { ...person("p2", "Piper", "Pendingly"), email: "piper@example.test", role: "pending", has_login: true },
    ],
    invited: [{ id: "i1", name: "Quinn Invitedson", email: "quinn@example.test" }],
  });
  b.churchMember.mockResolvedValue(MEMBER);
  b.memberGroups.mockResolvedValue([{ id: "g1", name: "Group A" }, { id: "g2", name: "Group B" }]);
  b.churchAccounts.mockResolvedValue([{ id: "p3", name: "Henry Cole" }]);
  b.churchHouseholds.mockResolvedValue([{ id: "h1", family_name: "Lee" }]);
  b.householdsWithPrimary.mockResolvedValue([]);
  b.ownProfileRecords.mockResolvedValue(null as never);
  b.adminHouseholds.mockResolvedValue([household]);
  b.adminHousehold.mockResolvedValue({ household, people: [SAM, { ...SAM, id: "f2", first_name: "Kit", claimed_profile_id: "p9" }] });
  b.churchGroups.mockResolvedValue([
    { id: "g1", name: "Group A", description: "Tuesdays", memberCount: 3, leaderNames: ["Ann Lee", "Zoe West"] },
    { id: "g2", name: "Group B", description: null, memberCount: 1, leaderNames: [] },
  ]);
  b.churchGroup.mockResolvedValue({ id: "g1", name: "Group A", description: "Tuesdays", people: [{ id: "p1", name: "Zoe West", leader: true }, { id: "p2", name: "Bea Cole", leader: false }] });
  b.leaderChoices.mockResolvedValue([{ id: "p1", name: "Ann Lee" }]);
  b.groupLeaderRoster.mockResolvedValue({
    people: [person("p2", "Bea", "Cole"), person("p3", "Al", "Dunn"), person("p1", "Zoe", "West")],
    roles: new Map([["p1", "leader"], ["p2", "member"]]),
  });
  b.memberDeletionReview.mockResolvedValue({
    kind: "review",
    copy: deletionCopy(
      {
        name: "Ann Lee",
        lastChurchAdmin: false,
        platformOperator: false,
        groupContent: { kind: "counts", fundsPassedOn: 0, fundsNeedingRecipient: 0, groupsLosingLeader: 1 },
        household: null,
      },
      "other",
    ),
  });
  b.churchUsage.mockResolvedValue([{ kind: "view", pattern: "/directory", total: 12 }]);
  b.churchSettings.mockResolvedValue({
    directoryOrgWide: false,
    groups: { discoveryOn: true, policy: "approval" },
    stewardsCanManage: true,
    timeZone: "America/Chicago",
    prayerRetention: "off",
    failed: {},
  });
  b.churchMemberEmails.mockResolvedValue(new Set(["bo@example.com"]));
  jest.mocked(pickCsvFile).mockResolvedValue({ kind: "picked", name: "people.csv", text: "Name,Email\nAna Ruiz,ana@example.com\nBo Diaz,bo@example.com\n" });
}

export type AdminPage = {
  page: () => ReactElement;
  params?: Record<string, string>;
  /** What the page reads differently. */
  reads?: () => void;
  /** What is done on the page once it is drawn. */
  then?: () => Promise<unknown>;
};

const press = (testID: string) => fireEvent.press(screen.getByTestId(testID));
const failing = () => Promise.reject(new ReadError("ABCD2345"));
const waiting = () => new Promise<never>(() => {});
const withoutAccount = () => b.churchMember.mockResolvedValue({ ...MEMBER, hasLogin: false });

/** Every church admin page by its route file, with the states that draw something of their own. */
export const ADMIN_PAGES: [name: string, page: AdminPage][] = [
  ["church admin", { page: () => <ChurchAdmin /> }],
  ["members", { page: () => <Members /> }],
  ["members loading", { page: () => <Members />, reads: () => b.churchPeople.mockImplementation(waiting) }],
  ["members failed", { page: () => <Members />, reads: () => b.churchPeople.mockImplementation(failing) }],
  ["member", { page: () => <Member />, params: { id: "p1" } }],
  [
    "member without an account",
    { page: () => <Member />, params: { id: "p1" }, reads: withoutAccount },
  ],
  [
    "member whose role can't change",
    { page: () => <Member />, params: { id: "me" }, reads: () => b.churchMember.mockResolvedValue({ ...MEMBER, profile: { ...MEMBER.profile, id: "me" }, role: "admin", adminCount: 1 }) },
  ],
  [
    "member without an account or a group",
    { page: () => <Member />, params: { id: "p1" }, reads: () => void (withoutAccount(), b.memberGroups.mockResolvedValue([])) },
  ],
  ["invite to two42", { page: () => <InviteToTwo42 />, params: { id: "p1", group: "g1" }, reads: withoutAccount }],
  ["invite to two42 for someone with an account", { page: () => <InviteToTwo42 />, params: { id: "p1", group: "g1" } }],
  ["link to account", { page: () => <LinkToAccount />, params: { id: "p1", group: "g1" }, reads: withoutAccount }],
  [
    "link to account with an account chosen",
    {
      page: () => <LinkToAccount />,
      params: { id: "p1", group: "g1" },
      reads: withoutAccount,
      then: async () => {
        await fireEvent.changeText(screen.getByTestId("link-account-search"), "Henry");
        await press("link-account-p3");
      },
    },
  ],
  ["edit member", { page: () => <EditMember />, params: { id: "p1" } }],
  ["delete account", { page: () => <DeleteMember />, params: { id: "p1" } }],
  [
    "delete account failed",
    { page: () => <DeleteMember />, params: { id: "p1" }, reads: () => b.memberDeletionReview.mockResolvedValue({ kind: "failed", message: "Couldn't load it. Try again." }) },
  ],
  ["invite member", { page: () => <Invite /> }],
  ["invite member without households", { page: () => <Invite />, reads: () => b.churchHouseholds.mockImplementation(failing) }],
  ["import members", { page: () => <Import /> }],
  ["import members with a file", { page: () => <Import />, then: () => press("import-choose") }],
  [
    "import members with a file it can't read",
    {
      page: () => <Import />,
      reads: () => jest.mocked(pickCsvFile).mockResolvedValue({ kind: "picked", name: "people.csv", text: "Name,Phone\nAna,555\n" }),
      then: () => press("import-choose"),
    },
  ],
  ["households", { page: () => <Households /> }],
  ["household", { page: () => <Household />, params: { id: "h1" } }],
  ["add household", { page: () => <HouseholdForm /> }],
  ["edit household", { page: () => <HouseholdForm />, params: { id: "h1" } }],
  ["add someone to a household", { page: () => <HouseholdPerson />, params: { household: "h1" } }],
  ["edit someone in a household", { page: () => <HouseholdPerson />, params: { household: "h1", person: "f1" } }],
  ["groups", { page: () => <Groups /> }],
  ["group", { page: () => <Group />, params: { id: "g1" } }],
  ["add group", { page: () => <AddGroup /> }],
  ["manage leaders", { page: () => <Leaders />, params: { id: "g1" } }],
  ["add leader", { page: () => <AddLeader />, params: { id: "g1" } }],
  ["requests", { page: () => <Requests /> }],
  ["usage", { page: () => <Usage /> }],
  ["church settings", { page: () => <Settings /> }],
  ["time zone", { page: () => <TimeZone />, params: { current: "America/Chicago" } }],
];
