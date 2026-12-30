import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import type { WriteResult } from "@/data/backend";
import type { GroupPermission } from "@/data/groupPermissions";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { useServingChanges } from "@/member/servingChanges";
import { backend } from "@/services";

import { TeamPermissionsForm } from "./TeamPermissionsForm";
import { teamsPageNotice } from "./teamNotices";

const mockBack = jest.fn();
const mockRedirect = jest.fn();

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href);
    return null;
  },
  useRouter: () => ({ back: mockBack }),
  useLocalSearchParams: () => ({ teamId: "t1" }),
}));
jest.mock("@/services", () => ({ backend: { servingTeamsAdmin: jest.fn(), saveTeamPermissions: jest.fn() } }));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1" } as Viewer;
const leader: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const FAILED = "Couldn't save the permissions. Reload the page and try again.";

const reads = (given: GroupPermission[] | undefined, teams = [{ id: "t1", name: "Events" }]) =>
  b.servingTeamsAdmin.mockResolvedValue({ teams, teamPermissions: given && { t1: given } } as never);
const show = (group = leader) =>
  render(
    <GroupContext.Provider value={{ viewer, group }}>
      <TeamPermissionsForm />
    </GroupContext.Provider>,
  );
const save = () => fireEvent.press(screen.getByTestId("team-permissions-save"));
/** The save's `before` and `after`, as lists. */
const sent = () => {
  const [, , , before, after] = b.saveTeamPermissions.mock.calls.at(-1)!;
  return [[...before], [...after].sort()];
};

beforeEach(() => {
  jest.clearAllMocks();
  teamsPageNotice.take();
  b.saveTeamPermissions.mockResolvedValue({ ok: true });
});

describe("Team permissions", () => {
  it("saves what a leader ticks, by role or one at a time, and tells the Teams page", async () => {
    reads(["calendar"]);
    await show();
    expect(await screen.findByText("Permissions for Events team")).toBeTruthy();
    expect(screen.getByTestId("permission-calendar").props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByTestId("role-Welcomer"));
    await fireEvent.press(screen.getByTestId("permission-calendar"));
    await save();
    expect(b.saveTeamPermissions).toHaveBeenCalledWith(viewer, "g1", "t1", ["calendar"], new Set(["members"]));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(teamsPageNotice.take()).toEqual({ ok: true, message: "Permissions saved." });
  });

  it("can clear every box", async () => {
    reads(["calendar"]);
    await show();
    await fireEvent.press(await screen.findByTestId("permission-calendar"));
    await save();
    expect(sent()).toEqual([["calendar"], []]);
  });

  it("keeps another leader's change when a failed save is tried again on the latest read", async () => {
    reads(["calendar"]);
    b.saveTeamPermissions.mockResolvedValueOnce({ ok: false, message: FAILED });
    await show();
    await fireEvent.press(await screen.findByTestId("permission-members"));
    reads(["calendar", "prayer"]);
    await save();
    expect(await screen.findByText(FAILED)).toBeTruthy();
    expect(teamsPageNotice.take()).toBeNull();
    expect(mockBack).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId("team-permissions-save").props.accessibilityState.disabled).toBe(false));
    await save();
    expect(sent()).toEqual([["calendar", "prayer"], ["calendar", "members", "prayer"]]);
  });

  it("holds Save after a failure until the permissions could be read again", async () => {
    reads(["calendar"]);
    b.saveTeamPermissions.mockResolvedValueOnce({ ok: false, message: FAILED });
    await show();
    await fireEvent.press(await screen.findByTestId("permission-members"));
    reads(undefined);
    await save();
    expect(await screen.findByTestId("team-permissions-reload")).toBeTruthy();
    expect(screen.getByTestId("team-permissions-save").props.accessibilityState.disabled).toBe(true);
    reads(["calendar"]);
    await fireEvent.press(screen.getByTestId("team-permissions-reload"));
    await waitFor(() => expect(screen.queryByTestId("team-permissions-reload")).toBeNull());
    expect(screen.getByTestId("permission-members").props.accessibilityState.checked).toBe(true);
  });

  it("says so when the team is deleted while its page is open", async () => {
    reads([]);
    b.saveTeamPermissions.mockResolvedValueOnce({ ok: false, message: FAILED });
    await show();
    await fireEvent.press(await screen.findByTestId("permission-members"));
    reads([], []);
    await save();
    expect(await screen.findByText("This team was deleted.")).toBeTruthy();
  });

  it("closes no other page when the save finishes after the leader has gone back", async () => {
    let finish: (result: WriteResult) => void = () => {};
    b.saveTeamPermissions.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    reads([]);
    const shown = await show();
    await fireEvent.press(await screen.findByTestId("permission-members"));
    await save();
    await shown.unmount();
    await act(async () => finish({ ok: true }));
    expect(mockBack).not.toHaveBeenCalled();
    expect(teamsPageNotice.take()?.message).toBe("Permissions saved.");
  });

  it("leaves why for the Teams page when the save fails after the leader has gone back", async () => {
    let finish: (result: WriteResult) => void = () => {};
    b.saveTeamPermissions.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    reads([]);
    const shown = await show();
    await fireEvent.press(await screen.findByTestId("permission-members"));
    await save();
    await shown.unmount();
    const changed = jest.fn();
    function Listener() {
      useServingChanges(changed);
      return null;
    }
    await render(<Listener />);
    await act(async () => finish({ ok: false, message: FAILED }));
    expect(teamsPageNotice.take()).toEqual({ ok: false, message: FAILED });
    // Part of it may have landed, so Teams reads what the team gives again.
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("shows no boxes when the permissions couldn't be read", async () => {
    reads(undefined);
    await show();
    expect(await screen.findByText("Couldn’t load team permissions.")).toBeTruthy();
    expect(screen.queryByTestId("permission-members")).toBeNull();
  });

  it.each([["Manage teams", ["teams"]], ["no permission", []]])("sends away someone with %s who opens its link", async (_, permissions) => {
    await show({ ...leader, isLeader: false, permissions: permissions as GroupPermission[] });
    expect(mockRedirect).toHaveBeenCalledWith("/g/g1/group");
    expect(b.servingTeamsAdmin).not.toHaveBeenCalled();
  });
});
