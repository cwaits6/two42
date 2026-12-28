import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert, type AlertButton } from "react-native";

import type { ChurchGroup, ChurchGroupRow } from "@/data/churchAdminGroups";
import type { Viewer } from "@/data/types";
import { groupSwitch } from "@/member/groupSwitch";
import { activeGroup, backend } from "@/services";
import { pageMemory } from "@/shared/pageMemory";
import { deletionCopy } from "@/shared/deletionCopy";
import type { LeaderRoster } from "@/shared/groupLeaders";

import { DeleteAccountReview } from "./DeleteAccountReview";
import { GroupDetail } from "./GroupDetail";
import { AddLeader, GroupLeaders } from "./GroupLeaders";
import { Groups } from "./Groups";
import { memberNotice } from "./memberNotice";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDismissTo = jest.fn();
const mockDismissAll = jest.fn();
const mockMemberReload = jest.fn();
let mockViewer: Viewer;
let mockGroups: { groupId: string; name: string }[] = [];
let mockScreenOptions: { title?: string; headerSearchBarOptions?: { onChangeText: (e: { nativeEvent: { text: string } }) => void } } = {};

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, accessibilityLabel }: { children?: string; onPress?: () => void; accessibilityLabel?: string }) => (
      <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} onPress={onPress}>
        {children ?? accessibilityLabel}
      </Text>
    ),
    View: () => null,
  });
  return {
    Stack: {
      Screen: ({ options }: { options?: typeof mockScreenOptions }) => {
        if (options) mockScreenOptions = options;
        return null;
      },
      Toolbar,
    },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ push: mockPush, back: mockBack, dismissTo: mockDismissTo, dismissAll: mockDismissAll }),
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: mockGroups, reload: mockMemberReload }),
}));
jest.mock("@/services", () => ({
  activeGroup: mockStalledStore(),
  backend: {
    churchGroups: jest.fn(),
    churchGroup: jest.fn(),
    groupLeaderRoster: jest.fn(),
    addGroupLeader: jest.fn(),
    removeGroupLeader: jest.fn(),
    memberDeletionReview: jest.fn(),
    deleteMember: jest.fn(),
  },
}));

/** The real store, over a phone storage that never answers. */
function mockStalledStore() {
  const never = () => new Promise(() => {});
  return jest.requireActual("@/groups/activeGroup").createActiveGroupStore({ getItem: never, setItem: never, removeItem: never });
}

const b = jest.mocked(backend);
const base = { orgId: "o1", setupCompleted: true, firstName: null, preferredName: null, lastName: null, suffix: null, timeZone: "America/New_York", churchName: null };
const admin = { ...base, userId: "me", role: "admin" } as Viewer;
const member = { ...base, userId: "m1", role: "member" } as Viewer;

const rows = (): ChurchGroupRow[] => [
  { id: "g1", name: "Group A", description: "Tuesdays", memberCount: 3, leaderNames: ["Ann Lee", "Zoe West"] },
  { id: "g2", name: "Group B", description: null, memberCount: 1, leaderNames: [] },
];

const group = (): ChurchGroup => ({
  id: "g1",
  name: "Group A",
  description: "Tuesdays",
  people: [
    { id: "p1", name: "Zoe West", leader: true },
    { id: "p2", name: "Bea Cole", leader: false },
  ],
});

const person = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, preferred_name: null });
const roster = (): LeaderRoster => ({
  people: [person("p2", "Bea", "Cole"), person("p3", "Al", "Dunn"), person("p1", "Zoe", "West")],
  roles: new Map([
    ["p1", "leader"],
    ["p2", "member"],
  ]),
});

const review = () =>
  deletionCopy(
    {
      name: "Ann Lee",
      lastChurchAdmin: false,
      platformOperator: false,
      groupContent: { kind: "counts", fundsPassedOn: 0, fundsNeedingRecipient: 0, groupsLosingLeader: 1 },
      household: null,
    },
    "other",
  );

function answerAlerts(label: string | null) {
  return jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons?: AlertButton[]) => {
    if (label) buttons?.find((button) => button.text === label)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  mockViewer = admin;
  mockGroups = [];
  mockScreenOptions = {};
  memberNotice.take();
  groupSwitch.take();
});

describe("only church admins", () => {
  it.each([
    ["Groups", () => <Groups />],
    ["Manage leaders", () => <GroupLeaders groupId="g1" />],
    ["Add leader", () => <AddLeader groupId="g1" replacingId={null} />],
    ["Delete account", () => <DeleteAccountReview memberId="p1" noAccount={false} />],
  ])("turns a member away from %s without reading anything", async (_name, page) => {
    mockViewer = member;
    await render(page());
    expect(screen.getByText("Redirect to /profile")).toBeTruthy();
    for (const read of [b.churchGroups, b.groupLeaderRoster, b.memberDeletionReview]) expect(read).not.toHaveBeenCalled();
  });
});

describe("Groups", () => {
  it("lists every group with the web's leader, No leader and member lines", async () => {
    b.churchGroups.mockResolvedValue(rows());
    await render(<Groups />);
    expect(await screen.findByText("Leaders: Ann Lee, Zoe West")).toBeTruthy();
    expect(screen.getByText("3 members")).toBeTruthy();
    expect(screen.getByText("No leader")).toBeTruthy();
    expect(screen.getByText("1 member")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Add group"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/groups/add");
  });

  it("opens Manage leaders from a group's … menu", async () => {
    b.churchGroups.mockResolvedValue(rows());
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(0));
    await render(<Groups />);
    await fireEvent.press(await screen.findByLabelText("More actions for Group B"));
    expect(sheet.mock.calls[0][0]).toEqual(expect.objectContaining({ title: "Group B", options: ["Manage leaders", "Cancel"] }));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/groups/g2/leaders");
  });

  it("says when the church has no groups, and when they couldn't be read", async () => {
    b.churchGroups.mockResolvedValue([]);
    const empty = await render(<Groups />);
    expect(await screen.findByText("No groups yet.")).toBeTruthy();
    await empty.unmount();
    pageMemory.clear();
    b.churchGroups.mockRejectedValue(new Error("boom"));
    await render(<Groups />);
    expect(await screen.findByText(/Couldn.t load the groups/)).toBeTruthy();
  });
});

describe("a group", () => {
  it("lists its people, leaders marked, and says a church admin outside it can't open its pages", async () => {
    b.churchGroup.mockResolvedValue(group());
    await render(<GroupDetail groupId="g1" />);
    expect(await screen.findByText("You're not in this group, so its calendar, lessons and other pages stay with its members.")).toBeTruthy();
    expect(screen.getByLabelText("Zoe West, Leader")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Bea Cole"));
    expect(mockPush).toHaveBeenCalledWith("/profile/admin/members/p2");
    expect(screen.queryByText("Open group")).toBeNull();
  });

  it("offers Open group to a church admin in it, which hands the group to the tabs and closes the sheet once, though the phone can't save the choice", async () => {
    mockGroups = [{ groupId: "g1", name: "Group A" }];
    b.churchGroup.mockResolvedValue(group());
    await render(<GroupDetail groupId="g1" />);
    activeGroup.showAll(true);
    const open = await screen.findByText("Open group");
    await fireEvent.press(open);
    await fireEvent.press(open);
    expect(mockDismissAll).toHaveBeenCalledTimes(1);
    expect(mockBack).toHaveBeenCalledTimes(1);
    expect(groupSwitch.take()).toEqual({ kind: "group", groupId: "g1" });
    expect(activeGroup.get()).toBe("g1");
    expect(activeGroup.allGroups.get()).toBe(false);
  });

  it("says when a group has no members", async () => {
    b.churchGroup.mockResolvedValue({ ...group(), people: [] });
    await render(<GroupDetail groupId="g1" />);
    expect(await screen.findByText("No members yet.")).toBeTruthy();
  });
});

describe("Manage leaders", () => {
  it("removes a leader only after a system alert, and shows the web's refusal", async () => {
    b.groupLeaderRoster.mockResolvedValue(roster());
    b.removeGroupLeader.mockResolvedValue({ ok: false, message: "A group needs at least one leader." });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    const alert = answerAlerts(null);
    await render(<GroupLeaders groupId="g1" />);
    await fireEvent.press(await screen.findByLabelText("More actions for Zoe West"));
    expect(alert).toHaveBeenCalledWith("Remove Zoe West as leader?", "They stay in the group as a member.", expect.any(Array));
    expect(b.removeGroupLeader).not.toHaveBeenCalled();

    alert.mockImplementation((_t, _m, buttons?: AlertButton[]) => buttons?.find((x) => x.text === "Remove as leader")?.onPress?.());
    await fireEvent.press(screen.getByLabelText("More actions for Zoe West"));
    await waitFor(() => expect(b.removeGroupLeader).toHaveBeenCalledWith(admin, "g1", "p1"));
    expect(await screen.findByText("A group needs at least one leader.")).toBeTruthy();
  });

  it("lists the group's members first, then the directory, and makes the chosen one a leader", async () => {
    b.groupLeaderRoster.mockResolvedValue(roster());
    b.addGroupLeader.mockResolvedValue({ ok: true });
    await render(<AddLeader groupId="g1" replacingId={null} />);
    expect(await screen.findByLabelText("Bea Cole, In this group")).toBeTruthy();
    expect(screen.getByLabelText("Al Dunn, Not in this group yet")).toBeTruthy();
    expect(screen.queryByText("Zoe West")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Make Al Dunn a leader"));
    await waitFor(() => expect(b.addGroupLeader).toHaveBeenCalledWith(admin, "g1", "p3", false));
    expect(mockBack).toHaveBeenCalled();
  });

  it("stays and says so when the new leader went in but the replaced one couldn't be removed", async () => {
    b.groupLeaderRoster.mockResolvedValue(roster());
    b.addGroupLeader.mockResolvedValue({ ok: true });
    b.removeGroupLeader.mockResolvedValue({ ok: false, message: "Couldn't remove them as a leader. Reload the page and try again." });
    await render(<AddLeader groupId="g1" replacingId="p1" />);
    expect(mockScreenOptions.title).toBe("Replace Zoe West");
    await fireEvent.press(await screen.findByLabelText("Make Bea Cole a leader"));
    expect(
      await screen.findByText("Bea Cole is a leader now, but Zoe West couldn't be removed as leader. Check the list of leaders."),
    ).toBeTruthy();
    expect(b.addGroupLeader).toHaveBeenCalledWith(admin, "g1", "p2", true);
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("reads the people again after a refused add, so the next Add promotes someone who just joined", async () => {
    b.groupLeaderRoster.mockResolvedValueOnce(roster()).mockResolvedValue({ ...roster(), roles: new Map([["p1", "leader"], ["p2", "member"], ["p3", "member"]]) });
    b.addGroupLeader.mockResolvedValueOnce({ ok: false, message: "They joined this group a moment ago. Reload the page and try again." });
    await render(<AddLeader groupId="g1" replacingId={null} />);
    await fireEvent.press(await screen.findByLabelText("Make Al Dunn a leader"));
    expect(await screen.findByText("They joined this group a moment ago. Reload the page and try again.")).toBeTruthy();
    expect(await screen.findByLabelText("Al Dunn, In this group")).toBeTruthy();
    b.addGroupLeader.mockResolvedValue({ ok: true });
    await fireEvent.press(screen.getByLabelText("Make Al Dunn a leader"));
    await waitFor(() => expect(b.addGroupLeader).toHaveBeenLastCalledWith(admin, "g1", "p3", true));
    expect(mockMemberReload).not.toHaveBeenCalled();
  });

  it("reloads the signed-in admin's groups after making themself a leader", async () => {
    b.groupLeaderRoster.mockResolvedValue({ ...roster(), people: [...roster().people, person("me", "Local", "Admin")] });
    b.addGroupLeader.mockResolvedValue({ ok: true });
    await render(<AddLeader groupId="g1" replacingId={null} />);
    await fireEvent.press(await screen.findByLabelText("Make Local Admin a leader"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(mockMemberReload).toHaveBeenCalledTimes(1);
  });

  it("reloads the signed-in admin's groups after stepping themself down", async () => {
    b.groupLeaderRoster.mockResolvedValue({ people: [person("me", "Local", "Admin"), ...roster().people], roles: new Map([["me", "leader"], ["p1", "leader"]]) });
    b.removeGroupLeader.mockResolvedValue({ ok: true });
    jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_, pick) => pick(1));
    answerAlerts("Remove as leader");
    await render(<GroupLeaders groupId="g1" />);
    await fireEvent.press(await screen.findByLabelText("More actions for Local Admin"));
    await waitFor(() => expect(mockMemberReload).toHaveBeenCalledTimes(1));
  });

  it("narrows the people with the header's search bar", async () => {
    b.groupLeaderRoster.mockResolvedValue(roster());
    await render(<AddLeader groupId="g1" replacingId={null} />);
    await screen.findByText("Al Dunn");
    mockScreenOptions.headerSearchBarOptions!.onChangeText({ nativeEvent: { text: "zzz" } });
    expect(await screen.findByText("No one matches your search.")).toBeTruthy();
  });
});

describe("Delete account", () => {
  it("shows the web's full review before any button, and deletes nothing until the alert is confirmed", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    const alert = answerAlerts("Cancel");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    expect(await screen.findByText("Delete Ann Lee's account?")).toBeTruthy();
    for (const text of ["What goes", "What stays", "Their profile, photo and sign-in", "1 group with no leader until a church admin adds one"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    await fireEvent.press(screen.getByTestId("delete-member-confirm"));
    expect(alert).toHaveBeenCalledWith(
      "Delete Ann Lee's account?",
      "This permanently deletes them from the church, and you can't undo it.",
      expect.any(Array),
    );
    expect(b.deleteMember).not.toHaveBeenCalled();
  });

  it("deletes once after the alert and returns to Members with the web's notice", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    b.deleteMember.mockResolvedValue({ kind: "deleted", notice: null });
    answerAlerts("Delete account");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    await fireEvent.press(await screen.findByTestId("delete-member-confirm"));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith("/profile/admin/members"));
    expect(b.deleteMember).toHaveBeenCalledTimes(1);
    expect(memberNotice.take()).toEqual({ ok: true, message: "Account deleted." });
  });

  it("never reads photos left behind as a clean delete", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    const notice = "The account is deleted, but 1 photo is still stored and need removing by hand.";
    b.deleteMember.mockResolvedValue({ kind: "deleted", notice });
    answerAlerts("Delete account");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    await fireEvent.press(await screen.findByTestId("delete-member-confirm"));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalled());
    expect(memberNotice.take()).toEqual({ ok: false, message: notice });
  });

  it.each([
    ["a refusal", { kind: "failed" as const, message: "A church needs at least one church admin, so add another before deleting this account." }],
    ["a server error", { kind: "failed" as const, message: "Couldn't delete this account. Try again." }],
  ])("stays on the page with the reason after %s, and sends nothing again", async (_name, result) => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    b.deleteMember.mockResolvedValue(result);
    answerAlerts("Delete account");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    await fireEvent.press(await screen.findByTestId("delete-member-confirm"));
    expect(await screen.findByText(result.message)).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
    expect(b.deleteMember).toHaveBeenCalledTimes(1);
    expect(memberNotice.take()).toBeNull();
  });

  it("lets a failed delete be tried again, only through another tap and alert", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    b.deleteMember
      .mockResolvedValueOnce({ kind: "failed", message: "Couldn't delete this account. Try again." })
      .mockResolvedValueOnce({ kind: "deleted", notice: null });
    const alert = answerAlerts("Delete account");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    await fireEvent.press(await screen.findByTestId("delete-member-confirm"));
    expect(await screen.findByText("Couldn't delete this account. Try again.")).toBeTruthy();
    expect(b.deleteMember).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId("delete-member-confirm"));
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith("/profile/admin/members"));
    expect(alert).toHaveBeenCalledTimes(2);
    expect(b.deleteMember).toHaveBeenCalledTimes(2);
    expect(memberNotice.take()).toEqual({ ok: true, message: "Account deleted." });
  });

  it("treats a delete that threw as a failure, not a success", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    b.deleteMember.mockRejectedValue(new TypeError("Network request failed"));
    answerAlerts("Delete account");
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    await fireEvent.press(await screen.findByTestId("delete-member-confirm"));
    expect(await screen.findByText("Couldn't delete this account. Check your connection and try again.")).toBeTruthy();
    expect(mockDismissTo).not.toHaveBeenCalled();
  });

  it("shows the web's reason and no button for an account that can't be deleted yet", async () => {
    b.memberDeletionReview.mockResolvedValue({
      kind: "refused",
      message: "A church needs at least one church admin, so add another before deleting this account.",
    });
    await render(<DeleteAccountReview memberId="p1" noAccount={false} />);
    expect(await screen.findByTestId("delete-member-refused")).toBeTruthy();
    expect(screen.queryByTestId("delete-member-confirm")).toBeNull();
  });

  it("names a member without an account as Delete member", async () => {
    b.memberDeletionReview.mockResolvedValue({ kind: "review", copy: review() });
    const alert = answerAlerts("Cancel");
    await render(<DeleteAccountReview memberId="p3" noAccount />);
    await fireEvent.press(await screen.findByLabelText("Delete member"));
    expect(alert.mock.calls[0][2]?.map((button) => button.text)).toEqual(["Cancel", "Delete member"]);
  });
});
