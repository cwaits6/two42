import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, Share } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { openWeb } from "@/shared/openWeb";

import { AddInviteLink } from "./AddInviteLink";
import { AddMember } from "./AddMember";
import { AddWithoutAccount } from "./AddWithoutAccount";
import { EditMember } from "./EditMember";
import { GroupSettings } from "./GroupSettings";
import { InviteLinks } from "./InviteLinks";
import { LabelsList } from "./LabelsList";
import { PersonMemberActions } from "./MemberMenu";
import { memberAdded } from "./peopleChanges";
import { RequestsList } from "./RequestsList";

const mockPush = jest.fn();
const mockBack = jest.fn();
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
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => {},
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
    inviteLinks: jest.fn(),
    addInviteLink: jest.fn(),
    revokeInviteLink: jest.fn(),
    groupLabels: jest.fn(),
    deleteLabel: jest.fn(),
    memberAdmin: jest.fn(),
    directory: jest.fn(),
    addGroupMember: jest.fn(),
    addMemberWithoutAccount: jest.fn(),
    saveMemberWithoutAccount: jest.fn(),
    setMemberRole: jest.fn(),
    setMemberLabels: jest.fn(),
    removeGroupMember: jest.fn(),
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
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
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
    await fireEvent.press(screen.getByLabelText("Teams, On the web"));
    expect(openWeb).toHaveBeenCalledWith("/g/g1/settings/teams");
  });
});

describe("Requests", () => {
  const request = { id: "r1", created_at: "2026-12-01T15:00:00Z", first_name: "Rhea", last_name: "Samplewood", preferred_name: null, suffix: null, email: "rhea@example.test" };

  it("approves through the backend and says who joined", async () => {
    b.joinRequests.mockResolvedValue({ requests: [request], emptyText: "No pending requests." });
    b.reviewJoinRequest.mockResolvedValue({ ok: true });
    await withGroup(<RequestsList />);
    expect(await screen.findByText("Requested Dec 1, 2026")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Approve Rhea Samplewood"));
    expect(b.reviewJoinRequest).toHaveBeenCalledWith("r1", true);
    expect(await screen.findByText("Rhea Samplewood joined Group A.")).toBeTruthy();
    expect(screen.getByText("No pending requests.")).toBeTruthy();
  });

  it("drops a request decided elsewhere and says so", async () => {
    b.joinRequests.mockResolvedValue({ requests: [request], emptyText: "No pending requests." });
    b.reviewJoinRequest.mockResolvedValue({ ok: false, message: "That request is no longer pending.", gone: true });
    await withGroup(<RequestsList />);
    await fireEvent.press(await screen.findByLabelText("Decline Rhea Samplewood"));
    expect(await screen.findByText("That request is no longer pending.")).toBeTruthy();
    expect(screen.queryByText("Rhea Samplewood")).toBeNull();
  });

  it("shows the policy's empty sentence", async () => {
    b.joinRequests.mockResolvedValue({ requests: [], emptyText: "Requests are approved automatically while anyone can join." });
    await withGroup(<RequestsList />);
    expect(await screen.findByText("Requests are approved automatically while anyone can join.")).toBeTruthy();
  });
});

describe("Invite links", () => {
  const link = { id: "i1", token: "abc", created_at: "2026-12-01T00:00:00Z", expires_at: null, max_uses: null, revoked_at: null, uses: 0, creator: null };

  it("shares the link through the share sheet", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
    b.inviteLinks.mockResolvedValue([link]);
    await withGroup(<InviteLinks />);
    await fireEvent.press(await screen.findByLabelText("Share the Group A invite link"));
    expect(share).toHaveBeenCalledWith({ url: "https://two42.io/join/abc" });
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
    expect(b.addInviteLink).toHaveBeenCalledWith(viewer, "g1", "7d", "10");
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
    expect(b.saveMemberWithoutAccount).toHaveBeenCalledWith("g1", "p2", expect.objectContaining({ firstName: "Ann", phone: "(217) 555-0199" }));
    expect(b.setMemberLabels).toHaveBeenCalledWith(viewer, "g1", "m2", ["l1"], []);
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
