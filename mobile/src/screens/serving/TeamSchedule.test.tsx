import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { act } from "react";
import { ActionSheetIOS, Alert } from "react-native";

import type { ServingTeamRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { sheetOutcome, sheetRequest } from "./sheet";
import { teamPageNotice } from "./teamNotices";
import { TeamSchedule } from "./TeamSchedule";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  useFocusEffect: (effect: () => void) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
// The roster's photos read the signed-in session, which this screen has no part in.
jest.mock("./TeamList", () => ({ TeamDot: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/services", () => ({
  backend: {
    servingTeam: jest.fn(),
    servingTeamNote: jest.fn(),
    servingTeams: jest.fn(),
    servingSignUp: jest.fn(),
    servingCancel: jest.fn(),
    servingPrayerTeam: jest.fn(),
    servingPermissionTeams: jest.fn(),
    servingTeamRoster: jest.fn(),
    servingSetMember: jest.fn(),
    teamChat: jest.fn(),
  },
}));

const readTeam = jest.mocked(backend.servingTeam);
const readTeams = jest.mocked(backend.servingTeams);
const signUp = jest.mocked(backend.servingSignUp);
const cancel = jest.mocked(backend.servingCancel);
const prayerTeam = jest.mocked(backend.servingPrayerTeam);
const permissionTeams = jest.mocked(backend.servingPermissionTeams);
const roster = jest.mocked(backend.servingTeamRoster);
const setMember = jest.mocked(backend.servingSetMember);
const teamChat = jest.mocked(backend.teamChat);
const teamNote = jest.mocked(backend.servingTeamNote);

const TODAY = "2026-11-04";
const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group = (permissions: string[] = []): GroupMembership => ({
  groupId: "g1",
  name: "Group A",
  isLeader: false,
  permissions,
  color: "#B85C38",
});
const person = (id: string, first: string, last: string) => ({ id, first_name: first, last_name: last, preferred_name: null, suffix: null });
const attendee = (id: string, first: string, last: string, family_id: string | null = null) => ({
  ...person(id, first, last),
  family_id,
  relationship: family_id ? "primary" : null,
});

const rosterPerson = (id: string, first: string, last: string) => ({
  ...person(id, first, last),
  avatar_url: null,
  family_id: null,
  relationship: "primary",
  has_login: true,
});

const read = (over: Partial<ServingTeamRead> = {}): ServingTeamRead => ({
  today: TODAY,
  team: { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true },
  settings: { enabled: true, schedule: "rolling", window_weeks: 3, date_from: null, date_to: null, extra_weeks: 0 },
  membership: { is_leader: false },
  dates: ["2026-11-08", "2026-11-15", "2026-11-22"],
  signups: [
    { id: "mine", service_date: "2026-11-08", created_by: "u1", attendees: [attendee("u1", "Henry", "Mockingham")] },
    { id: "avas", service_date: "2026-11-15", created_by: "u9", attendees: [attendee("u9", "Ava", "Sampleton")] },
  ],
  past: [],
  self: { family_id: null, relationship: null },
  spouse: null,
  ...over,
});

const renderTeam = (permissions: string[] = []) =>
  render(
    <GroupContext.Provider value={{ viewer, group: group(permissions) }}>
      <TeamSchedule teamId="t1" />
    </GroupContext.Provider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  sheetOutcome.set(null);
  sheetRequest.set(null);
  teamPageNotice.take();
  readTeam.mockResolvedValue(read());
  readTeams.mockResolvedValue({
    today: TODAY,
    teams: [],
    settings: {},
    rosters: {
      t1: [
        { ...person("u3", "Noah", "Sampleton"), avatar_url: null, is_leader: false },
        { ...person("u8", "Zoe", "Mockingham"), avatar_url: null, is_leader: true },
      ],
    },
    memberships: {},
    covered: {},
  });
  signUp.mockResolvedValue({ ok: true, message: "You're signed up for Nov 22." });
  cancel.mockResolvedValue({ ok: true, message: "Serving cancelled." });
  prayerTeam.mockResolvedValue(null);
  permissionTeams.mockResolvedValue([]);
  roster.mockResolvedValue({
    members: [
      { ...rosterPerson("u9", "Ava", "Sampleton"), is_leader: true },
      { ...rosterPerson("u3", "Noah", "Sampleton"), is_leader: false },
    ],
    candidates: [],
    hiddenCount: 0,
  });
  setMember.mockResolvedValue({ ok: true, message: "Removed Noah Sampleton from Serving Team." });
  teamChat.mockResolvedValue(null);
  teamNote.mockResolvedValue(null);
});

describe("the note to the team", () => {
  const LONG = `We need two more people.\n\n${"Please look at the last Sundays of the month. ".repeat(12)}`.trim();

  it("shows the whole note with its sender and date above the dates, and reads it for the viewer's group", async () => {
    teamNote.mockResolvedValue({ heading: "Note from Zoe Mockingham", sentOn: "2026-11-02", note: LONG });
    await renderTeam();
    expect(await screen.findByText("Note from Zoe Mockingham")).toBeTruthy();
    expect(screen.getByText("Sent Mon, Nov 2")).toBeTruthy();
    const body = screen.getByText(LONG);
    expect(body.props.numberOfLines).toBeUndefined();
    expect(teamNote).toHaveBeenCalledWith(viewer, expect.objectContaining({ groupId: "g1" }), "t1");
  });

  it("shows no note card when the server gives none", async () => {
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.queryByTestId("team-note")).toBeNull();
    expect(screen.queryByTestId("team-note-failed")).toBeNull();
  });

  it("says so when the note can't be read, keeps the dates, and reads it again on Try again", async () => {
    teamNote.mockRejectedValueOnce(new Error("offline"));
    await renderTeam();
    expect(await screen.findByText("Couldn’t load the note to the team. Try again.")).toBeTruthy();
    expect(screen.getByLabelText("Sign up for Sun, Nov 22")).toBeTruthy();
    teamNote.mockResolvedValue({ heading: "Note to the team", sentOn: "2026-11-02", note: "Thanks" });
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Note to the team")).toBeTruthy();
  });

  it("reads the note again when Ask the team leaves its answer, and shows the new one", async () => {
    teamNote.mockResolvedValueOnce(null);
    teamNote.mockResolvedValue({ heading: "Note from Zoe Mockingham", sentOn: "2026-11-02", note: "Two more, please" });
    teamPageNotice.leave({ ok: true, message: "Sent to 4 team members." });
    await renderTeam();
    expect(await screen.findByText("Sent to 4 team members.")).toBeTruthy();
    expect(await screen.findByText("Two more, please")).toBeTruthy();
    expect(teamNote).toHaveBeenCalledTimes(2);
  });

  it("keeps the note it has when a form leaves a failure", async () => {
    teamPageNotice.leave({ ok: false, message: "Couldn’t ask the team. Try again." });
    await renderTeam();
    expect(await screen.findByText("Couldn’t ask the team. Try again.")).toBeTruthy();
    expect(teamNote).toHaveBeenCalledTimes(1);
  });

  it("shows no note while sign-ups are off", async () => {
    teamNote.mockResolvedValue({ heading: "Note to the team", sentOn: "2026-11-02", note: "Thanks" });
    readTeam.mockResolvedValue(read({ settings: null, dates: [], signups: [] }));
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.queryByText("Note to the team")).toBeNull();
  });
});

describe("a team's schedule", () => {
  it("shows each date with who is on it, the viewer's own as You", async () => {
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.getByText("You")).toBeTruthy();
    expect(screen.getByText("Ava Sampleton")).toBeTruthy();
    expect(screen.getByLabelText("Sign up for Sun, Nov 22")).toBeTruthy();
    expect(screen.queryByLabelText(/^Remove /)).toBeNull();
  });

  it("signs a member up with one tap when there is nothing to ask, then reads again", async () => {
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Sign up for Sun, Nov 22"));
    expect(signUp).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-22", attendeeIds: ["u1"], extraDates: [], today: TODAY });
    expect(await screen.findByText("You're signed up for Nov 22.")).toBeTruthy();
    expect(readTeam).toHaveBeenCalledTimes(2);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("shows why a date could not be taken, and reads again", async () => {
    signUp.mockResolvedValue({ ok: false, message: "Someone just signed up for that date. Thank you anyway." });
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Sign up for Sun, Nov 22"));
    expect(await screen.findByText("Someone just signed up for that date. Thank you anyway.")).toBeTruthy();
    expect(readTeam).toHaveBeenCalledTimes(2);
  });

  it("opens the sheet when the member's spouse is on the team, and shows the answer it leaves", async () => {
    const spouse = { id: "u2", name: "Chloe" };
    readTeam.mockResolvedValue(read({ spouse }));
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Sign up for Sun, Nov 22"));
    expect(signUp).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith("/g/g1/group/serving/sign-up");
    expect(sheetRequest.get()).toEqual({ kind: "signUp", teamId: "t1", date: "2026-11-22", spouse, extraDates: [], today: TODAY, userId: "u1" });

    await act(async () => sheetOutcome.set({ teamId: "t1", result: { ok: true, message: "You're signed up for Nov 22." } }));
    expect(await screen.findByText("You're signed up for Nov 22.")).toBeTruthy();
    expect(sheetOutcome.get()).toBeNull();
    expect(readTeam).toHaveBeenCalledTimes(2);
  });

  it("leaves another team's sheet answer alone", async () => {
    readTeam.mockResolvedValue(read());
    await renderTeam();
    const other = { teamId: "t2", result: { ok: true, message: "You're signed up for Nov 22." } };
    await act(async () => sheetOutcome.set(other));
    expect(sheetOutcome.get()).toBe(other);
    expect(screen.queryByText("You're signed up for Nov 22.")).toBeNull();
    expect(readTeam).toHaveBeenCalledTimes(1);
  });

  it("offers Change on the viewer's own date when their spouse is on the team", async () => {
    readTeam.mockResolvedValue(read({ spouse: { id: "u2", name: "Chloe" } }));
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Change Sun, Nov 8"));
    expect(sheetRequest.get()).toMatchObject({ kind: "change", signupId: "mine", attendeeIds: ["u1"] });
  });

  it("cancels the viewer's own date only once the alert is confirmed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Cancel serving for Sun, Nov 8"));
    expect(cancel).not.toHaveBeenCalled();
    const [title, , buttons] = alert.mock.calls[0];
    expect(title).toBe("Cancel your serving for Sun, Nov 8?");
    await act(async () => buttons?.[1].onPress?.());
    expect(cancel).toHaveBeenCalledWith("mine");
    expect(await screen.findByText("Serving cancelled.")).toBeTruthy();
    alert.mockRestore();
  });

  it("offers Cancel, not Change, on a date a former spouse is still on, and says they stay", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    readTeam.mockResolvedValue(
      read({
        self: { family_id: "f2", relationship: "primary" },
        spouse: { id: "u3", name: "Nora" },
        signups: [
          {
            id: "shared",
            service_date: "2026-11-08",
            created_by: "u1",
            attendees: [attendee("u1", "Henry", "Mockingham", "f2"), attendee("u2", "Chloe", "Mockingham", "f1")],
          },
        ],
      }),
    );
    cancel.mockResolvedValueOnce({ ok: true, message: "You're off this date." });
    await renderTeam();
    expect(screen.queryByLabelText("Change Sun, Nov 8")).toBeNull();
    await fireEvent.press(await screen.findByLabelText("Cancel serving for Sun, Nov 8"));
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Cancel your serving for Sun, Nov 8?");
    expect(message).toBe("Chloe Mockingham stays on this date.");
    await act(async () => buttons?.[1].onPress?.());
    expect(cancel).toHaveBeenCalledWith("shared");
    expect(await screen.findByText("You're off this date.")).toBeTruthy();
    alert.mockRestore();
  });

  it("lets whoever manages teams take someone else off a date", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await renderTeam(["teams"]);
    await fireEvent.press(await screen.findByLabelText("Remove Ava Sampleton from Sun, Nov 15"));
    expect(alert.mock.calls[0][0]).toBe("Remove Ava Sampleton from Sun, Nov 15?");
    alert.mockRestore();
  });

  it("tells someone who is not on the team who can sign up, with no button", async () => {
    readTeam.mockResolvedValue(read({ membership: null }));
    await renderTeam();
    expect(await screen.findByText("Only people on this team can sign up. Ask a leader or the team lead to add you.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Sign up for/)).toBeNull();
    expect(screen.getByText("Open")).toBeTruthy();
  });

  it("says so when the team is not open to the viewer", async () => {
    readTeam.mockResolvedValue(null);
    await renderTeam();
    expect(await screen.findByText("This team isn’t open to you.")).toBeTruthy();
  });

  it("reads again when the page is pulled, and tells the page while it does", async () => {
    const onRefreshing = jest.fn();
    const team = (reread: number) => (
      <GroupContext.Provider value={{ viewer, group: group() }}>
        <TeamSchedule teamId="t1" reread={reread} onRefreshing={onRefreshing} />
      </GroupContext.Provider>
    );
    const view = await render(team(0));
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(readTeam).toHaveBeenCalledTimes(1);
    await view.rerender(team(1));
    await waitFor(() => expect(readTeam).toHaveBeenCalledTimes(2));
    expect(onRefreshing).toHaveBeenCalledWith(true);
    await waitFor(() => expect(onRefreshing).toHaveBeenLastCalledWith(false));
  });
});

describe("a team's chat", () => {
  it("shows Team chat once the team's chat answers, and opens it over the Messages list", async () => {
    teamChat.mockResolvedValue("c7");
    await renderTeam();
    await fireEvent.press(await screen.findByTestId("team-chat"));
    expect(teamChat).toHaveBeenCalledWith(viewer, "t1");
    expect(mockPush).toHaveBeenCalledWith("/g/g1/messages/c7", { withAnchor: true });
  });

  it.each([
    ["has none for the viewer", () => teamChat.mockResolvedValue(null)],
    ["couldn't be read", () => teamChat.mockRejectedValue(new Error("offline"))],
  ])("shows no Team chat when the team's chat %s, and keeps the schedule", async (_, answer) => {
    answer();
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    await waitFor(() => expect(teamChat).toHaveBeenCalled());
    expect(screen.queryByTestId("team-chat")).toBeNull();
  });
});

describe("a team's tools for whoever runs it", () => {
  it("gives a member no Team settings and no Ask the team, and the team's members to read only", async () => {
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.queryByText("Team settings")).toBeNull();
    expect(screen.queryByText("Ask the team")).toBeNull();
    expect(screen.getByText("Team members")).toBeTruthy();
    expect(await screen.findByLabelText("Noah Sampleton")).toBeTruthy();
    expect(screen.getAllByLabelText(/^(Zoe|Noah) /).map((row) => row.props.accessibilityLabel)).toEqual(["Zoe Mockingham, Team lead", "Noah Sampleton"]);
    expect(screen.queryByText("Add person")).toBeNull();
    expect(screen.queryByLabelText(/^Actions for /)).toBeNull();
    expect(prayerTeam).not.toHaveBeenCalled();
    expect(roster).not.toHaveBeenCalled();
  });

  it("says so when a member's team has nobody the member may read", async () => {
    readTeams.mockResolvedValue({ today: TODAY, teams: [], settings: {}, rosters: {}, memberships: {}, covered: {} });
    await renderTeam();
    expect(await screen.findByText("No one is on this team yet.")).toBeTruthy();
  });

  it("reads the members again when the page is pulled", async () => {
    const view = await renderTeam();
    expect(await screen.findByText("Team members")).toBeTruthy();
    await view.rerender(
      <GroupContext.Provider value={{ viewer, group: group() }}>
        <TeamSchedule teamId="t1" reread={1} />
      </GroupContext.Provider>,
    );
    await waitFor(() => expect(readTeams).toHaveBeenCalledTimes(2));
  });

  it("gives a team lead Ask the team, Team settings and the roster, with Remove only for people who aren't leads", async () => {
    readTeam.mockResolvedValue(read({ membership: { is_leader: true } }));
    await renderTeam();
    expect(await screen.findByText("Team members")).toBeTruthy();
    await fireEvent.press(screen.getByText("Ask the team"));
    expect(readTeams).not.toHaveBeenCalled();
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/g/g1/group/serving/email", params: { teamId: "t1" } });
    await fireEvent.press(screen.getByText("Team settings"));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: "/g/g1/group/serving/team-settings", params: { teamId: "t1" } });
    expect(await screen.findByText("Noah Sampleton")).toBeTruthy();
    expect(screen.getByLabelText("Actions for Noah Sampleton")).toBeTruthy();
    expect(screen.queryByLabelText("Actions for Ava Sampleton")).toBeNull();
    expect(screen.getByText("Put someone on a date")).toBeTruthy();
  });

  it("says every date is covered and keeps Ask the team from opening", async () => {
    readTeam.mockResolvedValue(
      read({
        membership: { is_leader: true },
        signups: ["2026-11-08", "2026-11-15", "2026-11-22"].map((d) => ({
          id: d,
          service_date: d,
          created_by: "u9",
          attendees: [attendee("u9", "Ava", "Sampleton")],
        })),
      }),
    );
    await renderTeam();
    expect(await screen.findByText("Every date is covered.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Ask the team"));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("offers Team settings with the web's notice when signing up is off", async () => {
    readTeam.mockResolvedValue(read({ settings: null, dates: [], signups: [] }));
    await renderTeam(["teams"]);
    expect(await screen.findByText("Signing up is off for this team. Turn it on in Team settings.")).toBeTruthy();
    expect(screen.getByText("Team settings")).toBeTruthy();
    expect(screen.queryByText("Ask the team")).toBeNull();
  });

  it("leaves the prayer team's roster to a leader or its lead", async () => {
    prayerTeam.mockResolvedValue("t1");
    await renderTeam(["teams"]);
    expect(await screen.findByText("Only a leader or the team's lead changes who is on the prayer team.")).toBeTruthy();
    expect(await screen.findByText("Team members")).toBeTruthy();
    expect(screen.queryByText("Add person")).toBeNull();
  });

  it("leaves the roster of a team that gives permissions to a leader", async () => {
    permissionTeams.mockResolvedValue(["t1"]);
    await renderTeam(["teams"]);
    expect(await screen.findByText("Only a leader changes who is on a team that gives permissions.")).toBeTruthy();
    expect(await screen.findByText("Team members")).toBeTruthy();
    expect(screen.queryByText("Add person")).toBeNull();
  });

  it("treats the team as one that gives permissions when that can't be read", async () => {
    permissionTeams.mockRejectedValue(new Error("down"));
    await renderTeam(["teams"]);
    expect(
      await screen.findByText("Couldn't check whether this team gives permissions. Reload the page to change who is on this team."),
    ).toBeTruthy();
    expect(await screen.findByText("Team members")).toBeTruthy();
    expect(screen.queryByText("Add person")).toBeNull();
  });

  it("treats every team as the prayer team when that can't be read", async () => {
    prayerTeam.mockRejectedValue(new Error("down"));
    await renderTeam(["teams"]);
    expect(
      await screen.findByText("Couldn't check which team is the prayer team. Reload the page to change who is on this team."),
    ).toBeTruthy();
  });

  it("checks the prayer team again when the page is pulled", async () => {
    prayerTeam.mockRejectedValueOnce(new Error("down"));
    const team = (reread: number) => (
      <GroupContext.Provider value={{ viewer, group: group(["teams"]) }}>
        <TeamSchedule teamId="t1" reread={reread} />
      </GroupContext.Provider>
    );
    const view = await render(team(0));
    expect(
      await screen.findByText("Couldn't check which team is the prayer team. Reload the page to change who is on this team."),
    ).toBeTruthy();
    await view.rerender(team(1));
    expect(await screen.findByText("Team members")).toBeTruthy();
    expect(prayerTeam).toHaveBeenCalledTimes(2);
  });

  it("removes someone from the team only once the alert is confirmed, in the web's words", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const sheet = jest.spyOn(ActionSheetIOS, "showActionSheetWithOptions").mockImplementation((_o, pick) => pick(0));
    readTeam.mockResolvedValue(read({ membership: { is_leader: true } }));
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Actions for Noah Sampleton"));
    expect(sheet.mock.calls[0][0].options).toEqual(["Remove from team", "Cancel"]);
    const [title, message, buttons] = alert.mock.calls[0];
    expect([title, message]).toEqual(["Remove Noah Sampleton from Serving Team?", "They stay in Group A."]);
    expect(setMember).not.toHaveBeenCalled();
    await act(async () => buttons?.[1].onPress?.());
    expect(setMember).toHaveBeenCalledWith({ id: "u3", name: "Noah Sampleton" }, { id: "t1", name: "Serving Team" }, false);
    expect(await screen.findByText("Removed Noah Sampleton from Serving Team.")).toBeTruthy();
    alert.mockRestore();
    sheet.mockRestore();
  });
});
