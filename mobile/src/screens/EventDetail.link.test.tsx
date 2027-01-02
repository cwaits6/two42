import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import type { EventDetail as EventDetailRead } from "@/data/backend";
import type { Event, GroupMembership, ReplySummary, RsvpStatus, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { backend } from "@/services";
import { NO_DETAILS } from "@/shared/answerDetails";
import type { LinkAnswer } from "@/shared/eventReplyLink";
import type { EventQuestion } from "@/shared/questions";

import type { EventLink } from "./calendar/useEventLink";
import { EventDetail } from "./EventDetail";

jest.mock("@/services", () => ({ backend: { eventMessages: async () => ({ view: "received", rows: [] }), eventGettingThere: async () => ({ parking: null, entrance: null, accessibility: null, contact: null, contactId: null, phone: null }), eventItems: async () => null, event: jest.fn(), eventChat: jest.fn(), hostNotes: jest.fn(), setReply: jest.fn(), setHouseholdReply: jest.fn(), saveAnswer: jest.fn() } }));
jest.mock("./addToCalendar", () => ({ addToCalendar: jest.fn() }));
jest.mock("@/data/photoLinks", () => ({ usePhotoLink: () => null }));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void) => jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect]),
  useRouter: () => ({ push: jest.fn() }),
}));
jest.mock("./calendar/EventManage", () => ({ EventManage: () => null }));

const readEvent = jest.mocked(backend.event);
const setHouseholdReply = jest.mocked(backend.setHouseholdReply);
const saveAnswer = jest.mocked(backend.saveAnswer);

const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const group: GroupMembership = { groupId: "g1", name: "Group A", isLeader: false, permissions: [], color: "#B85C38" };
const plain = {
  id: "potluck", title: "Potluck Dinner", start_time: "2099-03-05T00:00:00Z", end_time: null, series_id: null, series_occurrence_date: null,
  is_rsvp_enabled: true, meeting_lead_minutes: 15, spot_limit: null, reply_by: null,
} as Event;
const closed = { ...plain, reply_by: "2020-01-01T00:00:00Z" } as Event;
const meal = {
  id: "q1", prompt: "Which meal?", kind: "choice", is_required: true, position: 0, retired_at: null,
  choices: [{ id: "chi", label: "Chicken", position: 0, retired_at: null }],
} as unknown as EventQuestion;

type Options = { on?: Event; mine?: RsvpStatus; theirs?: RsvpStatus; questions?: EventQuestion[] };
function read({ on = plain, mine, theirs, questions = [] }: Options = {}): EventDetailRead {
  const person = (id: string, first_name: string, status: RsvpStatus | null = null) => ({
    id, first_name, last_name: "Mockingham", preferred_name: null, suffix: null, avatar_url: null, status,
  });
  const replies: ReplySummary = {
    going: 0,
    maybe: 0,
    goingNames: [],
    mine: mine ?? null,
    household: [person("chloe", "Chloe", theirs), person("me", "Henry", mine)],
    details: { asks: { questions, foodNeeds: false }, own: NO_DETAILS, prefill: null, host: null, writers: [] },
  };
  return { event: on, groupName: "Group A", replies, hosts: { maker: null, makerShown: true, coHosts: [] }, access: { canEdit: false, canDelete: false }, hasDateToCome: true, removed: false };
}

/** A link as the screen holds it: `take` answers true once. */
function link(reply: LinkAnswer | null, people: string[] = [], opened = 1): EventLink & { take: jest.Mock } {
  return { opened, reply, people, take: jest.fn(() => false).mockReturnValueOnce(true) };
}
const page = (opened: EventLink, goingPicked = 0) => (
  <GroupContext.Provider value={{ viewer, group }}>
    <EventDetail eventId="potluck" occurrence={null} link={opened} goingPicked={goingPicked} />
  </GroupContext.Provider>
);
async function open(first: EventDetailRead, opened: EventLink) {
  readEvent.mockResolvedValue(first);
  await render(page(opened));
  await screen.findByText("Potluck Dinner");
}
const chosen = () => screen.getAllByRole("checkbox", { checked: true }).map((box) => box.props.accessibilityLabel);

beforeEach(() => {
  jest.resetAllMocks();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  setHouseholdReply.mockResolvedValue({ ok: true });
  saveAnswer.mockResolvedValue({ ok: true });
  jest.mocked(backend.eventChat).mockResolvedValue(null);
  jest.mocked(backend.hostNotes).mockResolvedValue([]);
});

describe("an emailed answer", () => {
  it.each<LinkAnswer>(["yes", "maybe", "no"])("saves %s for the member alone, once, and folds", async (reply) => {
    const opened = link(reply);
    await open(read(), opened);
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["me"], reply));
    expect(await screen.findByTestId("answer-folded")).toBeTruthy();
    await screen.rerender(page(opened));
    expect(setHouseholdReply).toHaveBeenCalledTimes(1);
  });

  it("changes the answer the member already has, and leaves one that is the same", async () => {
    await open(read({ mine: "no" }), link("maybe"));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["me"], "maybe"));
    await screen.unmount();
    setHouseholdReply.mockClear();
    const same = link("maybe");
    await open(read({ mine: "maybe" }), same);
    expect(same.take).toHaveBeenCalled();
    expect(setHouseholdReply).not.toHaveBeenCalled();
  });

  it("opens the form for Going when it has a required question, and saves nothing until Save", async () => {
    const opened = link("yes");
    await open(read({ questions: [meal] }), opened);
    expect(screen.getByTestId("answer-details")).toBeTruthy();
    expect(screen.getByTestId("event-reply-yes").props.accessibilityState.selected).toBe(true);
    expect(opened.take).toHaveBeenCalled();
    expect(setHouseholdReply).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Chicken" }));
    await fireEvent.press(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveAnswer).toHaveBeenCalledTimes(1));
  });

  it("saves nothing once answers are closed", async () => {
    for (const reply of ["yes", "maybe"] as const) {
      const opened = link(reply);
      await open(read({ on: closed, questions: reply === "yes" ? [meal] : [] }), opened);
      expect(opened.take).toHaveBeenCalled();
      expect(screen.queryByTestId("answer-details")).toBeNull();
      await screen.unmount();
    }
    expect(setHouseholdReply).not.toHaveBeenCalled();
    expect(saveAnswer).not.toHaveBeenCalled();
  });

  it("keeps the answer shown and says so when the save fails", async () => {
    setHouseholdReply.mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await open(read(), link("yes"));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again."));
    expect(screen.queryByTestId("answer-folded")).toBeNull();
  });

  it("saves a second link opened over the first", async () => {
    await open(read(), link("maybe"));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledTimes(1));
    await screen.rerender(page(link("no", [], 2)));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenLastCalledWith(viewer, plain, ["me"], "no"));
  });

  it("saves a second link while the first is still saving, though the page still shows its answer", async () => {
    let land!: () => void;
    setHouseholdReply.mockImplementationOnce(() => new Promise((resolve) => (land = () => resolve({ ok: true }))));
    await open(read({ mine: "no" }), link("maybe"));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledTimes(1));
    await screen.rerender(page(link("no", [], 2)));
    await screen.findByText("Potluck Dinner");
    land();
    await waitFor(() => expect(setHouseholdReply).toHaveBeenLastCalledWith(viewer, plain, ["me"], "no"));
    expect(setHouseholdReply).toHaveBeenCalledTimes(2);
  });
});

describe("an emailed answer for an event already open", () => {
  it("is compared with the answer as it is now, not as the screen last read it", async () => {
    await open(read({ mine: "yes" }), { ...link(null), opened: 0 });
    // Changed on the web since.
    readEvent.mockResolvedValue(read({ mine: "no" }));
    await screen.rerender(page(link("yes")));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["me"], "yes"));
  });

  it.each<[string, RsvpStatus, boolean]>([
    ["saved when it differs from", "maybe", true],
    ["left alone when it matches", "yes", false],
  ])("waits over a page kept from an earlier opening, and is %s the answer as it is now", async (_name, now, saves) => {
    await open(read({ mine: "no" }), { ...link(null), opened: 0 });
    await screen.unmount();
    let land!: (value: EventDetailRead) => void;
    readEvent.mockReturnValue(new Promise((resolve) => (land = resolve)));
    const opened = link("yes");
    await render(page(opened));
    expect(screen.getByText("Potluck Dinner")).toBeTruthy();
    expect(screen.getByLabelText("Loading your answer")).toBeTruthy();
    expect(setHouseholdReply).not.toHaveBeenCalled();
    await act(async () => land(read({ mine: now })));
    await waitFor(() => expect(opened.take).toHaveBeenCalled());
    expect(setHouseholdReply.mock.calls).toEqual(saves ? [[viewer, plain, ["me"], "yes"]] : []);
  });
});

describe("a link to answer for the household", () => {
  it("chooses the people it names, open to answer, and saves nothing itself", async () => {
    await open(read({ mine: "yes" }), link(null, ["chloe", "a-stranger"]));
    expect(chosen()).toEqual(["Chloe Mockingham"]);
    expect(screen.queryByTestId("answer-folded")).toBeNull();
    expect(setHouseholdReply).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Going" }));
    await waitFor(() => expect(setHouseholdReply).toHaveBeenCalledWith(viewer, plain, ["chloe"], "yes"));
  });

  it("leaves a later quick Going to the member alone", async () => {
    const opened = link(null, ["chloe"]);
    await open(read(), opened);
    expect(chosen()).toEqual(["Chloe Mockingham"]);
    await screen.rerender(page(opened, 1));
    expect(chosen()).toEqual(["You"]);
  });

  it("chooses the member when it names nobody in their household", async () => {
    await open(read(), link(null, ["a-stranger"]));
    expect(chosen()).toEqual(["You"]);
  });
});
