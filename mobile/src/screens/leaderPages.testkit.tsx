import type { ReactElement } from "react";

import AboutEditStack from "@/app/(member)/g/[groupId]/group/about-edit/_layout";
import { ReadError } from "@/data/backend";
import type { Backend } from "@/data/backend";
import type { DirectoryPerson, GroupMembership, Viewer } from "@/data/types";
import { SEED_PASSWORD } from "@/demo/seedPeople";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { AboutDraftProvider } from "./about/AboutDraft";
import { AddLeader } from "./about/AddLeader";
import { EditAbout } from "./about/EditAbout";
import { EditLeader } from "./about/EditLeader";
import { AnnouncementResponses } from "./announcements/AnnouncementResponses";
import { DraftsScreen } from "./announcements/DraftsScreen";
import { AddAnnouncementScreen, EditAnnouncementScreen } from "./announcements/EditAnnouncementScreen";
import { AddInviteLink } from "./groupSettings/AddInviteLink";
import { AddMember } from "./groupSettings/AddMember";
import { AddWithoutAccount } from "./groupSettings/AddWithoutAccount";
import { Details } from "./groupSettings/Details";
import { EditMember } from "./groupSettings/EditMember";
import { GroupSettings } from "./groupSettings/GroupSettings";
import { InviteLinks } from "./groupSettings/InviteLinks";
import { LabelChoices } from "./groupSettings/LabelChoices";
import { LabelForm } from "./groupSettings/LabelForm";
import { LabelMembers } from "./groupSettings/LabelMembers";
import { COLOR_CHOICES } from "./groupSettings/labelColor";
import { LabelsList } from "./groupSettings/LabelsList";
import { PersonMemberActions } from "./groupSettings/MemberMenu";
import { Permissions } from "./groupSettings/Permissions";
import { PermissionEditorScreen } from "./groupSettings/PermissionsEditor";
import { Privacy } from "./groupSettings/Privacy";
import { RequestsList } from "./groupSettings/RequestsList";
import { ToDo } from "./home/ToDo";
import { shell } from "./leaderPages.mocks";
import { GroupInvite } from "./memberAccount/GroupInvite";
import { GroupLink } from "./memberAccount/GroupLink";
import { TeamPermissionsForm } from "./serving/TeamPermissionsForm";
import { TeamsAdmin } from "./serving/TeamsAdmin";

type Seeded = {
  viewer: Viewer;
  group: GroupMembership;
  about: Awaited<ReturnType<Backend["groupAbout"]>>;
  /** Someone in the group with an account, and someone in it without one. */
  person: DirectoryPerson;
  noAccount: string;
  label: string;
  team: string;
  holder: string;
  published: string;
  draft: string;
};

export const seeded = {} as Seeded;

/** Signs in the seeded leader of Group B, and finds what the pages open. */
export async function signInLeader() {
  await backend.auth.signInWithPassword({ email: "zoe.dummyfield@example.test", password: SEED_PASSWORD });
  const viewer = (await backend.viewer())!;
  const group = (await backend.memberships(viewer))[0];
  shell.member = { ...shell.member, viewer, groups: [group] };
  for (const [index, name] of ["Greeters", "Setup", "Meals"].entries()) {
    const form = { name, description: index === 0 ? "Welcomes people at the door." : "", color: COLOR_CHOICES[3].value, icon: "users", is_serving_role: index < 2 };
    await backend.servingSaveTeam(group.groupId, null, form, index);
  }
  await backend.addMemberWithoutAccount(group.groupId, { firstName: "Pat", lastName: "Sampleford", email: "", phone: "" });
  const admin = await backend.memberAdmin(viewer, group.groupId);
  const { people } = await backend.directory(viewer, [group.groupId]);
  Object.assign(seeded, {
    viewer,
    group,
    about: await backend.groupAbout(viewer, group.groupId),
    person: people.find((p) => p.first_name === "Caleb")!,
    noAccount: admin.noAccount[0],
    label: (await backend.groupLabels(viewer, group.groupId))[0].id,
    team: (await backend.servingTeamsAdmin(viewer, group)).teams[0].id,
    holder: (await backend.groupPermissions(viewer, group.groupId)).find((p) => p.permissions.length > 0)!.id,
    published: (await backend.announcements(viewer, group.groupId))[0].id,
    draft: (await backend.unpublishedAnnouncements(viewer, group.groupId))[0].id,
  });
}

export const inGroup = (page: ReactElement) => (
  <GroupContext.Provider value={{ viewer: seeded.viewer, group: seeded.group }}>{page}</GroupContext.Provider>
);
const editingAbout = (page: ReactElement) => <AboutDraftProvider about={seeded.about}>{page}</AboutDraftProvider>;

export type LeaderPage = {
  page: () => ReactElement;
  params?: () => Record<string, string>;
  /** The read the page stands on: it fails to show the failed state, and never answers to show the loading one. */
  read?: keyof Backend;
  /** What that read answers when there is nothing to list. */
  empty?: unknown;
  /** Part of a page another ticket lays out, so it takes that page's colors. */
  part?: boolean;
};

const members = () => ({ group: seeded.group.groupId });
const withoutAccount = () => ({ ...members(), personId: seeded.noAccount });

/** Every leader page of Home, Group settings, Directory, About and Announcements. */
export const LEADER_PAGES: [name: string, page: LeaderPage][] = [
  ["Group settings", { page: () => <GroupSettings /> }],
  ["Details", { page: () => <Details />, read: "groupDetails" }],
  ["Privacy and joining", { page: () => <Privacy />, read: "groupPrivacy" }],
  ["Permissions", { page: () => <Permissions />, read: "groupPermissions", empty: [] }],
  ["Give permissions", { page: () => <PermissionEditorScreen />, read: "groupPermissions", empty: [] }],
  ["Edit permissions", { page: () => <PermissionEditorScreen />, params: () => ({ id: seeded.holder }) }],
  ["Requests", { page: () => <RequestsList />, read: "joinRequests", empty: { requests: [], newPeople: [], emptyText: "No pending requests." } }],
  ["Invite links", { page: () => <InviteLinks />, read: "inviteLinks", empty: [] }],
  ["Add invite link", { page: () => <AddInviteLink /> }],
  ["Labels", { page: () => <LabelsList />, read: "groupLabels", empty: [] }],
  ["Add label", { page: () => <LabelForm /> }],
  ["Edit label", { page: () => <LabelForm />, params: () => ({ id: seeded.label }), read: "groupLabels", empty: [] }],
  ["Teams", { page: () => <TeamsAdmin />, read: "servingTeamsAdmin" }],
  ["Team permissions", { page: () => <TeamPermissionsForm />, params: () => ({ teamId: seeded.team }), read: "servingTeamsAdmin" }],
  ["Add member", { page: () => <AddMember />, params: members, read: "memberAdmin" }],
  ["Add member without an account", { page: () => <AddWithoutAccount />, params: members }],
  ["Edit member", { page: () => <EditMember />, params: () => ({ ...members(), personId: seeded.person.id }), read: "memberAdmin" }],
  ["Edit member without an account", { page: () => <EditMember />, params: withoutAccount }],
  ["Invite to two42", { page: () => <GroupInvite />, params: withoutAccount, read: "convertibleMembers", empty: [] }],
  ["Link to account", { page: () => <GroupLink />, params: withoutAccount, read: "convertibleMembers", empty: [] }],
  ["Label members", { page: () => <LabelMembers />, params: members, read: "memberAdmin" }],
  ["Labels to apply", { page: () => <LabelChoices />, params: members, read: "memberAdmin" }],
  ["Edit About", { page: () => editingAbout(<EditAbout />) }],
  ["Edit About before it is read", { page: () => <AboutEditStack />, read: "groupAbout" }],
  ["a leader to add to About", { page: () => editingAbout(<AddLeader />), read: "aboutCandidates", empty: [] }],
  ["a leader's title and bio", { page: () => editingAbout(<EditLeader profileId={seeded.about.leaders[0].profile_id} />) }],
  ["Add announcement", { page: () => <AddAnnouncementScreen /> }],
  ["Edit announcement", { page: () => <EditAnnouncementScreen id={seeded.draft} />, read: "managedAnnouncement" }],
  ["Drafts and scheduled", { page: () => <DraftsScreen />, read: "unpublishedAnnouncements", empty: [] }],
  ["To do", { page: () => <ToDo onOpen={() => {}} />, read: "groupToDo", empty: [], part: true }],
  ["member actions", { page: () => <PersonMemberActions person={seeded.person} groupId={seeded.group.groupId} orgName="Sample Organization" />, part: true }],
  ["an announcement's responses", { page: () => <AnnouncementResponses announcementId={seeded.published} title="Announcement" />, read: "announcementResponses", part: true }],
];

export function leaderPage(name: string): LeaderPage {
  return LEADER_PAGES.find(([known]) => known === name)![1];
}

/** The page as the group's leader opens it. */
export function opened({ page, params }: LeaderPage): ReactElement {
  shell.params = params?.() ?? {};
  return inGroup(page());
}

const spied = (read: keyof Backend) => jest.spyOn(backend as unknown as Record<string, () => Promise<unknown>>, read);

/** Each makes the next reads of the page answer that way, until the mocks are restored. */
export const failing = (read: keyof Backend) => spied(read).mockRejectedValue(new ReadError("ABCD2345"));
export const waiting = (read: keyof Backend) => spied(read).mockReturnValue(new Promise(() => {}));
export const answering = (read: keyof Backend, answer: unknown) => spied(read).mockResolvedValue(answer);
