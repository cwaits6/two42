import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { TextInput } from "react-native";

import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { memberAccountNotice } from "@/screens/churchAdmin/memberNotice";
import { memberChangedMessage, rosterChanges } from "@/screens/groupSettings/peopleChanges";
import { backend } from "@/services";
import { INVITE_HAS_ACCOUNT, INVITE_NOT_SENT } from "@/shared/memberAccountResponse";

import { AdminInvite } from "./AdminInvite";
import { AdminLink } from "./AdminLink";
import { GroupInvite } from "./GroupInvite";
import { GroupLink } from "./GroupLink";

const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
let mockGroups: GroupMembership[] = [];
let mockViewer: Viewer;
let mockOptions: { title?: string; gestureEnabled?: boolean } = {};

jest.mock("expo-router", () => {
  const { Text } = jest.requireActual("react-native");
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({ children, onPress, disabled }: { children?: string; onPress?: () => void; disabled?: boolean }) => (
      <Text accessibilityRole="button" accessibilityLabel={children} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
        {children}
      </Text>
    ),
  });
  return {
    Stack: {
      Screen: ({ options }: { options?: typeof mockOptions }) => {
        if (options) mockOptions = options;
        return null;
      },
      Toolbar,
    },
    Redirect: ({ href }: { href: string }) => <Text>{`Redirect to ${href}`}</Text>,
    useRouter: () => ({ back: mockBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("@/config", () => ({ API_URL: "https://two42.io", webUrl: (p: string) => `https://two42.io${p}` }));
jest.mock("@/member/MemberContext", () => ({ useMember: () => ({ groups: mockGroups }), useViewer: () => mockViewer }));
jest.mock("@/services", () => ({
  backend: {
    memberAdmin: jest.fn(),
    directory: jest.fn(),
    convertibleMembers: jest.fn(),
    churchMember: jest.fn(),
    memberGroups: jest.fn(),
    churchAccounts: jest.fn(),
    inviteMember: jest.fn(),
    requestLink: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", role: "member" } as Viewer;
const leader: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const manager: GroupMembership = { ...leader, isLeader: false, permissions: ["members"] };
const dir = (id: string, first_name: string, over: object = {}) => ({ id, first_name, last_name: "Lee", preferred_name: null, suffix: null, email: null, has_login: true, ...over });
const ann = dir("p2", "Ann", { email: "ann@example.test", has_login: false });
const GONE = "This member isn’t in the group, or now has an account.";

const inGroup = (node: React.ReactNode, group: GroupMembership = leader) => {
  mockGroups = [group];
  return render(<GroupContext.Provider value={{ viewer, group }}>{node}</GroupContext.Provider>);
};
const disabled = (testID: string) => screen.getByTestId(testID).props.accessibilityState.disabled;

/** A send that waits until it is answered. */
function pending<T>() {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (answer = resolve));
  return { promise, answer };
}

/** What each member's entry was told, as an entry listens for it. */
let told: { p2: string | null; other: string | null }[] = [];
let stopListening = () => {};
afterEach(() => stopListening());

beforeEach(() => {
  jest.clearAllMocks();
  told = [];
  stopListening = rosterChanges.subscribe(() => told.push({ p2: memberChangedMessage("p2"), other: memberChangedMessage("p9") }));
  mockViewer = { ...viewer, role: "admin" };
  mockParams = { personId: "p2", id: "p2", group: "g1" };
  memberAccountNotice.take("");
  b.memberAdmin.mockResolvedValue({ memberships: [{ id: "m2", profileId: "p2", role: "member" }], labels: [], applied: {}, noAccount: ["p2"] });
  b.directory.mockResolvedValue({ people: [ann, dir("a1", "Dana"), dir("p5", "Dora", { has_login: false })] } as never);
  b.convertibleMembers.mockResolvedValue(["p2"]);
  b.churchMember.mockResolvedValue({ profile: ann, email: "ann@example.test", hasLogin: false, role: "member" } as never);
  b.memberGroups.mockResolvedValue([{ id: "g1", name: "Group A" }]);
  b.churchAccounts.mockResolvedValue([{ id: "a1", name: "Dana Lee" }]);
});

describe("Invite to two42 in a group", () => {
  it("starts from the saved address, sends it, and leaves the notice for the entry", async () => {
    b.inviteMember.mockResolvedValue({ sent: true });
    await inGroup(<GroupInvite />, manager);
    expect((await screen.findByTestId("member-invite-email")).props.value).toBe("ann@example.test");
    expect(screen.getByText("Ann Lee gets an email with a link to set up their account. Their groups, teams and serving dates stay with them.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("member-invite-email"), " ann.new@example.test ");
    await fireEvent.press(screen.getByTestId("member-invite-send"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(b.inviteMember).toHaveBeenCalledWith("g1", "p2", "ann.new@example.test");
    expect(told).toEqual([{ p2: "Invite sent to ann.new@example.test.", other: null }]);
  });

  it("checks the address before sending", async () => {
    await inGroup(<GroupInvite />);
    await fireEvent.changeText(await screen.findByTestId("member-invite-email"), "ann@");
    await fireEvent.press(screen.getByTestId("member-invite-send"));
    expect(screen.getByText("Enter a valid email address.")).toBeTruthy();
    expect(b.inviteMember).not.toHaveBeenCalled();
  });

  it.each([INVITE_HAS_ACCOUNT, INVITE_NOT_SENT])("shows a refusal under the field and stays open: %s", async (error) => {
    b.inviteMember.mockResolvedValue({ sent: false, error, field: "email" });
    await inGroup(<GroupInvite />);
    await fireEvent.press(await screen.findByTestId("member-invite-send"));
    expect(await screen.findByText(error)).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    // The address may be saved although the send failed, so the Directory reads it again.
    expect(told).toEqual([{ p2: null, other: null }]);
    await fireEvent.changeText(screen.getByTestId("member-invite-email"), "other@example.test");
    expect(screen.queryByText(error)).toBeNull();
  });

  it("puts the cursor back in the field for a refused address alone", async () => {
    const focus = jest.mocked((TextInput as unknown as { prototype: { focus: () => void } }).prototype.focus);
    await inGroup(<GroupInvite />);
    await screen.findByTestId("member-invite-send");
    // Answered once the page shows Sending…, as a real answer is: the field is off until then.
    const refuse = async (refusal: { sent: false; error: string; field?: "email" }) => {
      const send = pending<typeof refusal>();
      b.inviteMember.mockReturnValueOnce(send.promise);
      await fireEvent.press(screen.getByTestId("member-invite-send"));
      await act(async () => send.answer(refusal));
      expect(screen.getByText(refusal.error)).toBeTruthy();
    };
    await refuse({ sent: false, error: "Too many invites." });
    expect(focus).not.toHaveBeenCalled();
    await refuse({ sent: false, error: INVITE_HAS_ACCOUNT, field: "email" });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("sends once for two taps, and can't be left while it sends", async () => {
    const send = pending<{ sent: true }>();
    b.inviteMember.mockReturnValue(send.promise);
    await inGroup(<GroupInvite />);
    const button = await screen.findByTestId("member-invite-send");
    expect(mockOptions.gestureEnabled).toBe(true);
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(b.inviteMember).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(mockOptions.gestureEnabled).toBe(false);
    expect(screen.getByLabelText("Cancel").props.accessibilityState.disabled).toBe(true);
    await act(async () => send.answer({ sent: true }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("closes no other page when it was left before the answer came", async () => {
    const send = pending<{ sent: true }>();
    b.inviteMember.mockReturnValue(send.promise);
    const page = await inGroup(<GroupInvite />);
    await fireEvent.press(await screen.findByTestId("member-invite-send"));
    await page.unmount();
    await act(async () => send.answer({ sent: true }));
    expect(mockBack).not.toHaveBeenCalled();
    expect(told).toEqual([{ p2: "Invite sent to ann@example.test.", other: null }]);
    // Not kept for whoever is opened next.
    expect(memberChangedMessage("p2")).toBeNull();
  });

  it("refuses someone still in the group who has an account now", async () => {
    b.memberAdmin.mockResolvedValue({ memberships: [{ id: "m2", profileId: "p2", role: "member" }], labels: [], applied: {}, noAccount: [] });
    await inGroup(<GroupInvite />);
    expect(await screen.findByText(GONE)).toBeTruthy();
    expect(screen.queryByTestId("member-invite-send")).toBeNull();
  });

  it("refuses someone the viewer can't invite, someone gone, and a viewer who can't manage the group", async () => {
    b.convertibleMembers.mockResolvedValue([]);
    const blocked = await inGroup(<GroupInvite />, manager);
    expect(await screen.findByText("Only a church admin can do this for someone in more than one group.")).toBeTruthy();
    await blocked.unmount();
    b.memberAdmin.mockResolvedValue({ memberships: [], labels: [], applied: {}, noAccount: [] });
    const gone = await inGroup(<GroupInvite />);
    expect(await screen.findByText(GONE)).toBeTruthy();
    await gone.unmount();
    await inGroup(<GroupInvite />, { ...leader, isLeader: false });
    expect(screen.getByText("Couldn't open this page. You don't have permission to do that.")).toBeTruthy();
    expect(screen.queryByTestId("member-invite-send")).toBeNull();
  });
});

describe("Link to account in a group", () => {
  it("sends once for two taps, and can't be left while it sends", async () => {
    const send = pending<{ ok: true }>();
    b.requestLink.mockReturnValue(send.promise);
    await inGroup(<GroupLink />);
    await fireEvent.changeText(await screen.findByTestId("link-account-search"), "dana");
    await fireEvent.press(screen.getByText("Dana Lee"));
    expect(mockOptions.gestureEnabled).toBe(true);
    const button = screen.getByTestId("link-account-send");
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(b.requestLink).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Sending…")).toBeTruthy();
    expect(mockOptions.gestureEnabled).toBe(false);
    expect(screen.getByLabelText("Cancel").props.accessibilityState.disabled).toBe(true);
    await act(async () => send.answer({ ok: true }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it("lists nobody until something is typed, then only people with an account", async () => {
    b.requestLink.mockResolvedValue({ ok: true });
    await inGroup(<GroupLink />);
    const search = await screen.findByTestId("link-account-search");
    expect(screen.queryByText("Dana Lee")).toBeNull();
    expect(disabled("link-account-send")).toBe(true);
    await fireEvent.changeText(search, "lee d");
    expect(screen.queryByText("Dora Lee")).toBeNull();
    await fireEvent.press(screen.getByText("Dana Lee"));
    await fireEvent.press(screen.getByTestId("link-account-change"));
    await fireEvent.press(screen.getByText("Dana Lee"));
    await fireEvent.press(screen.getByTestId("link-account-send"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(b.requestLink).toHaveBeenCalledWith("g1", "p2", "a1");
    expect(told).toEqual([{ p2: "Request sent. Dana Lee confirms by email before anything moves.", other: null }]);
  });

  it("shows eight matches, then more, and says when there are none", async () => {
    b.directory.mockResolvedValue({ people: [ann, ...Array.from({ length: 10 }, (_, i) => dir(`a${i}`, `Sam${i}`))] } as never);
    await inGroup(<GroupLink />);
    await fireEvent.changeText(await screen.findByTestId("link-account-search"), "sam");
    expect(screen.getAllByText(/^Sam/)).toHaveLength(8);
    expect(screen.getByText("Keep typing to narrow the list.")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("link-account-more"));
    expect(screen.getAllByText(/^Sam/)).toHaveLength(10);
    expect(screen.queryByTestId("link-account-more")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("link-account-search"), "nobody");
    expect(screen.getByText("No account matches that name.")).toBeTruthy();
  });

  it("shows a failed send and keeps the account chosen", async () => {
    b.requestLink.mockRejectedValue(new Error("boom"));
    await inGroup(<GroupLink />);
    await fireEvent.changeText(await screen.findByTestId("link-account-search"), "dana");
    await fireEvent.press(screen.getByText("Dana Lee"));
    await fireEvent.press(screen.getByTestId("link-account-send"));
    expect(await screen.findByText("Couldn't send the request. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByText("Dana Lee")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("is a leader's alone", async () => {
    await inGroup(<GroupLink />, manager);
    expect(screen.getByText("Couldn't open this page. You don't have permission to do that.")).toBeTruthy();
    expect(b.directory).not.toHaveBeenCalled();
  });

  it("shows a failed read rather than an empty search", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    b.directory.mockRejectedValue(new Error("boom"));
    await inGroup(<GroupLink />);
    expect(await screen.findByText("Couldn’t load this member.")).toBeTruthy();
    expect(screen.queryByTestId("link-account-search")).toBeNull();
  });
});

describe("a church admin's forms", () => {
  it("send for the group chosen and leave the notice for that member's page", async () => {
    b.memberGroups.mockResolvedValue([{ id: "g1", name: "Group A" }, { id: "g2", name: "Group B" }]);
    mockParams = { id: "p2", group: "g2" };
    b.inviteMember.mockResolvedValue({ sent: true });
    b.requestLink.mockResolvedValue({ ok: true });
    const invite = await render(<AdminInvite />);
    await fireEvent.press(await screen.findByTestId("member-invite-send"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(b.inviteMember).toHaveBeenCalledWith("g2", "p2", "ann@example.test");
    expect(b.churchAccounts).not.toHaveBeenCalled();
    expect(memberAccountNotice.take("p2")).toBe("Invite sent to ann@example.test.");
    await invite.unmount();
    await render(<AdminLink />);
    await fireEvent.changeText(await screen.findByTestId("link-account-search"), "dana");
    await fireEvent.press(screen.getByText("Dana Lee"));
    await fireEvent.press(screen.getByTestId("link-account-send"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(2));
    expect(b.requestLink).toHaveBeenCalledWith("g2", "p2", "a1");
    expect(memberAccountNotice.take("p2")).toBe("Request sent. Dana Lee confirms by email before anything moves.");
  });

  it("leave no notice for another member's page", async () => {
    b.inviteMember.mockResolvedValue({ sent: true });
    await render(<AdminInvite />);
    await fireEvent.press(await screen.findByTestId("member-invite-send"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(memberAccountNotice.take("another")).toBeNull();
  });

  it("don't open for a member who has an account now", async () => {
    b.churchMember.mockResolvedValue({ profile: ann, email: "ann@example.test", hasLogin: true, role: "member" } as never);
    await render(<AdminInvite />);
    expect(await screen.findByText("This member already has an account.")).toBeTruthy();
    expect(screen.queryByTestId("member-invite-send")).toBeNull();
  });

  it("redirect anyone else and read nothing", async () => {
    mockViewer = viewer;
    await render(<AdminLink />);
    expect(screen.getByText("Redirect to /profile")).toBeTruthy();
    expect(b.churchAccounts).not.toHaveBeenCalled();
  });

  it("show a failed account read with Try again", async () => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    b.churchAccounts.mockRejectedValueOnce(new Error("boom"));
    await render(<AdminLink />);
    await fireEvent.press(await screen.findByLabelText("Try again"));
    expect(await screen.findByTestId("link-account-search")).toBeTruthy();
  });

  it("say when the member has left the group", async () => {
    b.memberGroups.mockResolvedValue([]);
    await render(<AdminInvite />);
    expect(await screen.findByText("This member isn’t in the group anymore.")).toBeTruthy();
  });
});
