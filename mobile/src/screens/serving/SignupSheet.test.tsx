import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { ServingTeamRead } from "@/data/servingBackend";
import type { GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";

import { sheetOutcome, sheetRequest } from "./sheet";
import { SignupSheet } from "./SignupSheet";

const mockBack = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: mockBack }), useIsFocused: () => true }));
jest.mock("@/services", () => ({
  backend: { servingTeam: jest.fn(), servingSignUp: jest.fn(), servingChange: jest.fn(), servingCancel: jest.fn() },
}));

const readTeam = jest.mocked(backend.servingTeam);
const signUp = jest.mocked(backend.servingSignUp);
const change = jest.mocked(backend.servingChange);
const cancel = jest.mocked(backend.servingCancel);

const TODAY = "2026-11-04";
const viewer = { userId: "me", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const spouse = { id: "sp", name: "Chloe" };
const person = (id: string, first_name: string) => ({ id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null, family_id: "f1", relationship: "primary" });
const own = (...ids: string[]) => ({ id: "s1", service_date: "2026-11-08", created_by: "me", attendees: ids.map((id) => person(id, id === "me" ? "Henry" : "Chloe")) });

/** The team as it is stored when the sheet opens: the 8th, and the weeks after it asks about. */
const team = (over: Partial<ServingTeamRead> = {}, extraWeeks = 0): ServingTeamRead => ({
  today: TODAY,
  team: { id: "t1", name: "Serving Team", description: null, color: null, is_serving_role: true, join_requests_open: false },
  access: { team_id: "t1", signups_on: true, sees_dates: true, can_answer: false, on_team: true, request_asked_at: null, can_open: true },
  settings: { enabled: true, schedule: "rolling", window_weeks: 3, date_from: null, date_to: null, extra_weeks: extraWeeks },
  membership: { is_leader: false },
  dates: ["2026-11-08", "2026-11-15", "2026-11-22"],
  signups: [],
  past: [],
  self: { family_id: "f1", relationship: "primary" },
  spouse: null,
  ...over,
});

async function open(kind: "signUp" | "change", read: ServingTeamRead) {
  readTeam.mockResolvedValue(read);
  sheetRequest.set({ kind, teamId: "t1", date: "2026-11-08" });
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <SignupSheet />
    </GroupContext.Provider>,
  );
}
const BOOKED = { ok: true, message: "You're signed up for Nov 8." };

beforeEach(() => {
  jest.clearAllMocks();
  sheetOutcome.set(null);
  signUp.mockResolvedValue(BOOKED);
  change.mockResolvedValue({ ok: true, message: "Saved." });
  cancel.mockResolvedValue({ ok: true, message: "Serving cancelled." });
});

describe("the sign-up sheet", () => {
  it("asks a member with a spouse on the team who is serving", async () => {
    await open("signUp", team({ spouse }));
    expect(screen.getByText("Who's serving Nov 8?")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Me & Chloe"));
    expect(signUp).toHaveBeenCalledWith({ teamId: "t1", date: "2026-11-08", attendeeIds: ["me", "sp"], extraDates: [], today: TODAY });
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: BOOKED });
    expect(mockBack).toHaveBeenCalled();
  });

  it("signs up the member alone on Just me", async () => {
    await open("signUp", team({ spouse }));
    await fireEvent.press(screen.getByLabelText("Just me"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me"] }));
  });

  it("asks a member on their own about the following weeks", async () => {
    await open("signUp", team({}, 2));
    expect(screen.getByText("Also serve Sun, Nov 15 and Sun, Nov 22?")).toBeTruthy();
    expect(screen.queryByText(/Me &/)).toBeNull();
    await fireEvent.press(screen.getByLabelText("Yes, all 3 weeks"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me"], extraDates: ["2026-11-15", "2026-11-22"] }));
  });

  it("takes only the date on Just that date", async () => {
    await open("signUp", team({}, 1));
    await fireEvent.press(screen.getByLabelText("Just Sun, Nov 8"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ extraDates: [] }));
  });

  it("asks both questions at once and sends both answers", async () => {
    await open("signUp", team({ spouse }, 1));
    expect(screen.getByText("Who's serving?")).toBeTruthy();
    expect(screen.getByText("Also serve Sun, Nov 15?")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Sign up"));
    expect(signUp).toHaveBeenCalledWith(expect.objectContaining({ attendeeIds: ["me", "sp"], extraDates: ["2026-11-15"] }));
  });

  it("hands a refusal to the page beneath it, in the route's words", async () => {
    const refused = { ok: false, message: "Someone just signed up for that date. Thank you anyway." };
    signUp.mockResolvedValue(refused);
    await open("signUp", team({ spouse }));
    await fireEvent.press(screen.getByLabelText("Just me"));
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: refused });
  });

  it("starts Change on who is serving and saves the pick", async () => {
    await open("change", team({ spouse, signups: [own("me", "sp")] }));
    await fireEvent.press(screen.getByLabelText("Save"));
    expect(change).toHaveBeenCalledWith("s1", ["me", "sp"]);
  });

  it("cancels the date only once the alert is confirmed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await open("change", team({ spouse, signups: [own("me")] }));
    await fireEvent.press(screen.getByLabelText("Cancel this date"));
    expect(cancel).not.toHaveBeenCalled();
    const [title, message, buttons] = alert.mock.calls[0];
    expect(title).toBe("Cancel your serving for Sun, Nov 8?");
    expect(message).toBe("That date will open back up for someone else.");
    expect(buttons?.map((b) => b.text)).toEqual(["Keep serving", "Cancel serving"]);
    alert.mockRestore();
  });

  it("asks nothing while the team is read, and offers to try again when it can't be", async () => {
    readTeam.mockRejectedValueOnce(new Error("offline"));
    await open("signUp", team({ spouse }));
    expect(await screen.findByText(/Couldn.t load the schedule/)).toBeTruthy();
    expect(screen.queryByLabelText("Just me")).toBeNull();
    await fireEvent.press(screen.getByText("Try again"));
    expect(await screen.findByLabelText("Just me")).toBeTruthy();
  });

  it.each([
    ["signUp", "was taken", { signups: [{ ...own("x"), created_by: "x" }] }],
    ["signUp", "is no longer on the schedule", { dates: ["2026-11-15"] }],
    ["change", "was cancelled", { signups: [] }],
  ] as ["signUp" | "change", string, Partial<ServingTeamRead>][])("closes a %s for a date that %s since the page showed it, so the page reads again", async (kind, _what, over) => {
    await open(kind, team({ spouse, ...over }));
    expect(mockBack).toHaveBeenCalled();
    expect(sheetOutcome.get()).toEqual({ teamId: "t1", result: { ok: false, message: "" } });
    for (const write of [signUp, change, cancel]) expect(write).not.toHaveBeenCalled();
  });

  it("says what to do when it is opened with no date", async () => {
    sheetRequest.set(null);
    await render(<SignupSheet />);
    expect(screen.getByText("Choose a date on the team’s page to sign up.")).toBeTruthy();
  });
});
