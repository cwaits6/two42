import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { act } from "react";
import { ActionSheetIOS, Alert, StyleSheet } from "react-native";

import type { ServingTeam, ServingTeamRead } from "@/data/servingBackend";
import type { TeamAccess } from "@/shared/teamRequests";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishServingChange } from "@/member/servingChanges";
import { backend } from "@/services";

import { assignRequest, sheetOutcome, sheetRequest } from "./sheet";
import { teamPageNotice } from "./teamNotices";
import { TeamSchedule } from "./TeamSchedule";

let mockFontScale = 1;
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 375, height: 812, scale: 3, fontScale: mockFontScale }),
}));
const mockPush = jest.fn();
const mockReplace = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace }),
  useFocusEffect: (effect: () => void) => jest.requireActual("react").useEffect(effect, [effect]),
}));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
// The roster's photos read the signed-in session, which this screen has no part in.
jest.mock("./TeamList", () => ({ TeamDot: () => null }));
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
    servingTeamRequests: jest.fn(),
    servingAskToJoin: jest.fn(),
    servingCancelRequest: jest.fn(),
    servingAnswerRequest: jest.fn(),
    teamReading: jest.fn(),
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
const requests = jest.mocked(backend.servingTeamRequests);
const askToJoin = jest.mocked(backend.servingAskToJoin);
const cancelRequest = jest.mocked(backend.servingCancelRequest);
const reading = jest.mocked(backend.teamReading);
const answerRequest = jest.mocked(backend.servingAnswerRequest);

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

// What the server says about the team; a member who is not its lead, with sign-ups on, by default.
const access = (over: Partial<TeamAccess> = {}): TeamAccess => ({
  team_id: "t1",
  signups_on: true,
  sees_dates: true,
  can_answer: false,
  on_team: true,
  request_asked_at: null,
  can_open: true,
  ...over,
});
const TEAM: ServingTeam = { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true, join_requests_open: false };
/** The team as someone who is not on it reads it: no settings row and no dates come. */
const outside = (over: Partial<TeamAccess> = {}, team: Partial<ServingTeam> = {}): ServingTeamRead =>
  read({
    team: { ...TEAM, ...team },
    access: access({ on_team: false, sees_dates: false, ...over }),
    settings: null,
    membership: null,
    dates: [],
    signups: [],
  });

const read = (over: Partial<ServingTeamRead> = {}): ServingTeamRead => ({
  today: TODAY,
  team: TEAM,
  access: access(),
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
  mockFontScale = 1;
  sheetOutcome.set(null);
  sheetRequest.set(null);
  assignRequest.set(null);
  teamPageNotice.take();
  readTeam.mockResolvedValue(read());
  reading.mockResolvedValue({ about: { text: null }, items: [] });
  readTeams.mockResolvedValue({
    today: TODAY,
    teams: [],
    access: {},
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
    coupleHouseholds: [],
    hiddenCount: 0,
  });
  setMember.mockResolvedValue({ ok: true, message: "Removed Noah Sampleton from Serving Team." });
  teamChat.mockResolvedValue(null);
  teamNote.mockResolvedValue(null);
  requests.mockResolvedValue([]);
  askToJoin.mockResolvedValue({ ok: true, message: "" });
  cancelRequest.mockResolvedValue({ ok: true, message: "Request cancelled." });
  answerRequest.mockResolvedValue({ ok: true, message: "Isaac Seedly is on the team." });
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
    readTeam.mockResolvedValue(read({ settings: null, dates: [], signups: [], access: access({ signups_on: false }) }));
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

describe("a team for someone who is not on it", () => {
  it("shows the description and the members, and no date, open-date count, past dates or line about who signs up", async () => {
    readTeam.mockResolvedValue(outside({}, { description: "Greets people at the door" }));
    await renderTeam();
    expect(await screen.findByText("Greets people at the door")).toBeTruthy();
    expect(await screen.findByLabelText("Noah Sampleton")).toBeTruthy();
    expect(screen.queryByText(/open date/)).toBeNull();
    expect(screen.queryByText("No dates to sign up for.")).toBeNull();
    expect(screen.queryByText(/^Past dates/)).toBeNull();
    expect(screen.queryByText("Open")).toBeNull();
    expect(screen.queryByText(/Only people on this team/)).toBeNull();
    expect(screen.queryByText("Signing up is off for this team. Turn it on in Team settings.")).toBeNull();
    expect(screen.queryByText("Ask to join")).toBeNull();
    expect(screen.queryByText("You can ask to join this team.")).toBeNull();
    expect(requests).not.toHaveBeenCalled();
  });

  it("shows no dates to someone the server gives none, even if rows came", async () => {
    readTeam.mockResolvedValue({ ...read(), membership: null, access: access({ on_team: false, sees_dates: false }) });
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    expect(screen.queryByText("Sun, Nov 8")).toBeNull();
    expect(screen.queryByText("NOVEMBER")).toBeNull();
  });

  it("offers Ask to join on a team that takes requests, then shows Request sent once the server has it", async () => {
    readTeam
      .mockResolvedValueOnce(outside({}, { join_requests_open: true }))
      .mockResolvedValue(outside({ request_asked_at: "2026-11-04T15:00:00Z" }, { join_requests_open: true }));
    await renderTeam();
    expect(await screen.findByText("You can ask to join this team.")).toBeTruthy();
    await fireEvent.press(screen.getByText("Ask to join"));
    expect(askToJoin).toHaveBeenCalledWith("t1");
    expect(await screen.findByText("Request sent")).toBeTruthy();
    expect(screen.getByText("Your request is waiting for an answer.")).toBeTruthy();
    expect(screen.getByText("Cancel request")).toBeTruthy();
    expect(screen.queryByText("Ask to join")).toBeNull();
    expect(screen.queryByTestId("serving-notice")).toBeNull();
  });

  it.each([
    ["This team isn't taking requests right now."],
    ["You're already on this team."],
    ["Couldn't send your request. Try again."],
  ])("says %s when the request is refused, and reads the team again", async (message) => {
    readTeam.mockResolvedValue(outside({}, { join_requests_open: true }));
    askToJoin.mockResolvedValue({ ok: false, message });
    await renderTeam();
    await fireEvent.press(await screen.findByText("Ask to join"));
    expect(await screen.findByText(message)).toBeTruthy();
    await waitFor(() => expect(readTeam).toHaveBeenCalledTimes(2));
  });

  it("says the request could not be sent when the call itself fails", async () => {
    readTeam.mockResolvedValue(outside({}, { join_requests_open: true }));
    askToJoin.mockRejectedValue(new Error("offline"));
    await renderTeam();
    await fireEvent.press(await screen.findByText("Ask to join"));
    expect(await screen.findByText("Couldn't send your request. Try again.")).toBeTruthy();
  });

  it("cancels the request, says so, and offers Ask to join again while the team takes requests", async () => {
    readTeam
      .mockResolvedValueOnce(outside({ request_asked_at: "2026-11-04T15:00:00Z" }, { join_requests_open: true }))
      .mockResolvedValue(outside({}, { join_requests_open: true }));
    await renderTeam();
    await fireEvent.press(await screen.findByText("Cancel request"));
    expect(cancelRequest).toHaveBeenCalledWith("t1", "2026-11-04T15:00:00Z");
    expect(await screen.findByText("Request cancelled.")).toBeTruthy();
    expect(await screen.findByText("Ask to join")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("keeps Request sent, with Cancel request, on a team that stopped taking requests", async () => {
    readTeam.mockResolvedValue(outside({ request_asked_at: "2026-11-04T15:00:00Z" }));
    await renderTeam();
    expect(await screen.findByText("Request sent")).toBeTruthy();
    expect(screen.getByText("Cancel request")).toBeTruthy();
  });

  it("says the request was already answered when the cancel is refused", async () => {
    readTeam.mockResolvedValue(outside({ request_asked_at: "2026-11-04T15:00:00Z" }));
    cancelRequest.mockResolvedValue({ ok: false, message: "Your request was already answered." });
    await renderTeam();
    await fireEvent.press(await screen.findByText("Cancel request"));
    expect(await screen.findByText("Your request was already answered.")).toBeTruthy();
  });

  it("leaves for the Serving list when a cancel closes the page to the viewer", async () => {
    const onClosed = jest.fn();
    readTeam.mockResolvedValueOnce(outside({ request_asked_at: "2026-11-04T15:00:00Z" })).mockResolvedValue(null);
    await render(
      <GroupContext.Provider value={{ viewer, group: group() }}>
        <TeamSchedule teamId="t1" onClosed={onClosed} />
      </GroupContext.Provider>,
    );
    await fireEvent.press(await screen.findByText("Cancel request"));
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(onClosed).toHaveBeenCalledWith({ ok: true, message: "Request cancelled." });
  });

  it("stays, saying the team isn't open, when a page opened from the list is closed to the viewer", async () => {
    const onClosed = jest.fn();
    readTeam.mockResolvedValue(null);
    await render(
      <GroupContext.Provider value={{ viewer, group: group() }}>
        <TeamSchedule teamId="t1" onClosed={onClosed} />
      </GroupContext.Provider>,
    );
    expect(await screen.findByText("This team isn’t open to you.")).toBeTruthy();
    expect(onClosed).not.toHaveBeenCalled();
  });

  it("leaves at once, showing nothing, when a notification opened a page that is closed to the viewer", async () => {
    const onClosed = jest.fn();
    readTeam.mockResolvedValue(null);
    await render(
      <GroupContext.Provider value={{ viewer, group: group() }}>
        <TeamSchedule teamId="t1" closes onClosed={onClosed} />
      </GroupContext.Provider>,
    );
    await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
    expect(onClosed).toHaveBeenCalledWith(null);
    expect(screen.queryByText("This team isn’t open to you.")).toBeNull();
  });
});

describe("the requests to join a team", () => {
  const WAITING = [
    { id: "r1", profileId: "u5", name: "Isaac Seedly", initials: "IS", avatar_url: null, askedOn: "2026-11-02" },
    { id: "r2", profileId: "u6", name: "Ruth Fixtureton", initials: "RF", avatar_url: null, askedOn: "2026-11-03" },
  ];
  const lead = () => read({ membership: { is_leader: true }, access: access({ can_answer: true }) });

  beforeEach(() => {
    readTeam.mockResolvedValue(lead());
    requests.mockResolvedValue(WAITING);
  });

  it("lists them oldest first under Asked to join, above the dates, with when each asked", async () => {
    await renderTeam();
    expect(await screen.findByText("Asked to join")).toBeTruthy();
    expect(screen.getByText("Asked Mon, Nov 2")).toBeTruthy();
    expect(screen.getByText("Asked Tue, Nov 3")).toBeTruthy();
    expect(screen.getAllByLabelText(/^Approve /).map((b) => b.props.accessibilityLabel)).toEqual(["Approve Isaac Seedly", "Approve Ruth Fixtureton"]);
    expect(requests).toHaveBeenCalledWith(viewer, expect.objectContaining({ groupId: "g1" }), "t1");
  });

  it("shows no section to someone who can answer when nothing waits", async () => {
    requests.mockResolvedValue([]);
    await renderTeam();
    expect(await screen.findByText("Serving Team")).toBeTruthy();
    await waitFor(() => expect(requests).toHaveBeenCalled());
    expect(screen.queryByText("Asked to join")).toBeNull();
  });

  it("approves at once, says who is on the team, and drops the row", async () => {
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Approve Isaac Seedly"));
    expect(answerRequest).toHaveBeenCalledWith(WAITING[0], true);
    expect(await screen.findByText("Isaac Seedly is on the team.")).toBeTruthy();
    expect(screen.queryByLabelText("Approve Isaac Seedly")).toBeNull();
    expect(screen.getByLabelText("Approve Ruth Fixtureton")).toBeTruthy();
    await waitFor(() => expect(readTeam).toHaveBeenCalledTimes(2));
  });

  it("declines at once and says so, and the section goes with the last request", async () => {
    requests.mockResolvedValue([WAITING[1]]);
    answerRequest.mockResolvedValue({ ok: true, message: "Request declined." });
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Decline Ruth Fixtureton"));
    expect(answerRequest).toHaveBeenCalledWith(WAITING[1], false);
    expect(await screen.findByText("Request declined.")).toBeTruthy();
    expect(screen.queryByText("Asked to join")).toBeNull();
  });

  it("drops the row and says it isn't waiting anymore when someone else answered first", async () => {
    answerRequest.mockResolvedValue({ ok: false, message: "That request isn't waiting anymore.", gone: true });
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Approve Isaac Seedly"));
    expect(await screen.findByText("That request isn't waiting anymore.")).toBeTruthy();
    expect(screen.queryByLabelText("Approve Isaac Seedly")).toBeNull();
  });

  it("keeps the row when the answer did not go through", async () => {
    answerRequest.mockResolvedValue({ ok: false, message: "Couldn't update the request. Try again." });
    await renderTeam();
    await fireEvent.press(await screen.findByLabelText("Decline Isaac Seedly"));
    expect(await screen.findByText("Couldn't update the request. Try again.")).toBeTruthy();
    expect(screen.getByLabelText("Decline Isaac Seedly")).toBeTruthy();
  });

  it("says the requests couldn't be loaded, keeps the dates, and reads them again on Try again", async () => {
    requests.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(WAITING);
    await renderTeam();
    expect(await screen.findByText("Couldn't load the requests. Try again.")).toBeTruthy();
    expect(screen.getByText("Sun, Nov 8")).toBeTruthy();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByText("Asked to join")).toBeTruthy();
  });

  it("drops the request of a person added to the team another way", async () => {
    await renderTeam();
    expect(await screen.findByLabelText("Approve Isaac Seedly")).toBeTruthy();
    requests.mockResolvedValue([WAITING[1]]);
    await act(async () => publishServingChange());
    await waitFor(() => expect(screen.queryByLabelText("Approve Isaac Seedly")).toBeNull());
    expect(screen.getByLabelText("Approve Ruth Fixtureton")).toBeTruthy();
  });

  it("offers a team lead no Ask to join on their own team, even while it takes requests", async () => {
    readTeam.mockResolvedValue({ ...lead(), team: { ...TEAM, join_requests_open: true } });
    await renderTeam();
    expect(await screen.findByText("Asked to join")).toBeTruthy();
    expect(screen.queryByText("Ask to join")).toBeNull();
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
    readTeams.mockResolvedValue({ today: TODAY, teams: [], access: {}, settings: {}, rosters: {}, memberships: {}, covered: {} });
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
    expect(screen.queryByText("Put someone on a date")).toBeNull();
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
    readTeam.mockResolvedValue(read({ settings: null, dates: [], signups: [], access: access({ signups_on: false }) }));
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

describe("what the team's page holds to read", () => {
  const FILLED = { about: { text: "What we do." }, items: [{ id: "i1", kind: "link" as const, title: "Slides", url: "https://slides.test" }] };
  /** The order the texts come in on the page. */
  const placeOf = (text: string) => JSON.stringify(screen.toJSON()).indexOf(`"${text}"`);

  it("comes after the dates and before the team's members", async () => {
    reading.mockResolvedValue(FILLED);
    await renderTeam();
    await screen.findByText("Slides");
    await screen.findByText("Team members");
    const places = ["Sun, Nov 22", "About", "Files and links", "Team members"].map(placeOf);
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it("shows someone who can open the page only for it the description, the sections and the members, and no dates", async () => {
    reading.mockResolvedValue(FILLED);
    readTeam.mockResolvedValue(outside({ signups_on: false }, { description: "Runs the class." }));
    await renderTeam();
    expect(await screen.findByText("Slides")).toBeTruthy();
    expect(screen.getByText("Runs the class.")).toBeTruthy();
    expect(screen.getByText("Team members")).toBeTruthy();
    expect(screen.queryByText("Edit About")).toBeNull();
    expect(screen.queryByText(/sign up|Signing up|Past dates|Ask to join/i)).toBeNull();
  });

  it.each([
    ["the team's lead", read({ membership: { is_leader: true }, access: access({ signups_on: false }) }), []],
    ["someone with Manage teams, on no team", outside({ signups_on: false, sees_dates: true }), ["teams"]],
  ])("lets %s add to an empty page while sign-ups are off", async (_who, data, permissions) => {
    readTeam.mockResolvedValue(data);
    await renderTeam(permissions);
    await fireEvent.press(await screen.findByText("Add link"));
    expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: { teamId: "t1", kind: "link" } }));
    expect(screen.getByText("Edit About")).toBeTruthy();
  });

  it("reads the page again when a form leaves it changed, with no message", async () => {
    teamPageNotice.leave({ ok: true, message: "" });
    await renderTeam();
    await waitFor(() => expect(readTeam).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("serving-notice")).toBeNull();
  });
});

describe("putting someone on a date", () => {
  const asGroup = (over: Partial<GroupMembership>) =>
    render(
      <GroupContext.Provider value={{ viewer, group: { ...group(), ...over } }}>
        <TeamSchedule teamId="t1" />
      </GroupContext.Provider>,
    );
  const lead = { membership: { is_leader: true } };
  const filled = (over: object) => ({ id: "f", service_date: "2026-11-15", created_by: "u9", assigned_by: "u5", attendees: [attendee("u9", "Ava", "Sampleton")], ...over });
  const buttons = () => screen.queryAllByLabelText(/^(Add someone to|Change who is serving on) /).map((b) => b.props.accessibilityLabel);

  it.each([
    ["the team's lead", {}, lead],
    ["someone with Manage teams", { permissions: ["teams"] }, {}],
    ["a leader", { isLeader: true }, {}],
  ])("gives %s Add someone on open dates and Change on a date a leader filled, and no row for the web", async (_who, over, team) => {
    readTeam.mockResolvedValue(read({ ...team, signups: [filled({})] }));
    await asGroup(over);
    await screen.findByLabelText("Add someone to Sun, Nov 8");
    expect(buttons()).toEqual(["Add someone to Sun, Nov 8", "Change who is serving on Sun, Nov 15", "Add someone to Sun, Nov 22"]);
    expect(screen.queryByText("Put someone on a date")).toBeNull();
  });

  it("leaves a date the person took themselves to them", async () => {
    readTeam.mockResolvedValue(read(lead));
    await asGroup({});
    await screen.findByLabelText("Add someone to Sun, Nov 22");
    expect(buttons()).toEqual(["Add someone to Sun, Nov 22"]);
  });

  it.each([
    ["a member", {}, {}, () => {}],
    ["Manage teams on the prayer team", { permissions: ["teams"] }, {}, () => prayerTeam.mockResolvedValue("t1")],
    ["the lead of a team that gives permissions", {}, lead, () => permissionTeams.mockResolvedValue(["t1"])],
    ["a lead when the permissions can't be read", {}, lead, () => permissionTeams.mockRejectedValue(new Error("down"))],
    ["Manage teams when the prayer team can't be read", { permissions: ["teams"] }, {}, () => prayerTeam.mockRejectedValue(new Error("down"))],
    ["a leader while sign-ups are off", { isLeader: true }, { access: access({ signups_on: false }) }, () => {}],
  ])("gives %s neither button", async (_who, over, team, given) => {
    given();
    readTeam.mockResolvedValue(read({ signups: [filled({})], ...team }));
    await asGroup(over);
    await screen.findByText("Team members");
    await act(async () => {});
    expect(buttons()).toEqual([]);
  });

  it("gives a leader both on a team that gives permissions", async () => {
    permissionTeams.mockResolvedValue(["t1"]);
    readTeam.mockResolvedValue(read({ signups: [filled({})] }));
    await asGroup({ isLeader: true });
    await screen.findByLabelText("Add someone to Sun, Nov 8");
    expect(buttons()).toHaveLength(3);
  });

  it("keeps the viewer's own Change beside Change person on their own date a leader filled", async () => {
    const own = filled({ attendees: [attendee("u1", "Henry", "Mockingham")], created_by: "u1" });
    readTeam.mockResolvedValue(read({ ...lead, spouse: { id: "u2", name: "Chloe" }, signups: [own] }));
    await asGroup({});
    expect(await screen.findByText("Change person")).toBeTruthy();
    expect(screen.getByLabelText("Change Sun, Nov 15")).toBeTruthy();
  });

  it("keeps Cancel beside Change on the viewer's own date with no spouse on the team", async () => {
    const own = filled({ attendees: [attendee("u1", "Henry", "Mockingham")], created_by: "u1" });
    readTeam.mockResolvedValue(read({ ...lead, signups: [own] }));
    await asGroup({});
    expect((await screen.findByLabelText("Change who is serving on Sun, Nov 15")).props.accessibilityLabel).toBeTruthy();
    expect(screen.getByLabelText("Cancel serving for Sun, Nov 15")).toBeTruthy();
    expect(screen.queryByText("Change person")).toBeNull();
  });

  it("opens Who's serving? with the date and its people, then shows its answer and reads again", async () => {
    readTeam.mockResolvedValue(read({ ...lead, signups: [filled({})] }));
    await asGroup({});
    await fireEvent.press(await screen.findByLabelText("Change who is serving on Sun, Nov 15"));
    expect(mockPush).toHaveBeenLastCalledWith("/g/g1/group/serving/assign");
    expect(assignRequest.get()).toEqual({ teamId: "t1", teamName: "Serving Team", date: "2026-11-15", today: TODAY, signupId: "f", currentIds: ["u9"] });
    await fireEvent.press(screen.getByLabelText("Add someone to Sun, Nov 22"));
    expect(assignRequest.get()).toEqual({ teamId: "t1", teamName: "Serving Team", date: "2026-11-22", today: TODAY, signupId: undefined, currentIds: [] });

    const noah = { ...filled({}), id: "n", service_date: "2026-11-22", attendees: [attendee("u3", "Noah", "Sampleton")] };
    readTeam.mockResolvedValue(read({ ...lead, signups: [filled({}), noah] }));
    await act(async () => sheetOutcome.set({ teamId: "t1", result: { ok: true, message: "Noah Sampleton is serving on Nov 22." } }));
    expect(await screen.findByText("Noah Sampleton is serving on Nov 22.")).toBeTruthy();
    expect(await screen.findByLabelText("Change who is serving on Sun, Nov 22")).toBeTruthy();
    expect(readTeam).toHaveBeenCalledTimes(2);
  });

  it("shows Team chat once a leader puts themselves on a date, and so on the team", async () => {
    await asGroup({ isLeader: true });
    await screen.findByLabelText("Add someone to Sun, Nov 22");
    expect(screen.queryByTestId("team-chat")).toBeNull();
    teamChat.mockResolvedValue("c7");
    await act(async () => sheetOutcome.set({ teamId: "t1", result: { ok: true, message: "Henry Mockingham is serving on Nov 22." } }));
    expect(await screen.findByTestId("team-chat")).toBeTruthy();
  });

  // Jest does no layout, so this pins the styles that keep a word whole.
  it.each([
    ["moves a date's buttons under it when they don't fit beside a date with its year", 1.235, { flexDirection: "row", flexWrap: "wrap" }],
    ["stacks a date's buttons under it at the largest text size", 3.12, { flexDirection: "column", alignItems: "flex-start" }],
  ])("%s", async (_what, fontScale, layout) => {
    mockFontScale = fontScale;
    readTeam.mockResolvedValue(read({ ...lead, dates: ["2027-03-28"], signups: [] }));
    await asGroup({});
    const add = await screen.findByLabelText("Add someone to Sun, Mar 28, 2027");
    const date = screen.getByText("Sun, Mar 28, 2027");
    expect(StyleSheet.flatten(add.parent!.props.style)).toMatchObject(layout);
    expect(StyleSheet.flatten(date.parent!.props.style)).toMatchObject(layout);
    expect(StyleSheet.flatten(date.props.style).flexShrink).toBeUndefined();
    for (const text of [date, screen.getByText("Add someone")]) expect(text.props.numberOfLines).toBeUndefined();
  });

  it("reads again without a message when a save in the sheet fails", async () => {
    readTeam.mockResolvedValue(read(lead));
    await asGroup({});
    await screen.findByLabelText("Add someone to Sun, Nov 22");
    await act(async () => sheetOutcome.set({ teamId: "t1", result: { ok: false, message: "" } }));
    expect(readTeam).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId("serving-notice")).toBeNull();
  });
});
