import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { EventDetail as EventDetailRead } from "@/data/backend";
import type { Event, GroupMembership, ReplySummary, RsvpStatus, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import { NO_DETAILS, type AnswerAsks } from "@/shared/answerDetails";
import { NO_COUNTS } from "@/shared/headCounts";

import { EventDetail } from "./EventDetail";

jest.mock("@/services", () => ({
  backend: {
    eventMessages: async () => ({ view: "received", rows: [] }),
    eventGettingThere: async () => ({ parking: null, entrance: null, accessibility: null, contact: null, contactId: null, phone: null }),
    eventItems: async () => null,
    event: jest.fn(), setReply: jest.fn(), setHouseholdReply: jest.fn(), saveAnswer: jest.fn(), setEveryDate: jest.fn(), eventChat: jest.fn(), hostNotes: jest.fn(),
  },
}));
jest.mock("./addToCalendar", () => ({ addToCalendar: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn() }), useFocusEffect: () => {} }));
jest.mock("./calendar/EventManage", () => ({ EventManage: () => null }));

const readEvent = jest.mocked(backend.event);
const setHouseholdReply = jest.mocked(backend.setHouseholdReply);
const setEveryDate = jest.mocked(backend.setEveryDate);

const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const GOING = "Going to every date";
const CANT_GO = "Can’t go to every date";
const SAVE = "Save for every date";
const FROM = "From your answer for every date";
const study = {
  id: "study", title: "Weekly study", start_time: "2099-03-05T00:00:00Z", end_time: null, series_id: null, series_occurrence_date: null,
  recurrence_frequency: "weekly", is_rsvp_enabled: true, meeting_lead_minutes: 15, ask_head_counts: false, allow_others: false,
  others_limit: 3, ask_childcare: false, spot_limit: null, reply_by: null,
} as Event;
const withOthers = { ...study, ask_head_counts: true, allow_others: true } as Event;

type Held = Record<string, RsvpStatus>;
type Options = { on?: Event; date?: Held; from?: string[]; every?: Held | null; asks?: AnswerAsks; note?: string };
function read({ on = study, date = {}, from = [], every = {}, asks = { questions: [], foodNeeds: false }, note = "" }: Options = {}): EventDetailRead {
  const person = (id: string, first_name: string) => ({
    id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null, avatar_url: null, status: date[id] ?? null,
  });
  const replies: ReplySummary = {
    going: 0,
    maybe: 0,
    goingNames: [],
    mine: date.me ?? null,
    household: [person("chloe", "Chloe"), person("me", "Henry")],
    fromSeriesIds: from,
    details: { asks, own: NO_DETAILS, prefill: null, host: null, writers: [] },
    ...(every ? { everyDate: { statuses: every, counts: NO_COUNTS, details: { ...NO_DETAILS, note }, prefill: null } } : {}),
  };
  return { event: on, groupName: "Group A", replies, hosts: { maker: null, makerShown: true, coHosts: [] }, access: { canEdit: false, canDelete: false }, hasDateToCome: true, removed: false };
}

/** `then` is what is stored after a save; `opens` when fields open before it, which reads the event once more. */
async function open(first: EventDetailRead, { then = first, everyDatePicked = 0, opens = false } = {}) {
  if (opens) readEvent.mockResolvedValueOnce(first);
  readEvent.mockResolvedValueOnce(first).mockResolvedValue(then);
  await render(
    <GroupContext.Provider value={{ viewer, group }}>
      <EventDetail eventId="study" occurrence={null} everyDatePicked={everyDatePicked} />
    </GroupContext.Provider>,
  );
  await screen.findByText("Weekly study");
}
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const toggle = (name: string) => fireEvent.press(screen.getByRole("checkbox", { name }));
const button = (name: string) => screen.getByRole("button", { name }).props;
const selected = (name: string) => button(name).accessibilityState.selected as boolean;
const chosen = () => screen.getAllByRole("checkbox").filter((box) => box.props.accessibilityState.checked).map((box) => box.props.accessibilityLabel);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  setEveryDate.mockResolvedValue({ ok: true, refused: [] });
  setHouseholdReply.mockResolvedValue({ ok: true });
  jest.mocked(backend.eventChat).mockResolvedValue(null);
  jest.mocked(backend.hostNotes).mockResolvedValue([]);
  replyChanges.set(null);
});

describe("the choice for every date on an event's page", () => {
  it("shows only on a repeating event", async () => {
    await open(read({ every: null }));
    expect(screen.queryByTestId("every-date")).toBeNull();
    await screen.unmount();
    await open(read());
    expect(screen.getByText("Every date")).toBeTruthy();
    expect([selected(GOING), selected(CANT_GO)]).toEqual([false, false]);
  });

  it("saves one tap for everyone chosen, reads the event again and tells the other screens any date may have changed", async () => {
    await open(read({ every: { chloe: "yes" } }), {
      then: read({ date: { me: "yes", chloe: "yes" }, from: ["me", "chloe"], every: { me: "yes", chloe: "yes" } }),
    });
    expect(chosen()).toEqual(["You"]);
    expect(selected(GOING)).toBe(false);
    await toggle("Chloe Mockingham");
    await press(GOING);
    expect(setEveryDate).toHaveBeenCalledWith(viewer, study, ["me", "chloe"], "yes", undefined);
    await waitFor(() => expect(screen.getByText("Going to every date: You and Chloe")).toBeTruthy());
    expect(selected(GOING)).toBe(true);
    expect(screen.getByText(FROM)).toBeTruthy();
    expect(replyChanges.get()).toMatchObject({ eventId: "study", date: null });
  });

  it("is selected only when everyone chosen has it, and clears for them alone", async () => {
    await open(read({ every: { me: "yes", chloe: "no" } }));
    expect(button(GOING).accessibilityHint).toBe("Selected. Select again to clear.");
    await toggle("Chloe Mockingham");
    expect([selected(GOING), selected(CANT_GO)]).toEqual([false, false]);
    await toggle("Chloe Mockingham");
    await press(GOING);
    expect(setEveryDate).toHaveBeenCalledWith(viewer, study, ["me"], null, undefined);
  });

  it("is off with nobody chosen, and says why", async () => {
    await open(read());
    await toggle("You");
    expect([button(GOING), button(CANT_GO)].map((b) => b.accessibilityState.disabled)).toEqual([true, true]);
    expect(screen.getAllByText("Choose who this reply is for.").length).toBe(2);
  });

  it("keeps what it showed and says so when the save fails", async () => {
    setEveryDate.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await open(read({ every: { me: "no" } }));
    await press(GOING);
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again."));
    expect(selected(CANT_GO)).toBe(true);
    expect(replyChanges.get()).toBeNull();
  });

  it("keeps one chooser, over the choice while the date's answer is folded", async () => {
    await open(read({ date: { me: "yes" }, from: ["me"], every: { me: "yes" } }));
    expect(screen.getByTestId("answer-folded")).toBeTruthy();
    expect(screen.getAllByTestId("reply-for")).toHaveLength(1);
    await press("Change answer");
    expect(screen.getAllByTestId("reply-for")).toHaveLength(1);
  });

  it("reads the event again when an answer for every date is saved in List", async () => {
    await open(read());
    await waitFor(() => publishReply({ eventId: "study", date: null }));
    await waitFor(() => expect(readEvent).toHaveBeenCalledTimes(2));
  });
});

describe("the fields for every date", () => {
  const asks: AnswerAsks = { questions: [{ id: "ride", kind: "short_answer", prompt: "Need a ride?", is_required: false, choices: [] }], foodNeeds: false };

  it("open under Going when the event asks for anything, and save nothing until Save", async () => {
    await open(read({ asks, note: "Early" }));
    await press(GOING);
    expect(selected(GOING)).toBe(true);
    expect(screen.getByText("Your note, answers and counts apply to every date. You can change one date later.")).toBeTruthy();
    expect(setEveryDate).not.toHaveBeenCalled();
    expect(screen.getByTestId("answer-note").props.value).toBe("Early");
    await fireEvent.changeText(screen.getByTestId("answer-note"), "Late");
    await press(SAVE);
    expect(setEveryDate.mock.calls[0].slice(2, 4)).toEqual([["me"], "yes"]);
    expect(setEveryDate.mock.calls[0][4]?.details._note).toBe("Late");
    await waitFor(() => expect(screen.queryByRole("button", { name: SAVE })).toBeNull());
  });

  it("close unsaved on a second tap, and are the only ones open", async () => {
    await open(read({ asks }));
    await press(GOING);
    await press(GOING);
    expect(screen.queryByRole("button", { name: SAVE })).toBeNull();
    await press("Going");
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    await press(GOING);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    await press("Going");
    expect(screen.queryByRole("button", { name: SAVE })).toBeNull();
    expect(setEveryDate).not.toHaveBeenCalled();
  });

  it("stay away for Can't go", async () => {
    await open(read({ asks }));
    await press(CANT_GO);
    expect(setEveryDate).toHaveBeenCalledWith(viewer, study, ["me"], "no", undefined);
  });

  it("are open when List opened the page for them, with only the member chosen", async () => {
    await open(read({ asks }), { everyDatePicked: 1 });
    expect(chosen()).toEqual(["You"]);
    expect(selected(GOING)).toBe(true);
    expect(screen.getByRole("button", { name: SAVE })).toBeTruthy();
  });

  it("name each date that keeps its others coming, as the page heads it", async () => {
    setEveryDate.mockResolvedValue({
      ok: true,
      refused: [
        { occurrence_date: "2099-03-04", starts_at: "2099-03-05T00:00:00Z", spots_left: 1 },
        { occurrence_date: "2099-03-11", starts_at: "2099-03-11T23:00:00Z", spots_left: 0 },
      ],
    });
    await open(read({ on: withOthers }));
    await press(GOING);
    await press("Increase Adults");
    await press(SAVE);
    expect(setEveryDate.mock.calls[0][4]?.counts).toMatchObject({ others_adults: 1 });
    await waitFor(() =>
      expect(screen.getByText("Only 1 spot is left on Wednesday, March 4, 2099. That date keeps your earlier others coming.")).toBeTruthy(),
    );
    expect(screen.getByText("No spots are left on Wednesday, March 11, 2099. That date keeps your earlier others coming.")).toBeTruthy();
  });
});

describe("one date answered for every date", () => {
  it("does nothing when its answer is tapped", async () => {
    await open(read({ date: { me: "yes" }, from: ["me"], every: { me: "yes" } }));
    expect(screen.getByTestId("folded-answer")).toBeTruthy();
    expect(screen.getByText(FROM)).toBeTruthy();
    await press("Change answer");
    await press("Going");
    expect(setHouseholdReply).not.toHaveBeenCalled();
    expect(selected("Going")).toBe(true);
  });

  it("goes back to it when its own answer is cleared, as the event read again says", async () => {
    await open(read({ date: { me: "no" }, every: { me: "yes" } }), { then: read({ date: { me: "yes" }, from: ["me"], every: { me: "yes" } }), opens: true });
    await press("Change answer");
    await press("Can’t go");
    expect(setHouseholdReply).toHaveBeenCalledWith(viewer, study, ["me"], null);
    await waitFor(() => expect(screen.getByText(FROM)).toBeTruthy());
    expect(replyChanges.get()).toMatchObject({ eventId: "study", date: null });
  });
});
