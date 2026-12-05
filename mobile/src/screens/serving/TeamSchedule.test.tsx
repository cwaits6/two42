import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { act } from "react";
import { Alert } from "react-native";

import type { ServingTeamRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { sheetOutcome, sheetRequest } from "./sheet";
import { TeamSchedule } from "./TeamSchedule";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
// The roster's photos read the signed-in session, which this screen has no part in.
jest.mock("./TeamList", () => ({ TeamDot: () => null }));
jest.mock("@/shared/openWeb", () => ({ openWeb: jest.fn() }));
jest.mock("@/services", () => ({
  backend: { servingTeam: jest.fn(), servingSignUp: jest.fn(), servingCancel: jest.fn() },
}));

const readTeam = jest.mocked(backend.servingTeam);
const signUp = jest.mocked(backend.servingSignUp);
const cancel = jest.mocked(backend.servingCancel);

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

const read = (over: Partial<ServingTeamRead> = {}): ServingTeamRead => ({
  today: TODAY,
  team: { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true },
  settings: { enabled: true, schedule: "rolling", window_weeks: 3, date_from: null, date_to: null, extra_weeks: 0 },
  membership: { is_leader: false },
  dates: ["2026-11-08", "2026-11-15", "2026-11-22"],
  signups: [
    { id: "mine", service_date: "2026-11-08", created_by: "u1", attendees: [person("u1", "Henry", "Mockingham")] },
    { id: "avas", service_date: "2026-11-15", created_by: "u9", attendees: [person("u9", "Ava", "Sampleton")] },
  ],
  past: [],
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
  readTeam.mockResolvedValue(read());
  signUp.mockResolvedValue({ ok: true, message: "You're signed up for Nov 22." });
  cancel.mockResolvedValue({ ok: true, message: "Serving cancelled." });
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
