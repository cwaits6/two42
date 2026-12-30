import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ActionSheetIOS, Alert } from "react-native";

import type { ServingTeamRead, ServingTeamRow, ServingTeamsAdminRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { backend } from "@/services";
import { failureMessage } from "@/shared/errorCopy";

import { EmailTeamForm } from "./EmailTeamForm";
import { RosterAdd } from "./RosterAdd";
import { ServingStatsScreen } from "./ServingStatsScreen";
import { TeamForm } from "./TeamForm";
import { teamPageNotice, teamsPageNotice } from "./teamNotices";
import { TeamsAdmin } from "./TeamsAdmin";
import { TeamSettingsForm } from "./TeamSettingsForm";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};

jest.mock("expo-router", () => {
  const Toolbar = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Button: ({
      children,
      onPress,
      accessibilityLabel,
      disabled,
    }: {
      children?: string;
      onPress?: () => void;
      accessibilityLabel?: string;
      disabled?: boolean;
    }) => {
      const { Text } = jest.requireActual("react-native");
      return (
        <Text accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? children} accessibilityState={{ disabled: !!disabled }} onPress={disabled ? undefined : onPress}>
          {children ?? accessibilityLabel}
        </Text>
      );
    },
  });
  return {
    Stack: { Screen: () => null, Toolbar },
    Redirect: () => null,
    useRouter: () => ({ push: mockPush, back: mockBack }),
    useLocalSearchParams: () => mockParams,
    useFocusEffect: () => {},
    useIsFocused: () => true,
  };
});
jest.mock("@expo/ui/swift-ui", () => ({ Host: ({ children }: { children: unknown }) => children, ColorPicker: () => null }));
jest.mock("@expo/ui/community/datetime-picker", () => () => null);
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("@/services", () => ({
  backend: {
    servingTeamsAdmin: jest.fn(),
    servingTeamRoster: jest.fn(),
    servingSetMember: jest.fn(),
    servingSaveTeam: jest.fn(),
    servingDeleteTeam: jest.fn(),
    servingMoveTeam: jest.fn(),
    servingSaveLinkMode: jest.fn(),
    servingTeamSettings: jest.fn(),
    servingSaveSettings: jest.fn(),
    servingTeamChat: jest.fn(),
    servingSetTeamChat: jest.fn(),
    servingTeamRequestsOpen: jest.fn(),
    servingSetTeamRequests: jest.fn(),
    servingPrayerTeam: jest.fn(),
    servingPermissionTeams: jest.fn(),
    messagesEnabled: jest.fn(),
    servingTeam: jest.fn(),
    servingEmailReach: jest.fn(),
    servingEmailTeam: jest.fn(),
    servingStats: jest.fn(),
  },
}));

const b = jest.mocked(backend);
const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const leader: GroupMembership = { groupId: "g1", name: "Group A", isLeader: true, permissions: [], color: "#B85C38" };
const teamsManager: GroupMembership = { ...leader, isLeader: false, permissions: ["teams"] };

function withGroup(node: React.ReactNode, group: GroupMembership = leader) {
  return render(<GroupContext.Provider value={{ viewer, group }}>{node}</GroupContext.Provider>);
}

const team = (id: string, name: string, order: number, over: Partial<ServingTeamRow> = {}): ServingTeamRow => ({
  id,
  name,
  description: null,
  color: null,
  icon: "users",
  is_serving_role: true,
  join_requests_open: false,
  display_order: order,
  ...over,
});

const admin = (over: Partial<ServingTeamsAdminRead> = {}): ServingTeamsAdminRead => ({
  teams: [team("t1", "Serving Team", 0, { description: "Signs up to serve on Sundays" }), team("t2", "Prayer", 1, { is_serving_role: false })],
  counts: { t1: 3 },
  settings: {},
  prayerTeamId: "t2",
  ledTeamIds: [],
  permissionTeamIds: [],
  teamPermissions: {},
  linkMode: "signed",
  ...over,
});

const confirm = (button: string) => {
  const [, , buttons] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
  return act(async () => {
    await buttons!.find((x) => x.text === button)!.onPress!();
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  teamPageNotice.take();
  teamsPageNotice.take();
  b.messagesEnabled.mockResolvedValue(false);
  b.servingTeamRequestsOpen.mockResolvedValue(false);
  b.servingSetTeamRequests.mockResolvedValue({ ok: true, message: "" });
  b.servingPrayerTeam.mockResolvedValue(null);
  b.servingPermissionTeams.mockResolvedValue([]);
});

const HELP = "Members of the group who aren't on this team can ask to join it.";
const PLAIN_HELP = `${HELP} Requests wait on the team's page until someone approves or declines them.`;
const PRAYER_HELP = `${HELP} Only a leader or the team's lead can approve.`;
const PERMISSION_HELP = `${HELP} Only a leader can approve.`;

describe("Teams", () => {
  it("lists each team with its badges and members, in the web's words", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamsAdmin />);
    expect(await screen.findByText("Greeters, setup and other serving teams in Group A.")).toBeTruthy();
    expect(screen.getByText("Serving role")).toBeTruthy();
    expect(screen.getByText("Prayer team")).toBeTruthy();
    expect(screen.getByText("3 members")).toBeTruthy();
    expect(screen.getByText("0 members")).toBeTruthy();
    expect(screen.getByText("Serving emails")).toBeTruthy();
  });

  it("shows what a form left when its save ended after this page was back in view", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamsAdmin />);
    await screen.findByText("Serving role");
    const message = "Couldn't save the permissions. Reload the page and try again.";
    teamsPageNotice.leave({ ok: false, message });
    await act(async () => publishServingChange());
    expect(await screen.findByText(message)).toBeTruthy();
    expect(b.servingTeamsAdmin).toHaveBeenCalledTimes(2);
  });

  it("says there are no teams yet and offers Add team", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin({ teams: [], counts: {} }));
    await withGroup(<TeamsAdmin />);
    expect(await screen.findByText("No teams yet.")).toBeTruthy();
    await fireEvent.press(screen.getAllByText("Add team").at(-1)!);
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/team-edit");
  });

  it("opens a team's members beside the list, and its menu with Team settings only for a serving role and no Move up for the first", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: [], coupleHouseholds: [], hiddenCount: 0 });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    await withGroup(<TeamsAdmin />);
    await fireEvent.press(await screen.findByTestId("teams-team-t1"));
    expect(await screen.findByText("No one is on this team yet. Use Add person to build the roster.")).toBeTruthy();
    expect(b.servingTeamRoster).toHaveBeenCalledWith(viewer, leader, "t1");
    await fireEvent.press(screen.getByLabelText("Actions for Serving Team"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Members", "Team settings", "Team permissions", "Edit", "Move down", "Cancel"]);
    await fireEvent.press(screen.getByLabelText("Actions for Prayer"));
    expect(sheet.mock.calls[1][0].options).toEqual(["Members", "Team permissions", "Edit", "Move up", "Cancel"]);
    sheet.mockRestore();
  });

  it("gives only a leader Team permissions, and shows everyone what a team gives in the list's order", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin({ permissionTeamIds: ["t1", "t2"], teamPermissions: { t1: ["announcements", "calendar"] } }));
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(2));
    const shown = await withGroup(<TeamsAdmin />);
    expect(await screen.findByText("Members get: Calendar, Announcements")).toBeTruthy();
    expect(screen.getAllByText(/^Members get/)).toHaveLength(1);
    expect(screen.getByTestId("teams-team-t1").props.accessibilityLabel).toContain("3 members, Members get: Calendar, Announcements");
    await fireEvent.press(screen.getByLabelText("Actions for Serving Team"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/g/g1/group/settings/team-permissions", params: { teamId: "t1" } });
    await shown.unmount();

    sheet.mockClear();
    sheet.mockImplementation(() => {});
    await withGroup(<TeamsAdmin />, teamsManager);
    expect(await screen.findByText("Members get: Calendar, Announcements")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Actions for Serving Team"));
    expect(sheet.mock.calls[0][0].options).not.toContain("Team permissions");
    sheet.mockRestore();
  });

  it("offers no Team permissions, and says why, when they couldn't be read", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin({ permissionTeamIds: undefined, teamPermissions: undefined }));
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    await withGroup(<TeamsAdmin />);
    expect(await screen.findByText(failureMessage("load team permissions"))).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Actions for Serving Team"));
    expect(sheet.mock.calls[0][0].options).not.toContain("Team permissions");
    sheet.mockRestore();
  });

  it("moves a team down by swapping it with the next", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingMoveTeam.mockResolvedValue({ ok: true, message: "" });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(4));
    await withGroup(<TeamsAdmin />);
    await fireEvent.press(await screen.findByLabelText("Actions for Serving Team"));
    await waitFor(() => expect(b.servingMoveTeam).toHaveBeenCalled());
    const [, moved, other] = b.servingMoveTeam.mock.calls[0];
    expect([moved.id, other.id]).toEqual(["t1", "t2"]);
    sheet.mockRestore();
  });

  it("gives Manage teams no Serving emails, which only leaders change", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamsAdmin />, teamsManager);
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.queryByText("Serving emails")).toBeNull();
    expect(screen.getByText("Who has served")).toBeTruthy();
  });

  it("saves the serving email setting once it changes", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingSaveLinkMode.mockResolvedValue({ ok: true, message: "Email setting saved." });
    await withGroup(<TeamsAdmin />);
    const save = await screen.findByTestId("teams-link-mode-save");
    expect(save.props.accessibilityState.disabled).toBe(true);
    await fireEvent(screen.getByLabelText("Let people respond from the email without signing in"), "valueChange", false);
    await fireEvent.press(screen.getByTestId("teams-link-mode-save"));
    expect(b.servingSaveLinkMode).toHaveBeenCalledWith(viewer, "g1", "login");
    expect(await screen.findByText("Email setting saved.")).toBeTruthy();
  });
});

describe("Add team and Edit team", () => {
  it("needs a name before it adds", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamForm />);
    await fireEvent.press(await screen.findByLabelText("Add"));
    expect(await screen.findByText("Team name is required.")).toBeTruthy();
    expect(b.servingSaveTeam).not.toHaveBeenCalled();
  });

  it("adds a team after the others and leaves the answer for Teams", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingSaveTeam.mockResolvedValue({ ok: true, message: "Team added." });
    await withGroup(<TeamForm />);
    await fireEvent.changeText(await screen.findByTestId("team-name"), "Greeters");
    await fireEvent.press(screen.getByTestId("team-icon-coffee"));
    await fireEvent(screen.getByLabelText("Serving role"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Add"));
    expect(b.servingSaveTeam).toHaveBeenCalledWith(
      "g1",
      null,
      { name: "Greeters", description: "", color: "#B85C38", icon: "coffee", is_serving_role: true },
      2,
    );
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(teamsPageNotice.take()).toEqual({ ok: true, message: "Team added." });
  });

  it.each([
    [{ t1: 3 }, "3 members will be taken off this team."],
    [{ t1: 1 }, "1 member will be taken off this team."],
    [{}, "No one is on this team yet."],
  ])("confirms Delete team in the web's words (%j)", async (counts, message) => {
    mockParams = { teamId: "t1" };
    b.servingTeamsAdmin.mockResolvedValue(admin({ counts }));
    b.servingDeleteTeam.mockResolvedValue({ ok: true, message: "Team deleted." });
    await withGroup(<TeamForm />);
    await fireEvent.press(await screen.findByTestId("team-delete"));
    const [title, body] = jest.mocked(Alert.alert).mock.calls.at(-1)!;
    expect([title, body]).toEqual(["Delete Serving Team?", message]);
    await confirm("Delete team");
    expect(b.servingDeleteTeam).toHaveBeenCalledWith("g1", "t1");
  });

  it("offers no People can ask to join switch on a team not added yet", async () => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamForm />);
    expect(await screen.findByTestId("team-name")).toBeTruthy();
    expect(screen.queryByLabelText("People can ask to join")).toBeNull();
  });

  it.each([
    ["an ordinary team", "t1", {}, PLAIN_HELP],
    ["the prayer team", "t2", {}, PRAYER_HELP],
    ["a team that gives permissions", "t1", { permissionTeamIds: ["t1"] }, PERMISSION_HELP],
    ["a team whose prayer setting couldn't be read", "t1", { prayerTeamId: undefined }, PRAYER_HELP],
    ["a team whose permissions couldn't be read", "t1", { permissionTeamIds: undefined }, PERMISSION_HELP],
  ])("shows People can ask to join in Edit team, off, with the help for %s", async (_name, teamId, over, help) => {
    mockParams = { teamId };
    b.servingTeamsAdmin.mockResolvedValue(admin(over));
    await withGroup(<TeamForm />);
    expect((await screen.findByLabelText("People can ask to join")).props.value).toBe(false);
    expect(screen.getByText(help)).toBeTruthy();
  });

  it("saves People can ask to join through its own write after the team saves, and only when it changed", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamsAdmin.mockResolvedValue(admin({ teams: [team("t1", "Serving Team", 0, { join_requests_open: true })] }));
    b.servingSaveTeam.mockResolvedValue({ ok: true, message: "Team updated." });
    await withGroup(<TeamForm />);
    const requests = await screen.findByLabelText("People can ask to join");
    expect(requests.props.value).toBe(true);
    await fireEvent.changeText(screen.getByTestId("team-name"), "Greeters");
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(b.servingSetTeamRequests).not.toHaveBeenCalled();
    expect(b.servingSaveTeam.mock.calls[0][2]).not.toHaveProperty("join_requests_open");

    await fireEvent(screen.getByLabelText("People can ask to join"), "valueChange", false);
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(b.servingSetTeamRequests).toHaveBeenCalledWith("t1", false));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(2));
  });

  it("says People can ask to join couldn't be changed, and stays, when that write is refused", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingSaveTeam.mockResolvedValue({ ok: true, message: "Team updated." });
    b.servingSetTeamRequests.mockResolvedValue({ ok: false, message: "Couldn't change People can ask to join. Try again." });
    await withGroup(<TeamForm />);
    await fireEvent(await screen.findByLabelText("People can ask to join"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("The other settings were saved. Couldn't change People can ask to join. Try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByLabelText("People can ask to join").props.value).toBe(true);
  });

  it("gives Manage teams no Delete team on the prayer team", async () => {
    mockParams = { teamId: "t2" };
    b.servingTeamsAdmin.mockResolvedValue(admin());
    await withGroup(<TeamForm />, teamsManager);
    expect(await screen.findByTestId("team-name")).toBeTruthy();
    expect(screen.queryByTestId("team-delete")).toBeNull();
  });
});

describe("a member without Manage teams", () => {
  const member: GroupMembership = { ...leader, isLeader: false, permissions: [] };

  it.each([
    ["Edit team", <TeamForm key="form" />],
    ["Who has served", <ServingStatsScreen key="stats" />],
  ])("is sent away from %s", async (_name, element) => {
    b.servingTeamsAdmin.mockResolvedValue(admin());
    b.servingStats.mockResolvedValue({ teams: [], rows: [] });
    await withGroup(element, member);
    expect(screen.queryByTestId("team-name")).toBeNull();
    expect(screen.queryByText(/How often each member has served/)).toBeNull();
  });
});

describe("Team settings", () => {
  it("saves the web's row and leaves the answer for the team's page", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
    await withGroup(<TeamSettingsForm />);
    await fireEvent(await screen.findByLabelText("People can sign up"), "valueChange", true);
    await fireEvent.press(screen.getByTestId("team-settings-day-0"));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(b.servingSaveSettings).toHaveBeenCalledWith(viewer, "t1", {
      enabled: true,
      reminder_days: [0, 4, 5],
      schedule: "rolling",
      window_weeks: 8,
      date_from: null,
      date_to: null,
      extra_weeks: 0,
      send_hour: null,
    });
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(teamPageNotice.take()).toEqual({ ok: true, message: "Team settings saved." });
  });

  it("refuses weeks outside the web's range", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    await withGroup(<TeamSettingsForm />);
    await fireEvent.changeText(await screen.findByTestId("team-settings-weeks"), "30");
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("Enter a whole number from 1 to 26.")).toBeTruthy();
    expect(b.servingSaveSettings).not.toHaveBeenCalled();
  });

  it("shows no Team chat switch while the church has Messages off, and never reads or changes the team's chat", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
    await withGroup(<TeamSettingsForm />);
    await screen.findByLabelText("People can sign up");
    expect(screen.queryByLabelText("Team chat")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(b.servingTeamChat).not.toHaveBeenCalled();
    expect(b.servingSetTeamChat).not.toHaveBeenCalled();
  });

  it("keeps the rest of Team settings when the team's chat couldn't be read", async () => {
    mockParams = { teamId: "t1" };
    b.messagesEnabled.mockResolvedValue(true);
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingTeamChat.mockRejectedValue(new Error("offline"));
    await withGroup(<TeamSettingsForm />);
    await screen.findByLabelText("People can sign up");
    expect(screen.queryByLabelText("Team chat")).toBeNull();
  });

  it.each([
    ["an ordinary team", null, [] as string[] | Error, PLAIN_HELP],
    ["the prayer team", "t1", [], PRAYER_HELP],
    ["a team that gives permissions", null, ["t1"], PERMISSION_HELP],
    ["a team whose permissions couldn't be read", null, new Error("offline"), PERMISSION_HELP],
  ])("shows People can ask to join as the team has it, with the help for %s", async (_name, prayerTeamId, permissionTeamIds, help) => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingTeamRequestsOpen.mockResolvedValue(true);
    b.servingPrayerTeam.mockResolvedValue(prayerTeamId);
    if (permissionTeamIds instanceof Error) b.servingPermissionTeams.mockRejectedValue(permissionTeamIds);
    else b.servingPermissionTeams.mockResolvedValue(permissionTeamIds);
    await withGroup(<TeamSettingsForm />);
    expect((await screen.findByLabelText("People can ask to join")).props.value).toBe(true);
    expect(screen.getByText(help)).toBeTruthy();
  });

  it("keeps the rest of Team settings, without the switch, when People can ask to join couldn't be read", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingTeamRequestsOpen.mockRejectedValue(new Error("offline"));
    await withGroup(<TeamSettingsForm />);
    await screen.findByLabelText("People can sign up");
    expect(screen.queryByLabelText("People can ask to join")).toBeNull();
  });

  it("changes People can ask to join after the other settings save, and leaves it alone when it wasn't changed", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
    await withGroup(<TeamSettingsForm />);
    await fireEvent(await screen.findByLabelText("People can sign up"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(b.servingSetTeamRequests).not.toHaveBeenCalled();

    await fireEvent(screen.getByLabelText("People can ask to join"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(b.servingSetTeamRequests).toHaveBeenCalledWith("t1", true));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(2));
  });

  it("leaves People can ask to join alone when the other settings didn't save", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: false, message: "Couldn't save the team settings. Try again." });
    await withGroup(<TeamSettingsForm />);
    await fireEvent(await screen.findByLabelText("People can ask to join"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("Couldn't save the team settings. Try again.")).toBeTruthy();
    expect(b.servingSetTeamRequests).not.toHaveBeenCalled();
  });

  it("keeps the switch on when the server stored it and only the answer was lost", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
    b.servingSetTeamRequests.mockRejectedValue(new Error("offline"));
    await withGroup(<TeamSettingsForm />);
    const requests = await screen.findByLabelText("People can ask to join");
    b.servingTeamRequestsOpen.mockResolvedValue(true);
    await fireEvent(requests, "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText("People can ask to join").props.value).toBe(true);
  });

  it.each([
    ["refused", () => b.servingSetTeamRequests.mockResolvedValue({ ok: false, message: "Couldn't change People can ask to join. Try again." })],
    ["unanswered", () => b.servingSetTeamRequests.mockRejectedValue(new Error("offline"))],
  ])("says the other settings were saved and puts the switch back when the People can ask to join change is %s", async (_, fail) => {
    mockParams = { teamId: "t1" };
    b.servingTeamSettings.mockResolvedValue(null);
    b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
    fail();
    await withGroup(<TeamSettingsForm />);
    await fireEvent(await screen.findByLabelText("People can ask to join"), "valueChange", true);
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(await screen.findByText("The other settings were saved. Couldn't change People can ask to join. Try again.")).toBeTruthy();
    expect(screen.getByLabelText("People can ask to join").props.value).toBe(false);
    expect(mockBack).not.toHaveBeenCalled();
  });

  describe("with Messages on", () => {
    beforeEach(() => {
      mockParams = { teamId: "t1" };
      b.messagesEnabled.mockResolvedValue(true);
      b.servingTeamSettings.mockResolvedValue(null);
      b.servingTeamChat.mockResolvedValue(true);
      b.servingSaveSettings.mockResolvedValue({ ok: true, message: "Team settings saved." });
      b.servingSetTeamChat.mockResolvedValue({ ok: true, message: "" });
    });

    it("shows the Team chat switch as the team has it and leaves it alone when it wasn't changed", async () => {
      await withGroup(<TeamSettingsForm />);
      expect((await screen.findByLabelText("Team chat")).props.value).toBe(true);
      expect(screen.getByText(/^Gives everyone on the team one chat in the two42 app\. .* New members see messages from when they joined\.$/)).toBeTruthy();
      await fireEvent(screen.getByLabelText("People can sign up"), "valueChange", true);
      await fireEvent.press(screen.getByLabelText("Save"));
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(b.servingSaveSettings).toHaveBeenCalled();
      expect(b.servingSetTeamChat).not.toHaveBeenCalled();
    });

    it("changes Team chat after the other settings save", async () => {
      await withGroup(<TeamSettingsForm />);
      await fireEvent(await screen.findByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(b.servingSetTeamChat).toHaveBeenCalledWith("t1", false);
      expect(b.servingSaveSettings.mock.invocationCallOrder[0]).toBeLessThan(b.servingSetTeamChat.mock.invocationCallOrder[0]);
      expect(teamPageNotice.take()).toEqual({ ok: true, message: "Team settings saved." });
    });

    it("leaves Team chat alone when the other settings didn't save", async () => {
      b.servingSaveSettings.mockResolvedValue({ ok: false, message: "Couldn't save the team settings. Try again." });
      await withGroup(<TeamSettingsForm />);
      await fireEvent(await screen.findByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(await screen.findByText("Couldn't save the team settings. Try again.")).toBeTruthy();
      expect(b.servingSetTeamChat).not.toHaveBeenCalled();
      expect(screen.getByLabelText("Team chat").props.value).toBe(false);
    });

    it.each([
      ["refused", () => b.servingSetTeamChat.mockResolvedValue({ ok: false, message: "Couldn’t change Team chat. Try again." })],
      ["unanswered", () => b.servingSetTeamChat.mockRejectedValue(new Error("offline"))],
    ])("says the other settings were saved and puts the switch back when the chat change is %s", async (_, fail) => {
      fail();
      await withGroup(<TeamSettingsForm />);
      await fireEvent(await screen.findByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(await screen.findByText("The other settings were saved. Couldn’t change Team chat. Try again.")).toBeTruthy();
      expect(screen.getByLabelText("Team chat").props.value).toBe(true);
      expect(mockBack).not.toHaveBeenCalled();
      expect(teamPageNotice.take()).toEqual({ ok: true, message: "Team settings saved." });
    });

    it("closes as saved when the chat change went unanswered and the server has it", async () => {
      b.servingSetTeamChat.mockRejectedValue(new Error("offline"));
      b.servingTeamChat.mockResolvedValueOnce(true).mockResolvedValue(false);
      await withGroup(<TeamSettingsForm />);
      await fireEvent(await screen.findByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(screen.queryByText("The other settings were saved. Couldn’t change Team chat. Try again.")).toBeNull();
    });

    it("keeps the weeks it just saved when a later save switches to Set dates", async () => {
      b.servingSetTeamChat.mockResolvedValueOnce({ ok: false, message: "Couldn’t change Team chat. Try again." });
      b.servingTeamChat.mockResolvedValueOnce(true).mockResolvedValue(true);
      await withGroup(<TeamSettingsForm />);
      await fireEvent.changeText(await screen.findByTestId("team-settings-weeks"), "6");
      await fireEvent(screen.getByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(await screen.findByText("The other settings were saved. Couldn’t change Team chat. Try again.")).toBeTruthy();

      await fireEvent.press(screen.getByText("Set dates"));
      await fireEvent.press(screen.getByLabelText("Save"));
      await waitFor(() => expect(b.servingSaveSettings).toHaveBeenCalledTimes(2));
      expect(b.servingSaveSettings.mock.calls[1][2]).toMatchObject({ schedule: "set", window_weeks: 6 });
    });

    it("writes the switch as it stands at the next save when the server couldn't be asked which value it has", async () => {
      b.servingSetTeamChat.mockRejectedValueOnce(new Error("offline"));
      b.servingTeamChat.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("offline"));
      await withGroup(<TeamSettingsForm />);
      await fireEvent(await screen.findByLabelText("Team chat"), "valueChange", false);
      await fireEvent.press(screen.getByLabelText("Save"));
      expect(await screen.findByText("The other settings were saved. Couldn’t change Team chat. Try again.")).toBeTruthy();
      expect(screen.getByLabelText("Team chat").props.value).toBe(true);

      await fireEvent.press(screen.getByLabelText("Save"));
      await waitFor(() => expect(mockBack).toHaveBeenCalled());
      expect(b.servingSetTeamChat).toHaveBeenLastCalledWith("t1", true);
    });
  });
});

describe("Ask the team", () => {
  const read = (signups: ServingTeamRead["signups"] = []): ServingTeamRead => ({
    today: "2026-11-04",
    team: { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true, join_requests_open: false },
    access: { team_id: "t1", signups_on: true, sees_dates: true, can_answer: true, on_team: true, request_asked_at: null, can_open: true },
    settings: { enabled: true, schedule: "rolling", window_weeks: 2, date_from: null, date_to: null, extra_weeks: 0 },
    membership: { is_leader: true },
    dates: ["2026-11-08", "2026-11-15"],
    signups,
    past: [],
    self: { family_id: null, relationship: null },
    spouse: null,
  });

  it("lists the open dates, names the reach and sends through the web app", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeam.mockResolvedValue(read([{ id: "s1", service_date: "2026-11-08", created_by: "x", attendees: [] }]));
    b.servingEmailReach.mockResolvedValue(4);
    b.servingEmailTeam.mockResolvedValue({ ok: true, message: "Sent to 4 team members." });
    await withGroup(<EmailTeamForm />);
    expect(
      await screen.findByText("Everyone on the team (4 members) will get the open dates below, on their phone or by email."),
    ).toBeTruthy();
    expect(screen.getByText("• Sun, Nov 15")).toBeTruthy();
    expect(screen.queryByText("• Sun, Nov 8")).toBeNull();
    await fireEvent.changeText(screen.getByTestId("email-team-note"), "Thanks!");
    await fireEvent.press(screen.getByLabelText("Send to 4 members"));
    expect(b.servingEmailTeam).toHaveBeenCalledWith("t1", "Thanks!");
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(teamPageNotice.take()).toEqual({ ok: true, message: "Sent to 4 team members." });
  });

  it("can't send when no one on the team can be reached", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeam.mockResolvedValue(read());
    b.servingEmailReach.mockResolvedValue(0);
    await withGroup(<EmailTeamForm />);
    expect(await screen.findByText("No one on this team can be reached by phone or email yet. Add people under Team members on the team’s page first.")).toBeTruthy();
    expect(screen.getByLabelText("Send to 0 members").props.accessibilityState).toEqual({ disabled: true });
  });

  it("names no number when the reach can't be read, and keeps the form open on a refusal", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeam.mockResolvedValue(read());
    b.servingEmailReach.mockResolvedValue(null);
    b.servingEmailTeam.mockResolvedValue({ ok: false, message: "Couldn't ask the team. Wait a minute, then try again." });
    await withGroup(<EmailTeamForm />);
    await fireEvent.press(await screen.findByLabelText("Send"));
    expect(await screen.findByText("Couldn't ask the team. Wait a minute, then try again.")).toBeTruthy();
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("keeps the note in the form when the send fails for everyone", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeam.mockResolvedValue(read());
    b.servingEmailReach.mockResolvedValue(2);
    b.servingEmailTeam.mockResolvedValue({ ok: false, message: "Couldn't ask the team. Try again." });
    await withGroup(<EmailTeamForm />);
    await fireEvent.changeText(await screen.findByTestId("email-team-note"), "Please help");
    await fireEvent.press(screen.getByLabelText("Send to 2 members"));
    expect(await screen.findByText("Couldn't ask the team. Try again.")).toBeTruthy();
    expect(screen.getByTestId("email-team-note").props.value).toBe("Please help");
    expect(mockBack).not.toHaveBeenCalled();
  });

  it("closes with only the unconfirmed result when nobody could be confirmed, and says where the note shows", async () => {
    mockParams = { teamId: "t1" };
    b.servingTeam.mockResolvedValue(read());
    b.servingEmailReach.mockResolvedValue(2);
    const unconfirmed = { ok: true, message: "We couldn't confirm that anyone got it. Let them know the open dates." };
    b.servingEmailTeam.mockResolvedValue(unconfirmed);
    await withGroup(<EmailTeamForm />);
    expect(await screen.findByText("The whole note shows on the team’s page until these dates pass or you send a newer one.")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Send to 2 members"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(teamPageNotice.take()).toEqual(unconfirmed);
  });
});

describe("Add person", () => {
  const person = (id: string, first: string, over = {}) => ({
    id,
    first_name: first,
    last_name: "Sampleton",
    preferred_name: null,
    suffix: null,
    avatar_url: null,
    family_id: "f1",
    relationship: "primary",
    has_login: true,
    ...over,
  });

  it("asks about the spouse on the team page, and adds both", async () => {
    mockParams = { teamId: "t1", name: "Serving Team", ask: "1" };
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: [person("p1", "Ava"), person("p2", "Noah", { relationship: "spouse" })], coupleHouseholds: ["f1"], hiddenCount: 0 });
    b.servingSetMember.mockResolvedValue({ ok: true, message: "" });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(0));
    await withGroup(<RosterAdd />);
    await fireEvent.press(await screen.findByLabelText("Add Ava Sampleton to Serving Team"));
    expect(sheet.mock.calls[0][0]).toMatchObject({ title: "Also add Noah Sampleton?", options: ["Add both", "Just Ava", "Cancel"] });
    await waitFor(() => expect(b.servingSetMember).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Added Ava Sampleton and Noah Sampleton to Serving Team.")).toBeTruthy();
    sheet.mockRestore();
  });

  it("asks about the spouse, not the adult child listed first, and adds the child alone", async () => {
    mockParams = { teamId: "t1", name: "Serving Team", ask: "1" };
    const people = [person("p3", "Eli", { relationship: "child" }), person("p1", "Ava"), person("p2", "Noah", { relationship: "spouse" })];
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: people, coupleHouseholds: ["f1"], hiddenCount: 0 });
    b.servingSetMember.mockResolvedValue({ ok: true, message: "" });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(2));
    await withGroup(<RosterAdd />);
    await fireEvent.press(await screen.findByLabelText("Add Ava Sampleton to Serving Team"));
    expect(sheet.mock.calls[0][0]).toMatchObject({ title: "Also add Noah Sampleton?" });
    await fireEvent.press(await screen.findByLabelText("Add Eli Sampleton to Serving Team"));
    expect(await screen.findByText("Added Eli Sampleton to Serving Team.")).toBeTruthy();
    expect(sheet).toHaveBeenCalledTimes(1);
    expect(b.servingSetMember).toHaveBeenCalledTimes(1);
    sheet.mockRestore();
  });

  it("asks nothing in a household with more than two, and adds only that person", async () => {
    mockParams = { teamId: "t1", name: "Serving Team", ask: "1" };
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: [person("p1", "Ava"), person("p2", "Noah", { relationship: "spouse" })], coupleHouseholds: [], hiddenCount: 0 });
    b.servingSetMember.mockResolvedValue({ ok: true, message: "" });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    await withGroup(<RosterAdd />);
    await fireEvent.press(await screen.findByLabelText("Add Ava Sampleton to Serving Team"));
    expect(await screen.findByText("Added Ava Sampleton to Serving Team.")).toBeTruthy();
    expect(sheet).not.toHaveBeenCalled();
    expect(b.servingSetMember).toHaveBeenCalledTimes(1);
    sheet.mockRestore();
  });

  it("names an adult child still stored as Primary in a household of exactly two", async () => {
    mockParams = { teamId: "t1", name: "Serving Team", ask: "1" };
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: [person("p1", "Ava"), person("p3", "Eli")], coupleHouseholds: ["f1"], hiddenCount: 0 });
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation(() => {});
    await withGroup(<RosterAdd />);
    await fireEvent.press(await screen.findByLabelText("Add Ava Sampleton to Serving Team"));
    expect(sheet.mock.calls[0][0]).toMatchObject({ title: "Also add Eli Sampleton?" });
    sheet.mockRestore();
  });

  it("says when everyone is already on the team", async () => {
    mockParams = { teamId: "t1", name: "Serving Team", ask: "0" };
    b.servingTeamRoster.mockResolvedValue({ members: [], candidates: [], coupleHouseholds: [], hiddenCount: 0 });
    await withGroup(<RosterAdd />);
    expect(await screen.findByText("Everyone in Group A is already on Serving Team.")).toBeTruthy();
  });
});

describe("Who has served", () => {
  it("sums the turns and lists each member's by team", async () => {
    b.servingStats.mockResolvedValue({
      teams: [
        { team_id: "t1", name: "Serving Team" },
        { team_id: "t2", name: "Welcome Team" },
      ],
      rows: [
        { profileId: "p1", name: "Ava Sampleton", counts: { t1: 2, t2: 1 }, total: 3 },
        { profileId: "p2", name: "Noah Sampleton", counts: { t1: 1 }, total: 1 },
      ],
    });
    await withGroup(<ServingStatsScreen />);
    expect(await screen.findByText("4 turns served by 2 members")).toBeTruthy();
    expect(screen.getByText("Serving Team 2, Welcome Team 1")).toBeTruthy();
    expect(b.servingStats).toHaveBeenCalledWith(viewer, leader, expect.stringMatching(/-01-01$/), expect.stringMatching(/-12-31$/));
  });

  it.each([
    [[], "No teams let people sign up yet."],
    [[{ team_id: "t1", name: "Serving Team" }], "No one has served in this period."],
  ])("says so when there is nothing to show", async (teams, message) => {
    b.servingStats.mockResolvedValue({ teams, rows: [] });
    await withGroup(<ServingStatsScreen />);
    expect(await screen.findByText(message)).toBeTruthy();
  });
});
