import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, Platform, Share } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";

import { AddInviteLink } from "./AddInviteLink";
import { AddMember } from "./AddMember";
import { AddWithoutAccount } from "./AddWithoutAccount";
import { Details } from "./Details";
import { EditMember } from "./EditMember";
import { GroupSettings } from "./GroupSettings";
import { InviteLinks } from "./InviteLinks";
import { LabelsList } from "./LabelsList";
import { PersonMemberActions } from "./MemberMenu";
import { Permissions } from "./Permissions";
import { Privacy } from "./Privacy";
import { memberAdded, memberChanged, rosterChanged } from "./peopleChanges";
import { RequestsList } from "./RequestsList";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = {};
let mockGroups: GroupMembership[] = [];

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(
    ({ children }: { children?: unknown }) => children ?? null,
    {
      Button: ({ children, onPress, accessibilityLabel, hidden, disabled }: { children?: string; onPress?: () => void; accessibilityLabel?: string; hidden?: boolean; disabled?: boolean }) => {
        const { Text } = jest.requireActual("react-native");
        return hidden ? null : (
          <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
            {children ?? accessibilityLabel}
          </Text>
        );
      },
      View: () => null,
    },
  );
  return {
    Stack: { Screen: () => null, Toolbar, SearchBar: () => null },
    Redirect: () => null,
    useRouter: () => ({ push: mockPush, back: mockBack, replace: mockReplace }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => {},
    useIsFocused: () => true,
    usePreventRemove: () => () => {},
  };
});
let mockWidth: number | null = null;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => {
  const actual = jest.requireActual("react-native/Libraries/Utilities/useWindowDimensions").default;
  return {
    __esModule: true,
    default: () => {
      const dims = actual();
      return mockWidth === null ? dims : { ...dims, width: mockWidth };
    },
  };
});
jest.mock("@expo/ui/swift-ui", () => ({ Host: ({ children }: { children: unknown }) => children, ColorPicker: () => null }));
jest.mock("@/config", () => ({ API_URL: "https://two42.io", webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }) }));
jest.mock("@/services", () => ({
  backend: {
    waitingJoinRequests: jest.fn(),
    joinRequests: jest.fn(),
    reviewJoinRequest: jest.fn(),
    reviewNewPersonRequest: jest.fn(),
    setInviteAskFirst: jest.fn(),
    inviteLinks: jest.fn(),
    addInviteLink: jest.fn(),
    revokeInviteLink: jest.fn(),
    groupLabels: jest.fn(),
    deleteLabel: jest.fn(),
    memberAdmin: jest.fn(),
    convertibleMembers: jest.fn(),
    directory: jest.fn(),
    addGroupMember: jest.fn(),
    addMemberWithoutAccount: jest.fn(),
    saveMemberWithoutAccount: jest.fn(),
    setMemberRole: jest.fn(),
    setMemberLabels: jest.fn(),
    removeGroupMember: jest.fn(),
    groupDates: jest.fn(),
    saveMemberSince: jest.fn(),
    groupDetails: jest.fn(),
    saveGroupDetails: jest.fn(),
    prayerTeamSetting: jest.fn(),
    setPrayerTeam: jest.fn(),
    groupPrivacy: jest.fn(),
    setGroupPrivate: jest.fn(),
    setJoinPolicy: jest.fn(),
    groupPermissions: jest.fn(),
    savePermissions: jest.fn(),
    messagesEnabled: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const leader: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const plain: GroupMembership = { ...leader, isLeader: false };

function withGroup(node: React.ReactNode, group: GroupMembership = leader) {
  mockGroups = [group];
  return render(<GroupContext.Provider value={{ viewer, group }}>{node}</GroupContext.Provider>);
}

const person = {
  id: "p2",
  first_name: "Ann",
  last_name: "Lee",
  preferred_name: null,
  suffix: null,
  email: "ann@example.test",
  phone_mobile: null,
  avatar_url: null,
} as never;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockWidth = null;
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  b.groupDates.mockResolvedValue({});
  b.convertibleMembers.mockResolvedValue([]);
});

const confirm = (button: string) => {
  const [, , buttons] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
  return act(async () => {
    await buttons!.find((x) => x.text === button)!.onPress!();
  });
};

describe("Group settings", () => {
  it("lists the sections a leader opens, the app's own pushed and the rest on the web", async () => {
    b.waitingJoinRequests.mockResolvedValue(2);
    await withGroup(<GroupSettings />);
    await fireEvent.press(await screen.findByLabelText("Requests, 2 waiting"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/requests");
    await fireEvent.press(screen.getByLabelText("Teams"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/teams");
  });
});

describe("Requests", () => {
  const request = { id: "r1", created_at: "2026-12-01T15:00:00Z", first_name: "Rhea", last_name: "Samplewood", preferred_name: null, suffix: null, email: "rhea@example.test" };

  it("approves through the backend and says who joined", async () => {
    b.joinRequests.mockResolvedValue({ requests: [request], newPeople: [], emptyText: "No pending requests." });
    b.reviewJoinRequest.mockResolvedValue({ ok: true });
    await withGroup(<RequestsList />);
    expect(await screen.findByText("Requested Dec 1, 2026")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Approve Rhea Samplewood"));
    expect(b.reviewJoinRequest).toHaveBeenCalledWith("r1", true);
    expect(await screen.findByText("Rhea Samplewood joined Group A.")).toBeTruthy();
    expect(screen.getByText("No pending requests.")).toBeTruthy();
  });

  it("drops a request decided elsewhere and says so", async () => {
    b.joinRequests.mockResolvedValue({ requests: [request], newPeople: [], emptyText: "No pending requests." });
    b.reviewJoinRequest.mockResolvedValue({ ok: false, message: "That request is no longer pending.", gone: true });
    await withGroup(<RequestsList />);
    await fireEvent.press(await screen.findByLabelText("Decline Rhea Samplewood"));
    expect(await screen.findByText("That request is no longer pending.")).toBeTruthy();
    expect(screen.queryByText("Rhea Samplewood")).toBeNull();
  });

  it("lists someone new to two42 with the tag and approves them through the web route", async () => {
    b.joinRequests.mockResolvedValue({
      requests: [{ ...request, from_invite: true }],
      newPeople: [{ id: "a1", created_at: "2026-12-02T15:00:00Z", name: "Nora Placeholder", email: "nora@example.test" }],
      emptyText: "No pending requests.",
    });
    b.reviewNewPersonRequest.mockResolvedValue({ ok: true, outcome: "signup_sent" });
    await withGroup(<RequestsList />);
    expect(await screen.findByText("New to two42")).toBeTruthy();
    expect(screen.getByText("Approving someone new to two42 emails them a link to set up their account. If your church asks a church admin first, their request goes to a church admin instead.")).toBeTruthy();
    expect(screen.getByText("Requested Dec 1, 2026 · from an invite link")).toBeTruthy();
    expect(screen.getByText("Requested Dec 2, 2026 · from an invite link")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Approve Nora Placeholder"));
    expect(b.reviewNewPersonRequest).toHaveBeenCalledWith("g1", "a1", true);
    expect(await screen.findByText("Approved. Nora Placeholder will get an email to set up their account.")).toBeTruthy();
    expect(b.reviewJoinRequest).not.toHaveBeenCalled();
  });

  it("shows the policy's empty sentence", async () => {
    b.joinRequests.mockResolvedValue({ requests: [], newPeople: [], emptyText: "Requests are approved automatically while anyone can join." });
    await withGroup(<RequestsList />);
    expect(await screen.findByText("Requests are approved automatically while anyone can join.")).toBeTruthy();
  });
});

describe("Invite links", () => {
  const link = { id: "i1", token: "abc", requires_approval: false, created_at: "2026-12-01T00:00:00Z", expires_at: null, max_uses: null, revoked_at: null, uses: 0, creator: null };

  it("shares the link through the share sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    b.inviteLinks.mockResolvedValue([link]);
    await withGroup(<InviteLinks />);
    await fireEvent.press(await screen.findByLabelText("Share the Group A invite link"));
    expect(share).toHaveBeenCalledWith({ url: "https://two42.io/join/abc" });
  });

  it("shares the link as the message on Android, whose share sheet takes no url", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    share.mockClear();
    b.inviteLinks.mockResolvedValue([link]);
    await withGroup(<InviteLinks />);
    const button = await screen.findByLabelText("Share the Group A invite link");
    const os = jest.replaceProperty(Platform, "OS", "android");
    await fireEvent.press(button);
    os.restore();
    expect(share.mock.calls).toEqual([[{ message: "https://two42.io/join/abc" }]]);
  });

  it("asks before revoking, then moves the link to the past ones", async () => {
    b.inviteLinks.mockResolvedValue([link]);
    b.revokeInviteLink.mockResolvedValue({ ok: true, revokedAt: "2026-12-02T00:00:00Z" });
    await withGroup(<InviteLinks />);
    await fireEvent.press(await screen.findByText("Revoke link"));
    expect(Alert.alert).toHaveBeenCalledWith("Revoke this link?", expect.any(String), expect.any(Array));
    b.inviteLinks.mockResolvedValue([{ ...link, revoked_at: "2026-12-02T00:00:00Z" }]);
    await confirm("Revoke link");
    expect(b.revokeInviteLink).toHaveBeenCalledWith("i1");
    expect(await screen.findByText("Link revoked.")).toBeTruthy();
    expect(await screen.findByText("Revoked")).toBeTruthy();
  });

  it("adds a link with the chosen expiry and uses", async () => {
    b.addInviteLink.mockResolvedValue({ ok: true, invite: link });
    await withGroup(<AddInviteLink />);
    await fireEvent.press(screen.getByLabelText("7 days"));
    await fireEvent.press(screen.getByLabelText("10 people"));
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.addInviteLink).toHaveBeenCalledWith(viewer, "g1", "7d", "10", false);
  });

  it("adds a link that asks before letting people in", async () => {
    b.addInviteLink.mockResolvedValue({ ok: true, invite: { ...link, requires_approval: true } });
    await withGroup(<AddInviteLink />);
    expect(screen.getByText("People who use this link wait in Requests until you or another leader approves them.")).toBeTruthy();
    await fireEvent(screen.getByTestId("invite-ask-first"), "valueChange", true);
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.addInviteLink).toHaveBeenCalledWith(viewer, "g1", "never", "unlimited", true);
  });

  it("tags a link that asks first and turns it off in place", async () => {
    b.inviteLinks.mockResolvedValue([{ ...link, requires_approval: true }]);
    b.setInviteAskFirst.mockResolvedValue({ ok: true });
    await withGroup(<InviteLinks />);
    expect(await screen.findByText("Asks before letting people in")).toBeTruthy();
    await fireEvent(screen.getByTestId("invite-ask-first-i1"), "valueChange", false);
    expect(b.setInviteAskFirst).toHaveBeenCalledWith("g1", "i1", false);
    expect(await screen.findByText("Link updated.")).toBeTruthy();
    expect(screen.queryByText("Asks before letting people in")).toBeNull();
  });
});

describe("Labels", () => {
  it("deletes a label from its menu after asking", async () => {
    b.groupLabels.mockResolvedValue([{ id: "l1", name: "Men", color: null, members: 3 }]);
    b.deleteLabel.mockResolvedValue({ ok: true });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    await withGroup(<LabelsList />);
    await fireEvent.press(await screen.findByLabelText("Actions for Men"));
    expect(sheet).toHaveBeenCalledWith(expect.objectContaining({ options: ["Edit", "Delete", "Cancel"], destructiveButtonIndex: 1 }), expect.any(Function));
    expect(Alert.alert).toHaveBeenCalledWith("Delete Men?", "It will be removed from 3 members.", expect.any(Array));
    await confirm("Delete label");
    expect(b.deleteLabel).toHaveBeenCalledWith(viewer, "g1", "l1");
    expect(await screen.findByText("Label deleted.")).toBeTruthy();
  });
});

describe("a person's member actions", () => {
  const admin = (role: "leader" | "member", noAccount = false) => ({
    memberships: [{ id: "m2", profileId: "p2", role }],
    labels: [],
    applied: {},
    noAccount: noAccount ? ["p2"] : [],
  });

  it("offers a leader Edit and Remove, and removes after asking", async () => {
    b.memberAdmin.mockResolvedValue(admin("member"));
    b.removeGroupMember.mockResolvedValue({ ok: true });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    await withGroup(<PersonMemberActions person={person} groupId="g1" orgName="Sample Organization" />);
    await fireEvent.press(await screen.findByLabelText("Member actions"));
    expect(sheet).toHaveBeenCalledWith(expect.objectContaining({ options: ["Edit member", "Remove from group", "Cancel"] }), expect.any(Function));
    expect(Alert.alert).toHaveBeenCalledWith(
      "Remove Ann Lee from this group?",
      "They keep their Sample Organization profile and stay in their other groups.",
      expect.any(Array),
    );
    await confirm("Remove from group");
    expect(b.removeGroupMember).toHaveBeenCalledWith(viewer, "g1", "m2");
    expect(await screen.findByText("Removed Ann Lee from Group A.")).toBeTruthy();
  });

  it("shows only what changed for this person, and not once Edit member is opened again", async () => {
    b.memberAdmin.mockResolvedValue(admin("member"));
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(0));
    await withGroup(<PersonMemberActions person={person} groupId="g1" orgName="Sample Organization" />);
    await screen.findByLabelText("Member actions");
    await act(async () => memberChanged("p9", "Invite sent to someone else."));
    await act(async () => rosterChanged());
    expect(screen.queryByText("Invite sent to someone else.")).toBeNull();
    await act(async () => memberChanged("p2", "Invite sent to ann@example.test."));
    expect(screen.getByText("Invite sent to ann@example.test.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Member actions"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/directory/edit-member/p2", params: { group: "g1" } });
    expect(screen.queryByText("Invite sent to ann@example.test.")).toBeNull();
    // A send that fails has the group read again and leaves no message.
    await act(async () => rosterChanged());
    expect(screen.queryByText("Invite sent to ann@example.test.")).toBeNull();
  });

  it("shows a member nothing", async () => {
    await withGroup(<PersonMemberActions person={person} groupId="g1" orgName="Sample Organization" />, plain);
    expect(b.memberAdmin).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Member actions")).toBeNull();
  });

  it("marks someone without an account", async () => {
    b.memberAdmin.mockResolvedValue(admin("member", true));
    await withGroup(<PersonMemberActions person={person} groupId="g1" orgName="Sample Organization" />);
    expect(await screen.findByText("No account")).toBeTruthy();
  });

  it("doesn't mark someone hidden, but keeps the leader's actions", async () => {
    b.memberAdmin.mockResolvedValue(admin("member", true));
    await withGroup(<PersonMemberActions person={{ ...(person as object), hidden: true } as never} groupId="g1" orgName="Sample Organization" />);
    expect(await screen.findByLabelText("Member actions")).toBeTruthy();
    expect(screen.queryByText("No account")).toBeNull();
  });
});

describe("Edit member", () => {
  it("saves a member without an account's details and labels", async () => {
    mockParams = { personId: "p2", group: "g1" };
    b.memberAdmin.mockResolvedValue({
      memberships: [{ id: "m2", profileId: "p2", role: "member" }],
      labels: [{ id: "l1", name: "Men", color: null }],
      applied: {},
      noAccount: ["p2"],
    });
    b.directory.mockResolvedValue({ people: [person], orgName: "Sample Organization" } as never);
    b.saveMemberWithoutAccount.mockResolvedValue(null);
    b.setMemberLabels.mockResolvedValue({ ok: true });
    await withGroup(<EditMember />);
    await fireEvent.changeText(await screen.findByLabelText("Phone"), "2175550199");
    await fireEvent.press(screen.getByLabelText("Men"));
    expect(screen.queryByText("Role")).toBeNull();
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveMemberWithoutAccount).toHaveBeenCalledWith("g1", "p2", expect.objectContaining({ firstName: "Ann", phone: "(217) 555-0199" }), false);
    expect(b.setMemberLabels).toHaveBeenCalledWith(viewer, "g1", "m2", ["l1"], []);
  });

  it("shows only the name of someone hidden who has no account", async () => {
    mockParams = { personId: "p2", group: "g1" };
    b.memberAdmin.mockResolvedValue({
      memberships: [{ id: "m2", profileId: "p2", role: "member" }],
      labels: [{ id: "l1", name: "Men", color: null }],
      applied: {},
      noAccount: ["p2"],
    });
    b.directory.mockResolvedValue({ people: [{ ...(person as object), hidden: true, email: null, phone_mobile: null }], orgName: "Sample Organization" } as never);
    b.saveMemberWithoutAccount.mockResolvedValue(null);
    await withGroup(<EditMember />);
    await fireEvent.changeText(await screen.findByLabelText("First name *"), "Anna");
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.queryByLabelText("Phone")).toBeNull();
    expect(screen.getByText("The name shows everywhere in Sample Organization. Labels are for Group A only.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveMemberWithoutAccount).toHaveBeenCalledWith("g1", "p2", expect.objectContaining({ firstName: "Anna" }), true);
  });

  it("retries only what did not land", async () => {
    mockParams = { personId: "p2", group: "g1" };
    b.memberAdmin.mockResolvedValue({
      memberships: [{ id: "m2", profileId: "p2", role: "member" }],
      labels: [
        { id: "l1", name: "Men", color: null },
        { id: "l2", name: "Greeter", color: null },
      ],
      applied: { p2: ["l2"] },
      noAccount: ["p2"],
    });
    b.directory.mockResolvedValue({ people: [person], orgName: "Sample Organization" } as never);
    b.setMemberLabels.mockResolvedValueOnce({ ok: false, message: "Could not remove the label.", added: ["l1"], removed: [] });
    b.setMemberLabels.mockResolvedValueOnce({ ok: true });
    await withGroup(<EditMember />);
    await fireEvent.press(await screen.findByLabelText("Men"));
    await fireEvent.press(screen.getByLabelText("Greeter"));
    await fireEvent.press(screen.getByText("Save"));
    expect(await screen.findByText("Could not remove the label.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.setMemberLabels).toHaveBeenLastCalledWith(viewer, "g1", "m2", [], ["l2"]);
  });
});

describe("Edit member's account actions", () => {
  const OTHER_GROUPS = "Only a church admin can do this for someone in more than one group.";
  const manager: GroupMembership = { ...plain, permissions: ["members"] };
  const off = (id: string) => screen.getByTestId(id).props.accessibilityState.disabled;

  /** `edited` is the group Edit member is for, when it isn't the open one. */
  async function open(group = leader, noAccount = true, edited = group) {
    mockParams = { personId: "p2", group: edited.groupId };
    b.memberAdmin.mockResolvedValue({
      memberships: [{ id: "m2", profileId: "p2", role: "member" }],
      labels: [{ id: "l1", name: "Men", color: null }],
      applied: {},
      noAccount: noAccount ? ["p2"] : [],
    });
    b.directory.mockResolvedValue({ people: [person], orgName: "Sample Organization" } as never);
    b.groupDates.mockResolvedValue({ p2: { since: null, origin: null, changedBy: null, joined: null } });
    mockGroups = [...new Set([group, edited])];
    await render(<GroupContext.Provider value={{ viewer, group }}><EditMember /></GroupContext.Provider>);
    await screen.findByLabelText("Men");
  }

  it("opens each form in the app, in this page's place", async () => {
    b.convertibleMembers.mockResolvedValue(["p2"]);
    await open();
    await fireEvent.press(await screen.findByTestId("member-account-invite"));
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: "/g/g1/directory/invite-member/p2", params: { group: "g1" } });
    await fireEvent.press(screen.getByTestId("member-account-link"));
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: "/g/g1/directory/link-account/p2", params: { group: "g1" } });
    expect(screen.queryByText("On the web")).toBeNull();
    expect(openWeb).not.toHaveBeenCalled();
  });

  it("opens each form for the group being edited, not the one that is open", async () => {
    b.convertibleMembers.mockResolvedValue(["p2"]);
    const other: GroupMembership = { ...leader, groupId: "g2", name: "Group B" };
    await open(leader, true, other);
    await fireEvent.press(await screen.findByTestId("member-account-invite"));
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: "/g/g1/directory/invite-member/p2", params: { group: "g2" } });
    await fireEvent.press(screen.getByTestId("member-account-link"));
    expect(mockReplace).toHaveBeenLastCalledWith({ pathname: "/g/g1/directory/link-account/p2", params: { group: "g2" } });
  });

  it("offers Link to account to a leader alone", async () => {
    b.convertibleMembers.mockResolvedValue(["p2"]);
    await open(manager);
    expect(await screen.findByTestId("member-account-invite")).toBeTruthy();
    expect(screen.queryByTestId("member-account-link")).toBeNull();
    expect(screen.getByText("Invite them to set up an account. They keep their groups, teams and serving dates.")).toBeTruthy();
  });

  it("says why when the member is in a group the viewer doesn't manage", async () => {
    await open(manager);
    expect(await screen.findByText(OTHER_GROUPS)).toBeTruthy();
    expect(screen.queryByTestId("member-account-invite")).toBeNull();
  });

  it("shows neither, and the rest of the form, when that can't be read", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    b.convertibleMembers.mockRejectedValue(new Error("boom"));
    await open();
    expect(screen.queryByText(OTHER_GROUPS)).toBeNull();
    expect(screen.queryByTestId("member-account-invite")).toBeNull();
    expect(screen.getByLabelText("First name *")).toBeTruthy();
  });

  it("asks nothing for someone with an account", async () => {
    await open(leader, false);
    expect(b.convertibleMembers).not.toHaveBeenCalled();
    expect(screen.queryByText("two42 account")).toBeNull();
  });

  it("waits while the page has unsaved changes, and for each kind of change", async () => {
    b.convertibleMembers.mockResolvedValue(["p2"]);
    await open();
    await screen.findByTestId("member-account-invite");
    const expectOff = (is: boolean) => {
      expect(off("member-account-invite")).toBe(is);
      expect(off("member-account-link")).toBe(is);
      expect(!!screen.queryByText("Save your changes first.")).toBe(is);
    };
    expectOff(false);
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Anna");
    expectOff(true);
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Ann");
    expectOff(false);
    await fireEvent.press(screen.getByLabelText("Men"));
    expectOff(true);
    await fireEvent.press(screen.getByLabelText("Men"));
    expectOff(false);
    await fireEvent.changeText(screen.getByLabelText("Year"), "20");
    expectOff(true);
    await fireEvent.changeText(screen.getByLabelText("Year"), "");
    expectOff(false);
  });
});

describe("Edit member's Member since", () => {
  const account = { ...(person as object), id: "p3", first_name: "Hannah", last_name: "Lee" };
  const zoe = { ...(person as object), id: "p9", first_name: "Zoe", last_name: "Dummyfield" };
  const admin = { memberships: [{ id: "m3", profileId: "p3", role: "member" as const }], labels: [], applied: {}, noAccount: [] };
  const sep2015 = { year: 2015, month: 9, day: null };
  const held = (over: object = {}) => ({ p3: { since: sep2015, origin: "set" as const, changedBy: "p9", joined: null, ...over } });

  async function open(dates: Record<string, unknown>, people: unknown[] = [account, zoe], group = leader) {
    mockParams = { personId: "p3", group: "g1" };
    b.memberAdmin.mockResolvedValue(group.isLeader ? admin : { ...admin, labels: [{ id: "l1", name: "Men", color: null }] });
    b.directory.mockResolvedValue({ people, orgName: "Sample Organization" } as never);
    b.groupDates.mockResolvedValue(dates as never);
    await withGroup(<EditMember />, group);
  }

  it("shows a leader the date, the help text and who set it", async () => {
    await open(held());
    expect(await screen.findByText("Member since")).toBeTruthy();
    expect(screen.getByText("When they started coming to Group A, even if that was before two42.")).toBeTruthy();
    expect(screen.getByLabelText("Year").props.value).toBe("2015");
    expect(screen.getByLabelText("Day (optional)").props.value).toBe("");
    expect(screen.getByText("September")).toBeTruthy();
    expect(screen.getByText("Set by Zoe Dummyfield")).toBeTruthy();
  });

  it("says who cleared it, with no date above", async () => {
    await open(held({ since: null, origin: "cleared" }));
    expect(await screen.findByText("Cleared by Zoe Dummyfield")).toBeTruthy();
    expect(screen.getByLabelText("Year").props.value).toBe("");
    expect(screen.getByText("No date")).toBeTruthy();
  });

  it("says a date the database filled in was filled in", async () => {
    await open(held({ origin: "filled", changedBy: null }));
    expect(await screen.findByText("Filled in when they joined")).toBeTruthy();
  });

  it("has no line for a date nobody ever set or cleared", async () => {
    await open(held({ since: null, origin: null, changedBy: null }));
    await screen.findByText("Member since");
    expect(screen.queryByTestId("member-since-status")).toBeNull();
  });

  it("names nobody the leader cannot see by name", async () => {
    await open(held(), [account]);
    await screen.findByText("Member since");
    expect(screen.queryByTestId("member-since-status")).toBeNull();
  });

  it("leaves the field out for someone with Manage members who does not lead, and never reads the dates", async () => {
    await open(held(), [account, zoe], { ...plain, permissions: ["members"] });
    await screen.findByLabelText("Men");
    expect(screen.queryByText("Member since")).toBeNull();
    expect(b.groupDates).not.toHaveBeenCalled();
  });

  it("leaves the field out for someone who hides their details", async () => {
    mockParams = { personId: "p3", group: "g1" };
    b.memberAdmin.mockResolvedValue({ ...admin, labels: [{ id: "l1", name: "Men", color: null }] });
    b.directory.mockResolvedValue({ people: [{ ...account, hidden: true }, zoe], orgName: "Sample Organization" } as never);
    b.groupDates.mockResolvedValue({} as never);
    await withGroup(<EditMember />);
    await screen.findByLabelText("Men");
    expect(screen.queryByText("Member since")).toBeNull();
  });

  it("saves a changed date with or without a day", async () => {
    b.saveMemberSince.mockResolvedValue({ ok: true });
    await open(held());
    await fireEvent.changeText(await screen.findByLabelText("Day (optional)"), "4");
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveMemberSince).toHaveBeenCalledWith(viewer, "g1", "p3", { year: 2015, month: 9, day: 4 });
  });

  it("clears the date when No date is chosen", async () => {
    b.saveMemberSince.mockResolvedValue({ ok: true });
    await open(held());
    await fireEvent.press(await screen.findByTestId("member-since-month"));
    await fireEvent.press(screen.getByText("No date"));
    expect(screen.getByLabelText("Year").props.value).toBe("");
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveMemberSince).toHaveBeenCalledWith(viewer, "g1", "p3", null);
  });

  it.each([
    ["a missing year", { year: "" }, "Choose a month and enter a year."],
    ["a day that is not in the month", { day: "31" }, "Enter a day that is in that month."],
    ["a date in the future", { year: "2099" }, "Enter a date that isn't in the future."],
  ])("shows the error for %s and saves nothing", async (_what, typed, message) => {
    await open(held());
    await screen.findByText("Member since");
    if ("year" in typed) await fireEvent.changeText(screen.getByLabelText("Year"), typed.year as string);
    if ("day" in typed) await fireEvent.changeText(screen.getByLabelText("Day (optional)"), typed.day as string);
    await fireEvent.press(screen.getByText("Save"));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(b.saveMemberSince).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("writes nothing when the date was not touched", async () => {
    await open(held());
    await screen.findByText("Member since");
    await fireEvent.press(screen.getByText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.saveMemberSince).not.toHaveBeenCalled();
  });

  it("shows the database's refusal under the part to correct and stays open", async () => {
    b.saveMemberSince.mockResolvedValue({ ok: false, message: "Enter a date that isn't in the future.", errors: { year: "Enter a date that isn't in the future." } });
    await open(held());
    await fireEvent.changeText(await screen.findByLabelText("Year"), "2016");
    await fireEvent.press(screen.getByText("Save"));
    expect((await screen.findAllByText("Enter a date that isn't in the future.")).length).toBeGreaterThan(0);
    expect(mockBack).not.toHaveBeenCalled();
  });
});

describe("Add member", () => {
  it("adds someone the directory shows who isn't in the group", async () => {
    mockParams = { group: "g1" };
    b.memberAdmin.mockResolvedValue({ memberships: [], labels: [], applied: {}, noAccount: [] });
    b.directory.mockResolvedValue({ people: [person], orgName: "Sample Organization" } as never);
    b.addGroupMember.mockResolvedValue({ ok: true });
    await withGroup(<AddMember />);
    await fireEvent.press(await screen.findByLabelText("Add Ann Lee to Group A"));
    expect(b.addGroupMember).toHaveBeenCalledWith(viewer, "g1", "p2");
    expect(await screen.findByText("Added Ann Lee.")).toBeTruthy();
    expect(screen.getByText("Everyone you can see is already in Group A.")).toBeTruthy();
  });

  it("adds a member without an account, checking the name first", async () => {
    mockParams = { group: "g1" };
    b.addMemberWithoutAccount.mockResolvedValue({ added: true, errors: null });
    await withGroup(<AddWithoutAccount />);
    await fireEvent.press(screen.getByText("Add"));
    expect(await screen.findByText("Enter a first name.")).toBeTruthy();
    expect(b.addMemberWithoutAccount).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Ann");
    await fireEvent.changeText(screen.getByLabelText("Last name *"), "Lee");
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.addMemberWithoutAccount).toHaveBeenCalledWith("g1", { firstName: "Ann", lastName: "Lee", email: "", phone: "" });
  });

  it("closes an add with no answer, so the Directory shows whether it landed", async () => {
    mockParams = { group: "g1" };
    b.addMemberWithoutAccount.mockResolvedValue({ added: false, unknown: true, errors: null });
    await withGroup(<AddWithoutAccount />);
    await fireEvent.changeText(screen.getByLabelText("First name *"), "Ann");
    await fireEvent.changeText(screen.getByLabelText("Last name *"), "Lee");
    await fireEvent.press(screen.getByText("Add"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(memberAdded.take()).toBe("Couldn't confirm that Ann Lee was added. Check the Directory before you add them again.");
  });

  it("offers nothing to someone who can't add to the group", async () => {
    mockParams = { group: "g1" };
    await withGroup(<AddMember />, plain);
    expect(screen.getByText("You can't add members to this group.")).toBeTruthy();
    expect(b.memberAdmin).not.toHaveBeenCalled();
  });
});

describe("Group settings' own pages", () => {
  it("pushes Details, Privacy and joining and Permissions for a leader", async () => {
    b.waitingJoinRequests.mockResolvedValue(0);
    await withGroup(<GroupSettings />);
    await fireEvent.press(await screen.findByLabelText("Details"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/details");
    await fireEvent.press(screen.getByLabelText("Privacy and joining"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/privacy");
    await fireEvent.press(screen.getByLabelText("Permissions"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/permissions");
    expect(openWeb).not.toHaveBeenCalled();
  });

  it.each([
    ["Details", <Details key="d" />],
    ["Privacy and joining", <Privacy key="p" />],
    ["Permissions", <Permissions key="m" />],
  ])("reads nothing on %s for someone who doesn't lead the group", async (_, page) => {
    await withGroup(page, { ...plain, permissions: ["members", "teams"] });
    expect(b.groupDetails).not.toHaveBeenCalled();
    expect(b.groupPrivacy).not.toHaveBeenCalled();
    expect(b.groupPermissions).not.toHaveBeenCalled();
  });
});

describe("Details", () => {
  const fields = {
    color: "#B85C38",
    calendar: { calendar_meeting_details: true, calendar_event_notes: true, calendar_event_location: true },
    reminders: { enabled: true, defaultDays: 1 },
    supperClub: false,
    aboutHosting: "",
    chat: true,
  };
  const details = { name: "Group A", description: "Thursdays", fields };

  beforeEach(() => {
    b.prayerTeamSetting.mockResolvedValue({ teams: [], currentId: null });
    b.messagesEnabled.mockResolvedValue(false);
  });

  it("saves only what changed and says so", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.saveGroupDetails.mockResolvedValue({ ok: true });
    await withGroup(<Details />);
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save.props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByTestId("details-description"), "Thursdays at 7");
    await fireEvent(screen.getByLabelText("Supper club"), "valueChange", true);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(b.saveGroupDetails).toHaveBeenCalledWith(viewer, "g1", {
      group: { name: "Group A", description: "Thursdays at 7" },
      settings: { supper_club_enabled: true },
    });
    expect(await screen.findByText("Group saved.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState.disabled).toBe(true);
  });

  it.each([
    ["while the church has Messages off", () => b.messagesEnabled.mockResolvedValue(false)],
    ["when Messages couldn't be read", () => b.messagesEnabled.mockRejectedValue(new Error("offline"))],
  ])("shows the rest of Details and no Group chat switch %s", async (_, answer) => {
    answer();
    b.groupDetails.mockResolvedValue(details);
    await withGroup(<Details />);
    await screen.findByLabelText("Supper club");
    expect(screen.queryByLabelText("Group chat")).toBeNull();
  });

  it("saves the Group chat switch with the rest of Details, only when it changed", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.messagesEnabled.mockResolvedValue(true);
    b.saveGroupDetails.mockResolvedValue({ ok: true });
    await withGroup(<Details />);
    const chat = await screen.findByLabelText("Group chat");
    expect(chat.props.value).toBe(true);
    expect(screen.getByText(/^Gives everyone in the group one chat in the two42 app\. .* New members see messages from when they joined\.$/)).toBeTruthy();
    await fireEvent(screen.getByLabelText("Supper club"), "valueChange", true);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(b.saveGroupDetails).toHaveBeenLastCalledWith(viewer, "g1", { settings: { supper_club_enabled: true } });
    await screen.findByText("Group saved.");
    await fireEvent(screen.getByLabelText("Group chat"), "valueChange", false);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(b.saveGroupDetails).toHaveBeenLastCalledWith(viewer, "g1", { settings: { chat_enabled: false } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState.disabled).toBe(true));
    expect(screen.getByLabelText("Group chat").props.value).toBe(false);
  });

  it("shows About hosting with the Supper club switch before any save, and keeps what was typed while hidden", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.saveGroupDetails.mockResolvedValue({ ok: true });
    await withGroup(<Details />);
    const flip = async (on: boolean) => fireEvent(screen.getByLabelText("Supper club"), "valueChange", on);
    await screen.findByLabelText("Supper club");
    expect(screen.queryByLabelText("About hosting")).toBeNull();
    await flip(true);
    expect(screen.getByLabelText("About hosting").props).toMatchObject({ maxLength: 2000, multiline: true });
    expect(screen.getByLabelText("About hosting").props.placeholder).toBeUndefined();
    await fireEvent.changeText(screen.getByLabelText("About hosting"), "One\n\nTwo");
    await flip(false);
    expect(screen.queryByLabelText("About hosting")).toBeNull();
    await flip(true);
    expect(screen.getByLabelText("About hosting").props.value).toBe("One\n\nTwo");
    expect(b.saveGroupDetails).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(b.saveGroupDetails).toHaveBeenLastCalledWith(viewer, "g1", {
      settings: { supper_club_enabled: true, supper_about_hosting: "One\n\nTwo" },
    });
    await screen.findByText("Group saved.");
    await fireEvent.changeText(screen.getByLabelText("About hosting"), "");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(b.saveGroupDetails).toHaveBeenLastCalledWith(viewer, "g1", { settings: { supper_about_hosting: null } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState.disabled).toBe(true));
  });

  it("asks for a name before saving", async () => {
    b.groupDetails.mockResolvedValue(details);
    await withGroup(<Details />);
    await fireEvent.changeText(await screen.findByTestId("details-name"), " ");
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter a group name.")).toBeTruthy();
    expect(b.saveGroupDetails).not.toHaveBeenCalled();
  });

  it("shows a refusal and keeps the change unsaved", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.saveGroupDetails.mockResolvedValue({ ok: false, message: "Couldn't save the group. Try again.", landed: [] });
    await withGroup(<Details />);
    await fireEvent(await screen.findByLabelText("Supper club"), "valueChange", true);
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn't save the group. Try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" }).props.accessibilityState.disabled).toBe(false);
  });

  it("shows the failed state, never guessed values, when the details can't be read", async () => {
    const { ReadError } = jest.requireActual("@/data/backend");
    b.groupDetails.mockRejectedValue(new ReadError("ref-1"));
    await withGroup(<Details />);
    expect(await screen.findByText(/ref-1/)).toBeTruthy();
    expect(screen.queryByTestId("details-name")).toBeNull();
  });

  it("points a group with no teams to Teams for its prayer team", async () => {
    b.groupDetails.mockResolvedValue(details);
    await withGroup(<Details />);
    expect(await screen.findByText("Add a team in Teams first.")).toBeTruthy();
  });

  it("confirms who will see prayer team requests before turning it on", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.prayerTeamSetting.mockResolvedValue({
      teams: [{ id: "t1", name: "Care Team", memberNames: ["Ann Lee"], hiddenCount: 2 }],
      currentId: null,
    });
    b.setPrayerTeam.mockResolvedValue({ ok: true });
    await withGroup(<Details />);
    await fireEvent.press(await screen.findByRole("button", { name: "Turn on prayer team" }));
    const [title, message] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
    expect(title).toBe("Turn on Care Team?");
    expect(message).toContain("Ann Lee\n2 more people whose names you can't see");
    await confirm("Turn on prayer team");
    expect(b.setPrayerTeam).toHaveBeenCalledWith(viewer, "g1", "t1");
    expect(await screen.findByText("Prayer team turned on.")).toBeTruthy();
    expect(screen.getByText("Care Team")).toBeTruthy();
  });

  it("confirms the prayer team's people as they are now, not as the page first read them", async () => {
    b.groupDetails.mockResolvedValue(details);
    b.prayerTeamSetting
      .mockResolvedValueOnce({ teams: [{ id: "t1", name: "Care Team", memberNames: [], hiddenCount: 0 }], currentId: null })
      .mockResolvedValue({ teams: [{ id: "t1", name: "Care Team", memberNames: ["Bo Fake"], hiddenCount: 0 }], currentId: null });
    await withGroup(<Details />);
    await fireEvent.press(await screen.findByRole("button", { name: "Turn on prayer team" }));
    const [title, message] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
    expect(title).toBe("Turn on Care Team?");
    expect(message).toContain("Bo Fake");
    expect(b.setPrayerTeam).not.toHaveBeenCalled();
  });
});

describe("Privacy and joining", () => {
  it("saves the switch at once and puts it back when the save is refused", async () => {
    b.groupPrivacy.mockResolvedValue({ isPrivate: false, policy: "approval", discoveryOn: true });
    b.setGroupPrivate.mockResolvedValue({ ok: false, message: "Couldn't save the setting. Try again." });
    await withGroup(<Privacy />);
    await fireEvent(await screen.findByLabelText("Private group"), "valueChange", true);
    expect(b.setGroupPrivate).toHaveBeenCalledWith(viewer, "g1", true);
    expect(await screen.findByText("Couldn't save the setting. Try again.")).toBeTruthy();
    expect(screen.getByLabelText("Private group").props.value).toBe(false);
  });

  it("saves how people join, and holds it while the group is private", async () => {
    b.groupPrivacy.mockResolvedValue({ isPrivate: false, policy: "approval", discoveryOn: true });
    const stored = (over: object) => b.groupPrivacy.mockResolvedValue({ isPrivate: false, policy: "open", discoveryOn: true, ...over });
    b.setJoinPolicy.mockImplementation(async () => (stored({}), { ok: true }));
    b.setGroupPrivate.mockImplementation(async () => (stored({ isPrivate: true }), { ok: true }));
    await withGroup(<Privacy />);
    await fireEvent.press(await screen.findByTestId("join-policy-open"));
    expect(b.setJoinPolicy).toHaveBeenCalledWith(viewer, "g1", "open");
    expect(await screen.findByText("How people join saved.")).toBeTruthy();
    expect(screen.getByText("Any member who finds the group joins at once.")).toBeTruthy();
    await fireEvent(screen.getByLabelText("Private group"), "valueChange", true);
    expect(await screen.findByText("Group is now private.")).toBeTruthy();
    expect(screen.getByText(/Not used while the group is private/)).toBeTruthy();
    expect(screen.getByTestId("join-policy-approval").props.accessibilityState.disabled).toBe(true);
  });

  it("takes up what another leader changed since it was last open, once the new read lands", async () => {
    const policyChosen = (value: string) => screen.getByTestId(`join-policy-${value}`).props.accessibilityState.selected;
    b.groupPrivacy.mockResolvedValue({ isPrivate: false, policy: "approval", discoveryOn: true });
    await withGroup(<Privacy />);
    await screen.findByLabelText("Private group");
    expect(policyChosen("approval")).toBe(true);
    await screen.unmount();

    let land!: (value: Awaited<ReturnType<typeof backend.groupPrivacy>>) => void;
    b.groupPrivacy.mockReturnValue(new Promise((resolve) => (land = resolve)));
    await withGroup(<Privacy />);
    expect(screen.getByLabelText("Private group").props.value).toBe(false);
    expect(policyChosen("approval")).toBe(true);
    await act(async () => land({ isPrivate: true, policy: "open", discoveryOn: true }));
    expect(screen.getByLabelText("Private group").props.value).toBe(true);
    expect(policyChosen("open")).toBe(true);
    expect(policyChosen("approval")).toBe(false);
  });

  it("shows the failed state rather than controls it can't read", async () => {
    const { ReadError } = jest.requireActual("@/data/backend");
    b.groupPrivacy.mockRejectedValue(new ReadError("ref-2"));
    await withGroup(<Privacy />);
    expect(await screen.findByText(/ref-2/)).toBeTruthy();
    expect(screen.queryByLabelText("Private group")).toBeNull();
  });
});

describe("Permissions", () => {
  const ann = { id: "p1", name: "Ann Lee", permissions: ["calendar", "announcements"] as ("calendar" | "announcements")[], teams: [] };
  const bo = { id: "p2", name: "Bo Fake", permissions: [], teams: [] };
  const annRow = "Ann Lee, Calendar (given directly)\nAnnouncements (given directly)";

  it("lists who holds permissions with where each comes from, and pushes the editor on a narrow window", async () => {
    mockWidth = 390;
    b.groupPermissions.mockResolvedValue([ann, bo]);
    await withGroup(<Permissions />);
    await fireEvent.press(await screen.findByLabelText(annRow));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/group/settings/permission", params: { id: "p1" } });
    await fireEvent.press(screen.getByLabelText("Give permissions"));
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/settings/permission");
    expect(screen.queryByText("Bo Fake")).toBeNull();
  });

  it("opens the editor beside the list on a wide window, and saves there", async () => {
    mockWidth = 1024;
    b.groupPermissions.mockResolvedValue([ann, bo]);
    b.savePermissions.mockResolvedValue({ ok: true });
    await withGroup(<Permissions />);
    await fireEvent.press(await screen.findByLabelText(annRow));
    expect(mockPush).not.toHaveBeenCalled();
    expect(screen.getByText("Permissions for Ann Lee")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("permission-giving"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(b.savePermissions).toHaveBeenCalledWith(viewer, "g1", "p1", ["calendar", "announcements"], new Set(["calendar", "announcements", "giving"]));
    expect(await screen.findByText("Permissions saved.")).toBeTruthy();
    expect(screen.queryByText("Permissions for Ann Lee")).toBeNull();
  });

  it("opens the editor beside the list on the permissions as they are now", async () => {
    mockWidth = 1024;
    b.groupPermissions.mockResolvedValue([ann, bo]);
    await withGroup(<Permissions />);
    await screen.findByLabelText(annRow);
    b.groupPermissions.mockResolvedValue([{ ...ann, permissions: ["announcements"] }, bo]);
    await fireEvent.press(screen.getByLabelText(annRow));
    expect(await screen.findByText("Permissions for Ann Lee")).toBeTruthy();
    expect(screen.getByLabelText("Manage calendar").props.accessibilityState.checked).toBe(false);
  });

  it("lists someone whose permissions come only from a team, naming the team", async () => {
    mockWidth = 390;
    const cy = { id: "p3", name: "Cy Mock", permissions: [], teams: [{ name: "Events", permissions: ["calendar" as const] }] };
    const both = { ...ann, teams: [{ name: "Events", permissions: ["calendar" as const] }] };
    b.groupPermissions.mockResolvedValue([both, bo, cy]);
    await withGroup(<Permissions />);
    expect(await screen.findByLabelText("Cy Mock, Calendar (from Events team)")).toBeTruthy();
    expect(
      screen.getByLabelText("Ann Lee, Calendar (given directly, from Events team)\nAnnouncements (given directly)"),
    ).toBeTruthy();
    expect(screen.queryByText("Bo Fake")).toBeNull();
  });

  it("says when no one has permissions, and offers no grant when there is no one to give one to", async () => {
    b.groupPermissions.mockResolvedValue([]);
    await withGroup(<Permissions />);
    expect(await screen.findByText("No one has permissions yet.")).toBeTruthy();
    expect(screen.queryByLabelText("Give permissions")).toBeNull();
  });
});

describe("Permissions editor", () => {
  const { PermissionEditorScreen } = jest.requireActual("./PermissionsEditor");
  const ann = { id: "p1", name: "Ann Lee", permissions: ["teams" as const], teams: [] };
  const bo = { id: "p2", name: "Bo Fake", permissions: [], teams: [] };

  it("shows what a member gets from teams, which the editor does not change", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValue([{ ...ann, teams: [{ name: "Events", permissions: ["calendar" as const, "announcements" as const] }] }, bo]);
    await withGroup(<PermissionEditorScreen />);
    expect(await screen.findByText("From teams")).toBeTruthy();
    expect(screen.getByText("Calendar (from Events team)")).toBeTruthy();
    expect(screen.getByText("Announcements (from Events team)")).toBeTruthy();
    expect(screen.getByText("Only a leader changes who is on a team that gives permissions.")).toBeTruthy();
    expect(screen.getByLabelText("Manage calendar").props.accessibilityState.checked).toBe(false);
    expect(screen.getByLabelText("Manage teams").props.accessibilityState.checked).toBe(true);
  });

  it("opens the editor for someone whose permissions come only from a team", async () => {
    mockParams = { id: "p2" };
    b.groupPermissions.mockResolvedValue([ann, { ...bo, teams: [{ name: "Events", permissions: ["calendar" as const] }] }]);
    await withGroup(<PermissionEditorScreen />);
    expect(await screen.findByText("Permissions for Bo Fake")).toBeTruthy();
    expect(screen.getByText("Calendar (from Events team)")).toBeTruthy();
    expect(screen.queryByText("From teams")).toBeTruthy();
  });

  it("shows no team section for someone no team gives anything", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValue([ann, bo]);
    await withGroup(<PermissionEditorScreen />);
    expect(await screen.findByText("Permissions for Ann Lee")).toBeTruthy();
    expect(screen.queryByText("From teams")).toBeNull();
  });

  it("gives a member their first permissions from a role", async () => {
    b.groupPermissions.mockResolvedValue([ann, bo]);
    b.savePermissions.mockResolvedValue({ ok: true });
    await withGroup(<PermissionEditorScreen />);
    const save = await screen.findByTestId("permissions-save");
    expect(save.props.accessibilityState.disabled).toBe(true);
    expect(screen.queryByTestId("permission-person-p1")).toBeNull();
    await fireEvent.press(screen.getByTestId("permission-person-p2"));
    await fireEvent.press(screen.getByTestId("role-Event planner"));
    expect(screen.getByText("Ticked: Event planner")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(b.savePermissions).toHaveBeenCalledWith(viewer, "g1", "p2", [], new Set(["calendar", "announcements"]));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });

  it("edits a holder's ticks and reads the list again after a refusal", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValue([ann, bo]);
    b.savePermissions.mockResolvedValue({ ok: false, message: "Couldn't save the permissions. Reload the page and try again." });
    await withGroup(<PermissionEditorScreen />);
    expect(await screen.findByText("Permissions for Ann Lee")).toBeTruthy();
    expect(screen.getByTestId("permission-teams").props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByTestId("permission-teams"));
    await fireEvent.press(screen.getByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(b.savePermissions).toHaveBeenCalledWith(viewer, "g1", "p1", ["teams"], new Set(["prayer"]));
    expect(await screen.findByText("Couldn't save the permissions. Reload the page and try again.")).toBeTruthy();
    expect(b.groupPermissions).toHaveBeenCalledTimes(2);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("keeps a grant another leader gave while the editor was open", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValueOnce([ann, bo]).mockResolvedValue([{ ...ann, permissions: ["teams", "giving"] }, bo]);
    b.savePermissions.mockResolvedValueOnce({ ok: false, message: "Couldn't save the permissions. Reload the page and try again." });
    b.savePermissions.mockResolvedValue({ ok: true });
    await withGroup(<PermissionEditorScreen />);
    await fireEvent.press(await screen.findByTestId("permission-teams"));
    await fireEvent.press(screen.getByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    await waitFor(() => expect(b.groupPermissions).toHaveBeenCalledTimes(2));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(b.savePermissions).toHaveBeenLastCalledWith(viewer, "g1", "p1", ["teams", "giving"], new Set(["giving", "prayer"]));
  });

  it("removes a grant a refused save left behind once its tick is cleared", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValueOnce([ann, bo]).mockResolvedValue([{ ...ann, permissions: ["teams", "prayer"] }, bo]);
    b.savePermissions.mockResolvedValueOnce({ ok: false, message: "Couldn't save the permissions. Reload the page and try again." });
    b.savePermissions.mockResolvedValue({ ok: true });
    await withGroup(<PermissionEditorScreen />);
    await fireEvent.press(await screen.findByTestId("permission-teams"));
    await fireEvent.press(screen.getByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    await waitFor(() => expect(b.groupPermissions).toHaveBeenCalledTimes(2));
    await fireEvent.press(screen.getByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(b.savePermissions).toHaveBeenLastCalledWith(viewer, "g1", "p1", ["teams", "prayer"], new Set());
  });

  it("waits for the latest permissions before saving again after a refusal", async () => {
    mockParams = { id: "p1" };
    let reread: (people: Awaited<ReturnType<typeof backend.groupPermissions>>) => void = () => {};
    b.groupPermissions.mockResolvedValueOnce([ann, bo]).mockReturnValue(new Promise((resolve) => (reread = resolve)));
    b.savePermissions.mockResolvedValue({ ok: false, message: "Couldn't save the permissions. Reload the page and try again." });
    await withGroup(<PermissionEditorScreen />);
    await fireEvent.press(await screen.findByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    expect(await screen.findByTestId("permissions-reload")).toBeTruthy();
    expect(screen.getByTestId("permissions-save").props.accessibilityState.disabled).toBe(true);
    await act(async () => reread([{ ...ann, permissions: ["teams", "prayer"] }, bo]));
    expect(screen.queryByTestId("permissions-reload")).toBeNull();
    expect(screen.getByTestId("permissions-save").props.accessibilityState.disabled).toBe(false);
  });

  it("does not go back when the save finishes after the editor has closed", async () => {
    mockParams = { id: "p1" };
    b.groupPermissions.mockResolvedValue([ann, bo]);
    let finish: (r: { ok: true }) => void = () => {};
    b.savePermissions.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const view = await withGroup(<PermissionEditorScreen />);
    await fireEvent.press(await screen.findByTestId("permission-prayer"));
    await fireEvent.press(screen.getByTestId("permissions-save"));
    await view.unmount();
    await act(async () => finish({ ok: true }));
    expect(mockBack).not.toHaveBeenCalled();
  });
});
