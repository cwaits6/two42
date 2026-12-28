import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import NoGroup from "@/app/(member)/no-group";
import type { GroupFinding } from "@/data/groupFinding";
import type { Viewer } from "@/data/types";
import { backend } from "@/services";
import type { DiscoverableGroup } from "@/shared/joining";

import { FindAGroup } from "./FindAGroup";
import { GroupForm } from "./GroupForm";
import { groupNotice } from "./groupNotice";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReloadMemberships = jest.fn();
let mockViewer: Viewer;
const mockFocusEffects = new Set<() => void>();
const focus = () => act(async () => [...mockFocusEffects].forEach((effect) => effect()));

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children: unknown }) => children, {
    Button: ({ children, onPress, disabled }: { children: string; onPress: () => void; disabled?: boolean }) => {
      const { Pressable, Text } = jest.requireActual("react-native");
      return (
        <Pressable accessibilityRole="button" accessibilityLabel={children} disabled={disabled} onPress={onPress}>
          <Text>{children}</Text>
        </Pressable>
      );
    },
  });
  return {
    Redirect: () => null,
    Stack: { Screen: () => null, Toolbar },
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useFocusEffect: (effect: () => void) => {
      const { useEffect } = jest.requireActual("react");
      useEffect(() => {
        mockFocusEffects.add(effect);
        return () => void mockFocusEffects.delete(effect);
      }, [effect]);
    },
  };
});
jest.mock("@/services", () => ({
  backend: { findAGroup: jest.fn(), joinGroup: jest.fn(), addGroup: jest.fn(), requestGroup: jest.fn(), leaderChoices: jest.fn() },
}));
jest.mock("@/auth/signOutHere", () => ({ signOutHere: jest.fn() }));
jest.mock("@/member/MemberContext", () => ({
  useViewer: () => mockViewer,
  useMember: () => ({ viewer: mockViewer, groups: [], reload: mockReloadMemberships }),
}));

const find = jest.mocked(backend.findAGroup);
const join = jest.mocked(backend.joinGroup);

const viewer = (role: Viewer["role"] = "member"): Viewer => ({
  userId: "u1",
  orgId: "o1",
  role,
  setupCompleted: true,
  firstName: "Henry",
  preferredName: null,
  lastName: "Mockingham",
  suffix: null,
  timeZone: "America/Chicago",
  churchName: "Sample Organization",
});

const row = (id: string, name: string, fields: Partial<DiscoverableGroup> = {}): DiscoverableGroup => ({
  id,
  name,
  description: null,
  member_count: 4,
  is_private: false,
  join_policy: "approval",
  viewer_role: null,
  request_status: null,
  color: null,
  ...fields,
});

const finding = (fields: Partial<GroupFinding> = {}): GroupFinding => ({
  discoveryOn: true,
  creation: { kind: "request", label: "Request a group" },
  groups: [
    row("ga", "Group A", { viewer_role: "member" }),
    row("gc", "Group C", { description: "Meets Sunday afternoons." }),
    row("gd", "Group D", { join_policy: "open" }),
    row("ge", "Group E", { is_private: true }),
  ],
  pendingRequests: [],
  ...fields,
});

const addHref = (kind: string) => `/add?mode=${kind}`;
const show = () => render(<FindAGroup addHref={addHref as never} />);

beforeEach(() => {
  jest.clearAllMocks();
  groupNotice.take();
  mockFocusEffects.clear();
  mockViewer = viewer();
  find.mockResolvedValue(finding());
});

describe("Find a group", () => {
  it("lists each group with the member's standing or the button that changes it", async () => {
    await show();
    expect(await screen.findByText("You are a member")).toBeTruthy();
    expect(screen.getByText("4 members · Meets Sunday afternoons.")).toBeTruthy();
    expect(screen.getByLabelText("Request to join, Group C")).toBeTruthy();
    expect(screen.getByLabelText("Join, Group D")).toBeTruthy();
    expect(screen.getByText("Private · invite only")).toBeTruthy();
  });

  it("joins an open group in place and reads the member's groups again, so Switch group lists it", async () => {
    join.mockResolvedValue({ ok: true, outcome: "joined" });
    await show();
    await fireEvent.press(await screen.findByLabelText("Join, Group D"));
    expect(await screen.findByText("You joined Group D.")).toBeTruthy();
    expect(join).toHaveBeenCalledWith("gd");
    expect(mockReloadMemberships).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("files a request and shows it as sent once the list is read again", async () => {
    join.mockResolvedValue({ ok: true, outcome: "requested" });
    await show();
    await screen.findByLabelText("Request to join, Group C");
    find.mockResolvedValue(
      finding({ groups: finding().groups.map((g) => (g.id === "gc" ? { ...g, request_status: "pending" } : g)) }),
    );
    await fireEvent.press(screen.getByLabelText("Request to join, Group C"));
    await waitFor(() => expect(screen.queryByLabelText("Request to join, Group C")).toBeNull());
    expect(screen.getAllByText("Request sent.").length).toBe(1);
    expect(screen.getByText("Request sent")).toBeTruthy();
    expect(mockReloadMemberships).not.toHaveBeenCalled();
  });

  it("shows a joined group as joined, with no Join, even when the list can't be read again", async () => {
    join.mockResolvedValue({ ok: true, outcome: "joined" });
    await show();
    await screen.findByLabelText("Join, Group D");
    find.mockRejectedValue(new Error("offline"));
    await fireEvent.press(screen.getByLabelText("Join, Group D"));
    expect(await screen.findByText("You joined Group D.")).toBeTruthy();
    expect(screen.queryByLabelText("Join, Group D")).toBeNull();
    expect(screen.getAllByText("You are a member")).toHaveLength(2);
  });

  it("says why a join was refused", async () => {
    join.mockResolvedValue({ ok: false, message: "This group isn't open to join." });
    await show();
    await fireEvent.press(await screen.findByLabelText("Join, Group D"));
    expect(await screen.findByText("This group isn't open to join.")).toBeTruthy();
    expect(mockReloadMemberships).not.toHaveBeenCalled();
  });

  it("opens the form the church's setting allows, and lists the member's requests still waiting", async () => {
    find.mockResolvedValue(finding({ pendingRequests: [{ id: "r1", name: "Men's Breakfast" }] }));
    await show();
    expect(await screen.findByText("Waiting for approval: Men's Breakfast")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Request a group"));
    expect(mockPush).toHaveBeenCalledWith("/add?mode=request");
  });

  it("offers no form when only church admins add groups", async () => {
    find.mockResolvedValue(finding({ creation: null }));
    await show();
    await screen.findByText("You are a member");
    expect(screen.queryByTestId("add-or-request-group")).toBeNull();
  });

  it("keeps a request still waiting in view, with no form, after the church stops taking requests", async () => {
    find.mockResolvedValue(finding({ creation: null, pendingRequests: [{ id: "r1", name: "Men's Breakfast" }] }));
    await show();
    expect(await screen.findByText("Waiting for approval: Men's Breakfast")).toBeTruthy();
    expect(screen.queryByTestId("add-or-request-group")).toBeNull();
  });

  it("says so when no group is open to join", async () => {
    find.mockResolvedValue(finding({ groups: [] }));
    await show();
    expect(await screen.findByText("No groups are open to join yet.")).toBeTruthy();
  });

  it("says so when the church lists no groups, and still offers its form", async () => {
    find.mockResolvedValue(finding({ discoveryOn: false, groups: [], creation: { kind: "create", label: "Add a group" } }));
    await show();
    expect(
      await screen.findByText("Sample Organization does not list other groups here. To join one, ask its leader to add you."),
    ).toBeTruthy();
    expect(screen.getByLabelText("Add a group")).toBeTruthy();
  });

  it("shows what the form left and reads the list again when the form closes", async () => {
    await show();
    await screen.findByText("You are a member");
    // The first focus is the screen opening.
    await focus();
    expect(find).toHaveBeenCalledTimes(1);
    groupNotice.leave("Request sent. A church admin will review it.");
    await focus();
    expect(await screen.findByText("Request sent. A church admin will review it.")).toBeTruthy();
    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
  });

  it("reads the list again each time the form closes, a join in between included", async () => {
    join.mockResolvedValue({ ok: true, outcome: "joined" });
    await show();
    await fireEvent.press(await screen.findByLabelText("Join, Group D"));
    await waitFor(() => expect(find).toHaveBeenCalledTimes(2));
    await focus();
    await focus();
    await waitFor(() => expect(find).toHaveBeenCalledTimes(3));
    await focus();
    await waitFor(() => expect(find).toHaveBeenCalledTimes(4));
  });
});

describe("the no-group screen", () => {
  it("opens the app's own Find a group", async () => {
    await render(<NoGroup />);
    await fireEvent.press(screen.getByLabelText("Find a group"));
    expect(mockPush).toHaveBeenCalledWith("/find-a-group");
  });
});

describe("Request a group", () => {
  const request = jest.mocked(backend.requestGroup);

  it("asks for a name before sending anything", async () => {
    await render(<GroupForm kind="request" />);
    await fireEvent.press(screen.getByLabelText("Send request"));
    expect(await screen.findByText("Enter a group name.")).toBeTruthy();
    expect(request).not.toHaveBeenCalled();
  });

  it("sends the trimmed request, then closes and leaves the list its sentence", async () => {
    request.mockResolvedValue({ ok: true, request: { id: "r1", name: "Men's Breakfast" } });
    await render(<GroupForm kind="request" />);
    await fireEvent.changeText(screen.getByTestId("group-name"), "  Men's Breakfast ");
    await fireEvent.changeText(screen.getByTestId("group-meeting"), " ");
    await fireEvent.press(screen.getByLabelText("Send request"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(request).toHaveBeenCalledWith(mockViewer, { name: "Men's Breakfast", description: null });
    expect(groupNotice.take()).toEqual({ text: "Request sent. A church admin will review it.", failed: false });
    expect(screen.queryByText("Leader")).toBeNull();
  });

  it("stays open with the reason when the request is refused", async () => {
    request.mockResolvedValue({ ok: false, message: "You already asked for a group with this name." });
    await render(<GroupForm kind="request" />);
    await fireEvent.changeText(screen.getByTestId("group-name"), "Men's Breakfast");
    await fireEvent.press(screen.getByLabelText("Send request"));
    expect(await screen.findByText("You already asked for a group with this name.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByTestId("group-name"), "Men's Breakfast Club");
    expect(screen.queryByText("You already asked for a group with this name.")).toBeNull();
  });

  it("clears a field's error once that field is edited", async () => {
    await render(<GroupForm kind="request" />);
    await fireEvent.press(screen.getByLabelText("Send request"));
    expect(await screen.findByText("Enter a group name.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("group-meeting"), "Saturdays");
    expect(screen.getByText("Enter a group name.")).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId("group-name"), "Choir");
    expect(screen.queryByText("Enter a group name.")).toBeNull();
  });

  it("holds Cancel while the request is sending, so only one close happens", async () => {
    let finish: (result: { ok: true; request: { id: string; name: string } }) => void = () => undefined;
    request.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await render(<GroupForm kind="request" />);
    await fireEvent.changeText(screen.getByTestId("group-name"), "Choir");
    await fireEvent.press(screen.getByLabelText("Send request"));
    await fireEvent.press(screen.getByLabelText("Cancel"));
    expect(mockBack).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true, request: { id: "r1", name: "Choir" } }));
    expect(mockBack).toHaveBeenCalledTimes(1);
  });
});

describe("Add a group", () => {
  const add = jest.mocked(backend.addGroup);
  const choices = jest.mocked(backend.leaderChoices);

  it("adds the group for a member with no leader to choose, and reads their groups again", async () => {
    add.mockResolvedValue({ ok: true, groupId: "g9", viewerIsLeader: true });
    await render(<GroupForm kind="create" />);
    expect(screen.queryByText("Leader")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("group-name"), "Choir");
    await fireEvent.changeText(screen.getByTestId("group-meeting"), "Sundays, 8:00 am");
    await fireEvent.press(screen.getByLabelText("Add group"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith(mockViewer, { name: "Choir", description: "Sundays, 8:00 am" }, null);
    expect(mockReloadMemberships).toHaveBeenCalledTimes(1);
    expect(groupNotice.take()).toEqual({ text: "Group created.", failed: false });
  });

  it("lets a church admin name another leader, whose group is then not one of their own", async () => {
    mockViewer = viewer("admin");
    choices.mockResolvedValue([
      { id: "u1", name: "Henry Mockingham" },
      { id: "u2", name: "Zoe Dummyfield" },
    ]);
    add.mockResolvedValue({ ok: true, groupId: "g9", viewerIsLeader: false });
    await render(<GroupForm kind="create" />);
    expect(screen.getByTestId("group-leader").props.children).toBe("Henry Mockingham");
    await fireEvent.changeText(await screen.findByLabelText("Search members"), "zoe");
    await fireEvent.press(screen.getByLabelText("Zoe Dummyfield"));
    expect(screen.getByTestId("group-leader").props.children).toBe("Zoe Dummyfield");
    await fireEvent.changeText(screen.getByTestId("group-name"), "Choir");
    await fireEvent.press(screen.getByLabelText("Add group"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(add).toHaveBeenCalledWith(mockViewer, { name: "Choir", description: null }, "u2");
    expect(mockReloadMemberships).not.toHaveBeenCalled();
  });
});
