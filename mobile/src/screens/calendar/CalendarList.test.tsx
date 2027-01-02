import { act, fireEvent, render, screen, within } from "@testing-library/react-native";
import { useRouter } from "expo-router";
import { Alert } from "react-native";

import { NO_LIST_SPOTS, type ListSpots } from "@/data/eventSpots";
import { NO_EVERY_DATE_READ } from "@/data/everyDate";
import type { Event, GroupMembership, Viewer } from "@/data/types";
import { GroupContext } from "@/member/GroupContext";
import { publishReply, replyChanges } from "@/member/replyChanges";
import { backend } from "@/services";
import type { ReplyRow } from "@/shared/replies";

import { CalendarList } from "./CalendarList";

const mockFocusEffects = new Set<() => void>();
const focus = () => act(async () => [...mockFocusEffects].forEach((effect) => effect()));
jest.mock("@/data/photoLinks", () => ({ usePhotoLinkState: () => null, usePhotoLink: () => null }));
jest.mock("expo-router", () => ({
  useRouter: jest.fn(),
  useIsFocused: jest.fn(() => true),
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = jest.requireActual("react");
    useEffect(() => {
      mockFocusEffects.add(effect);
      return () => void mockFocusEffects.delete(effect);
    }, [effect]);
  },
}));
jest.mock("expo-symbols", () => ({ SymbolView: () => null }));
jest.mock("@/services", () => ({
  backend: { upcomingEvents: jest.fn(), ownReplies: jest.fn(), formEventIds: jest.fn(), listSpots: jest.fn(), everyDateAnswers: jest.fn(), setReply: jest.fn(), setEveryDate: jest.fn() },
}));
jest.mock("@/screens/EventDetail", () => ({ EventDetail: () => null }));
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

const ZONE = "America/New_York";
const viewer = { userId: "u1", orgId: "o1", timeZone: ZONE } as Viewer;
const a = { groupId: "g1", name: "Tuesday group", isLeader: false, permissions: [], color: "#B85C38" } as GroupMembership;
const b = { groupId: "g2", name: "Sunday class", isLeader: false, permissions: [], color: "#2F6E45" } as GroupMembership;
const push = jest.fn();
jest.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);

const event = (id: string, group_id: string, title: string, start_time: string, more: Partial<Event> = {}) =>
  ({
    id,
    group_id,
    title,
    start_time,
    end_time: null,
    location: null,
    is_rsvp_enabled: true,
    series_id: null,
    series_occurrence_date: null,
    ...more,
  }) as Event;

// 7:00 PM on March 4 and 5 in New York.
const study = event("s1", "g1", "Weekly study", "2099-03-05T00:00:00Z", { recurrence_frequency: "weekly" });
const klass = event("c1", "g2", "Sunday class meets", "2099-03-06T00:00:00Z");
const picnic = event("p1", "g1", "Picnic", "2099-03-07T00:00:00Z", { is_rsvp_enabled: false });
const studyRow = `list-row-s1|${study.start_time}`;

async function renderList(
  groups: GroupMembership[] = [a],
  replies: ReplyRow[] = [],
  visible: ReadonlySet<string> = new Set(groups.map((g) => g.groupId)),
) {
  jest
    .mocked(backend.upcomingEvents)
    .mockImplementation(async (_viewer, groupId) => [study, klass, picnic].filter((e) => e.group_id === groupId));
  jest.mocked(backend.ownReplies).mockResolvedValue(replies);
  const tree = (shown: ReadonlySet<string>) => (
    <GroupContext.Provider value={{ viewer, group: a }}>
      <CalendarList top={null} groups={groups} visibleGroupIds={shown} showGroupName={groups.length > 1} />
    </GroupContext.Provider>
  );
  const view = await render(tree(visible));
  await act(async () => {});
  return { show: (shown: ReadonlySet<string>) => view.rerender(tree(shown)) };
}

const selected = (row: string, status: string) =>
  within(screen.getByTestId(row)).getByTestId(`list-reply-${status}`).props.accessibilityState.selected as boolean;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useRouter).mockReturnValue({ push } as unknown as ReturnType<typeof useRouter>);
  jest.mocked(backend.setReply).mockResolvedValue({ ok: true });
  jest.mocked(backend.formEventIds).mockResolvedValue([]);
  jest.mocked(backend.listSpots).mockResolvedValue(NO_LIST_SPOTS);
  jest.mocked(backend.everyDateAnswers).mockResolvedValue(NO_EVERY_DATE_READ);
  mockFocusEffects.clear();
  replyChanges.set(null);
});

describe("the List for one group", () => {
  it("offers a reply on a date that takes replies, with the member's answer chosen", async () => {
    await renderList([a], [{ event_id: "s1", user_id: "u1", status: "maybe", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    expect(selected(studyRow, "maybe")).toBe(true);
    expect(selected(studyRow, "yes")).toBe(false);
    expect(within(screen.getByTestId(`list-row-p1|${picnic.start_time}`)).queryByTestId("list-reply-yes")).toBeNull();
    expect(screen.queryByText(/Tuesday group ·/)).toBeNull();
  });

  it("saves a reply with the write the event's page uses, and shows it", async () => {
    await renderList();
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, "yes");
    expect(selected(studyRow, "yes")).toBe(true);
  });

  it("tells Home and an open event page of a reply saved on its row", async () => {
    await renderList();
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-maybe"));
    await act(async () => {});
    expect(replyChanges.get()).toMatchObject({ eventId: "s1", date: "2099-03-04", status: "maybe" });
    expect(selected(studyRow, "maybe")).toBe(true);
  });

  it("shows a reply saved elsewhere on the phone on its row", async () => {
    await renderList();
    await act(async () => publishReply({ eventId: "s1", date: "2099-03-04", status: "no" }));
    expect(selected(studyRow, "no")).toBe(true);
    await act(async () => publishReply({ eventId: "s1", date: "2099-03-04", status: null }));
    expect(selected(studyRow, "no")).toBe(false);
  });

  it.each([
    ["the event's form has something to answer", ["s1"]],
    ["it couldn't be read which events do", null],
  ])("opens the event with Going picked, and saves nothing, when %s", async (_, ids) => {
    jest.mocked(backend.formEventIds).mockResolvedValue(ids);
    await renderList();
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}&answer=yes`);
    expect(backend.setReply).not.toHaveBeenCalled();
    expect(selected(studyRow, "yes")).toBe(false);
  });

  it("opens the event when it has come to need its form since the list loaded", async () => {
    await renderList();
    jest.mocked(backend.formEventIds).mockResolvedValue(["s1"]);
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}&answer=yes`);
    expect(backend.setReply).not.toHaveBeenCalled();
    expect(selected(studyRow, "yes")).toBe(false);
  });

  it("still saves Maybe, and clears Going, from the row of an event that opens its form", async () => {
    jest.mocked(backend.formEventIds).mockResolvedValue(["s1"]);
    await renderList([a], [{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenLastCalledWith(viewer, study, null);
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-maybe"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenLastCalledWith(viewer, study, "maybe");
    expect(push).not.toHaveBeenCalled();
  });

  it("clears the answer when it is chosen again", async () => {
    await renderList([a], [{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, null);
    expect(selected(studyRow, "yes")).toBe(false);
  });

  it("goes back to the earlier answer and says so when the save fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    jest.mocked(backend.setReply).mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await renderList([a], [{ event_id: "s1", user_id: "u1", status: "maybe", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-no"));
    await act(async () => {});
    expect(alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again.");
    expect(selected(studyRow, "maybe")).toBe(true);
    expect(selected(studyRow, "no")).toBe(false);
  });

  it("opens the event from its title, apart from the reply", async () => {
    await renderList();
    await fireEvent.press(screen.getByText("Weekly study"));
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}`);
    expect(backend.setReply).not.toHaveBeenCalled();
  });

  it("reads the member's replies again when the screen comes back into view", async () => {
    await renderList();
    expect(selected(studyRow, "yes")).toBe(false);
    jest.mocked(backend.ownReplies).mockResolvedValue([{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    // The first focus is the screen opening, which its own read covers.
    await focus();
    expect(backend.ownReplies).toHaveBeenCalledTimes(1);
    await focus();
    expect(selected(studyRow, "yes")).toBe(true);
    // Spot limits are read for the events on screen, not for the empty list of the first render.
    expect(backend.listSpots).toHaveBeenLastCalledWith(viewer, expect.arrayContaining([study]));
  });

  it("keeps a reply saved while an earlier read of the replies was still on its way", async () => {
    await renderList();
    await focus();
    let land: (rows: ReplyRow[]) => void = () => {};
    jest.mocked(backend.ownReplies).mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await focus();
    const saved: ReplyRow[] = [{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }];
    jest.mocked(backend.ownReplies).mockResolvedValue(saved);

    const reads = jest.mocked(backend.ownReplies).mock.calls.length;
    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(selected(studyRow, "yes")).toBe(true);

    // The read that began before the save answers with nothing, so one asked after the save took its place.
    await act(async () => land([]));
    expect(selected(studyRow, "yes")).toBe(true);
    expect(jest.mocked(backend.ownReplies).mock.calls.length).toBe(reads + 1);
  });

  it("keeps the answer of the read begun last when an earlier read lands after it", async () => {
    await renderList();
    await focus();
    let land: (rows: ReplyRow[]) => void = () => {};
    jest.mocked(backend.ownReplies).mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await focus();
    jest.mocked(backend.ownReplies).mockResolvedValue([{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);
    await focus();
    expect(selected(studyRow, "yes")).toBe(true);

    await act(async () => land([]));
    expect(selected(studyRow, "yes")).toBe(true);
  });

  it("shows a reply still saving over a read that began before it, and keeps it once saved", async () => {
    await renderList();
    await focus();
    let land: (rows: ReplyRow[]) => void = () => {};
    jest.mocked(backend.ownReplies).mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    await focus();
    let save: (result: { ok: true }) => void = () => {};
    jest.mocked(backend.setReply).mockReturnValueOnce(new Promise((resolve) => (save = resolve)));
    jest.mocked(backend.ownReplies).mockResolvedValue([{ event_id: "s1", user_id: "u1", status: "yes", occurrence_date: "2099-03-04", waiting_order: null, from_series: false }]);

    await fireEvent.press(within(screen.getByTestId(studyRow)).getByTestId("list-reply-yes"));
    const reads = jest.mocked(backend.ownReplies).mock.calls.length;
    await act(async () => land([]));
    expect(jest.mocked(backend.ownReplies).mock.calls.length).toBe(reads);
    expect(selected(studyRow, "yes")).toBe(true);

    await act(async () => save({ ok: true }));
    expect(selected(studyRow, "yes")).toBe(true);
  });

  it("fails as a whole when the replies can't be read, never showing every date as unanswered", async () => {
    jest.mocked(backend.upcomingEvents).mockResolvedValue([study]);
    jest.mocked(backend.ownReplies).mockRejectedValue(new Error("boom"));
    await render(
      <GroupContext.Provider value={{ viewer, group: a }}>
        <CalendarList top={null} groups={[a]} visibleGroupIds={new Set(["g1"])} showGroupName={false} />
      </GroupContext.Provider>,
    );
    await act(async () => {});
    expect(screen.getByText("Couldn’t load the calendar.")).toBeTruthy();
    expect(screen.queryByText("Weekly study")).toBeNull();
  });
});

describe("the List for all groups", () => {
  it("shows every group's dates in start order, each named for its group", async () => {
    await renderList([a, b]);
    expect(jest.mocked(backend.upcomingEvents).mock.calls.map(([, groupId]) => groupId)).toEqual(["g1", "g2"]);
    const titles = screen.getAllByText(/^(Weekly study|Sunday class meets|Picnic)$/).map((node) => node.props.children as string);
    expect(titles).toEqual(["Weekly study", "Sunday class meets", "Picnic"]);
    expect(screen.getByText(/^Sunday class · /)).toBeTruthy();
    expect(screen.getAllByText(/^Tuesday group · /)).toHaveLength(2);
  });

  it("hides a group's dates when the Showing row turns it off, without reading again", async () => {
    const { show } = await renderList([a, b]);
    await show(new Set(["g1"]));
    expect(screen.queryByText("Sunday class meets")).toBeNull();
    expect(screen.getByText("Weekly study")).toBeTruthy();
    await show(new Set(["g1", "g2"]));
    expect(screen.getByText("Sunday class meets")).toBeTruthy();
    expect(backend.upcomingEvents).toHaveBeenCalledTimes(2);
  });

  it("opens another group's event in that group, and replies to it with its own event", async () => {
    await renderList([a, b]);
    await fireEvent.press(screen.getByText("Sunday class meets"));
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/in/g2/c1?occurrence=${encodeURIComponent(klass.start_time)}`);
    await fireEvent.press(within(screen.getByTestId(`list-row-c1|${klass.start_time}`)).getByTestId("list-reply-maybe"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, klass, "maybe");
  });

  it("says so when every group is hidden", async () => {
    await renderList([a, b], [], new Set());
    expect(screen.getByText("No upcoming events.")).toBeTruthy();
  });
});

describe("a date with a spot limit on the List", () => {
  const key = { event_id: "s1", occurrence_date: "2099-03-04" };
  const listSpots = (taken: number, waitingAt: number | null = null): ListSpots => ({
    settings: { s1: { spot_limit: 3, reply_by: null } },
    read: {
      spots: [{ ...key, taken, waiting: 0 }],
      positions: waitingAt === null ? [] : [{ ...key, profile_id: "u1", first_name: "Maya", position: waitingAt, from_series: false }],
      hostedIds: [],
    },
  });
  const row = () => within(screen.getByTestId(studyRow));
  const busy = () => row().getByTestId("list-reply-yes").props.accessibilityState.busy as boolean;

  it("shows a Going as saving until it is known to wait, then its place", async () => {
    jest.mocked(backend.listSpots).mockResolvedValue(listSpots(3));
    await renderList();
    expect(row().getByText("Full")).toBeTruthy();
    let land: (rows: ReplyRow[]) => void = () => {};
    jest.mocked(backend.ownReplies).mockReturnValueOnce(new Promise((resolve) => (land = resolve)));
    jest.mocked(backend.listSpots).mockResolvedValue(listSpots(3, 1));
    await fireEvent.press(row().getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, "yes");
    expect(busy()).toBe(true);
    expect(screen.queryByText("You’re going.")).toBeNull();
    await act(async () => land([{ ...key, user_id: "u1", status: "yes", waiting_order: 1, from_series: false }]));
    expect(busy()).toBe(false);
    expect(row().getByText("You’re number 1 on the waiting list.")).toBeTruthy();
    expect(screen.queryByText("You’re going.")).toBeNull();
  });

  it("still says Full when a reply saved elsewhere reads the rows again and the places can't be read", async () => {
    jest.mocked(backend.listSpots).mockResolvedValue(listSpots(3));
    await renderList();
    expect(row().getByText("Full")).toBeTruthy();
    jest.mocked(backend.listSpots).mockResolvedValue({
      ...listSpots(3),
      read: { spots: [], positions: [], hostedIds: [], unreadParts: ["spots", "positions"] },
    });
    await act(async () => publishReply({ eventId: "s1", date: null, from: "elsewhere" }));
    expect(backend.listSpots).toHaveBeenCalledTimes(2);
    expect(row().getByText("Full")).toBeTruthy();
  });

  it("loads the list again when the saved answer can't be read back", async () => {
    jest.mocked(backend.listSpots).mockResolvedValue(listSpots(1));
    await renderList();
    const loads = jest.mocked(backend.upcomingEvents).mock.calls.length;
    jest.mocked(backend.ownReplies).mockRejectedValueOnce(new Error("boom"));
    await fireEvent.press(row().getByTestId("list-reply-yes"));
    await act(async () => {});
    expect(jest.mocked(backend.upcomingEvents).mock.calls.length).toBe(loads + 1);
  });
});

describe("the choice for every date on a List row", () => {
  const everyDate = (statuses: Record<string, string> = {}, askingIds: string[] = []) => ({
    answers: Object.entries(statuses).map(([profile_id, status]) => ({ event_id: "s1", profile_id, first_name: "Chloe", status })),
    repeatingIds: ["s1"],
    askingIds,
  });
  const inRow = () => within(screen.getByTestId(studyRow));
  const every = (status: string) => inRow().getByTestId(`every-date-${status}`);
  const own = (status: "yes" | "no", from_series: boolean): ReplyRow => ({
    event_id: "s1", user_id: "u1", status, occurrence_date: "2099-03-04", waiting_order: null, from_series,
  });

  beforeEach(() => {
    jest.mocked(backend.setEveryDate).mockResolvedValue({ ok: true, refused: [] });
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });

  it("shows only on a repeating event, and not when its answers couldn't be read", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ chloe: "yes" }));
    await renderList([a, b]);
    expect(screen.getAllByText("Every date")).toHaveLength(1);
    expect(every("yes").props.accessibilityState.selected).toBe(false);
    expect(inRow().getByText("Going to every date: Chloe")).toBeTruthy();
    await screen.unmount();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue({ ...everyDate(), answers: null });
    await renderList();
    expect(screen.queryByText("Every date")).toBeNull();
  });

  it("keeps the household's answers, and which events open a form, when a return to the page can't read them", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ chloe: "yes" }));
    await renderList();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue({ ...everyDate(), answers: null });
    jest.mocked(backend.formEventIds).mockResolvedValue(null);
    // The first is the page opening, which has read already.
    await focus();
    await focus();
    expect(backend.everyDateAnswers).toHaveBeenCalledTimes(2);
    expect(inRow().getByText("Going to every date: Chloe")).toBeTruthy();
    jest.mocked(backend.formEventIds).mockResolvedValue([]);
    await fireEvent.press(inRow().getByTestId("list-reply-yes"));
    await act(async () => {});
    // One that couldn't be read would open the event instead.
    expect(push).not.toHaveBeenCalled();
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, "yes");
  });

  it("keeps them when a reply saved elsewhere reads the rows again and they can't be read", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ chloe: "yes" }));
    await renderList();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue({ ...everyDate(), answers: null });
    await act(async () => publishReply({ eventId: "s1", date: null, from: "elsewhere" }));
    expect(backend.everyDateAnswers).toHaveBeenCalledTimes(2);
    expect(inRow().getByText("Going to every date: Chloe")).toBeTruthy();
  });

  it("offers no choice for every date after one was saved here and the answers can't be read", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate());
    await renderList();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue({ ...everyDate(), answers: null });
    await fireEvent.press(every("no"));
    await act(async () => {});
    expect(screen.queryByText("Every date")).toBeNull();
  });

  it("doesn't go back to the answer from before when one was saved here and only some answers can be read", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "no" }));
    await renderList();
    expect(every("no").props.accessibilityState.selected).toBe(true);
    // As when the series of a date edited on its own can't be read.
    const partly = { ...everyDate({ u1: "yes" }), unreadParts: ["answers", "repeatingIds", "askingIds"] };
    jest.mocked(backend.everyDateAnswers).mockResolvedValueOnce(everyDate({ u1: "no" })).mockResolvedValue(partly);
    await fireEvent.press(every("yes"));
    await act(async () => {});
    expect(backend.setEveryDate).toHaveBeenCalledWith(viewer, study, ["u1"], "yes");
    expect(screen.queryByText("Every date")).toBeNull();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "yes" }));
    await act(async () => publishReply({ eventId: "s1", date: null, from: "elsewhere" }));
    expect(every("yes").props.accessibilityState.selected).toBe(true);
  });

  it("reads again after a date is cleared where the answers for every date couldn't be read", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue({ ...everyDate(), answers: null });
    await renderList([a], [own("no", false)]);
    jest.mocked(backend.ownReplies).mockResolvedValue([own("yes", true)]);
    await fireEvent.press(inRow().getByTestId("list-reply-no"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, null);
    expect(selected(studyRow, "yes")).toBe(true);
  });

  it("saves for the member alone, then reads what every row says now", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate());
    await renderList();
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "yes" }));
    jest.mocked(backend.ownReplies).mockResolvedValue([own("yes", true)]);
    await fireEvent.press(every("yes"));
    await act(async () => {});
    expect(backend.setEveryDate).toHaveBeenCalledWith(viewer, study, ["u1"], "yes");
    expect(every("yes").props.accessibilityState).toMatchObject({ selected: true, disabled: false });
    expect(selected(studyRow, "yes")).toBe(true);
    expect(inRow().getByText("From your answer for every date")).toBeTruthy();
    expect(replyChanges.get()).toMatchObject({ eventId: "s1", date: null });
  });

  it("clears the member's own when it is selected", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "no", chloe: "no" }));
    await renderList();
    expect(inRow().getByText("Can’t go to every date: You and Chloe")).toBeTruthy();
    await fireEvent.press(every("no"));
    await act(async () => {});
    expect(backend.setEveryDate).toHaveBeenCalledWith(viewer, study, ["u1"], null);
  });

  it("opens the event with Going to every date picked when it asks for anything, and saves Can't go at once", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({}, ["s1"]));
    await renderList();
    await fireEvent.press(every("yes"));
    await act(async () => {});
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}&answer=every`);
    expect(backend.setEveryDate).not.toHaveBeenCalled();
    await fireEvent.press(every("no"));
    await act(async () => {});
    expect(backend.setEveryDate).toHaveBeenCalledWith(viewer, study, ["u1"], "no");
  });

  it("opens the event for a question added since the list loaded, instead of saving", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate());
    await renderList();
    jest.mocked(backend.everyDateAnswers).mockResolvedValueOnce(everyDate({}, ["s1"]));
    await fireEvent.press(every("yes"));
    await act(async () => {});
    expect(push).toHaveBeenCalledWith(`/g/g1/calendar/s1?occurrence=${encodeURIComponent(study.start_time)}&answer=every`);
    expect(backend.setEveryDate).not.toHaveBeenCalled();
    expect(every("yes").props.accessibilityState).toMatchObject({ selected: false, disabled: false });
  });

  it("says so when it isn't saved, and shows what it did before", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "no" }));
    jest.mocked(backend.setEveryDate).mockResolvedValue({ ok: false, message: "Couldn't save your reply. Try again." });
    await renderList();
    await fireEvent.press(every("yes"));
    await act(async () => {});
    expect(Alert.alert).toHaveBeenCalledWith("Not saved", "Couldn't save your reply. Try again.");
    expect(every("no").props.accessibilityState).toMatchObject({ selected: true, disabled: false });
  });

  it("leaves a date it answered alone when that answer is tapped, and a cleared date goes back to it", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "yes" }));
    await renderList([a], [own("yes", true)]);
    await fireEvent.press(inRow().getByTestId("list-reply-yes"));
    expect(backend.setReply).not.toHaveBeenCalled();
    await screen.unmount();
    await renderList([a], [own("no", false)]);
    jest.mocked(backend.ownReplies).mockResolvedValue([own("yes", true)]);
    await fireEvent.press(inRow().getByTestId("list-reply-no"));
    await act(async () => {});
    expect(backend.setReply).toHaveBeenCalledWith(viewer, study, null);
    expect(selected(studyRow, "yes")).toBe(true);
    expect(replyChanges.get()).toMatchObject({ eventId: "s1", date: null });
  });

  it("shows on a date the nightly fill hasn't reached, unless the event has a spot limit", async () => {
    jest.mocked(backend.everyDateAnswers).mockResolvedValue(everyDate({ u1: "yes" }));
    await renderList();
    expect(selected(studyRow, "yes")).toBe(true);
    await screen.unmount();
    jest.mocked(backend.listSpots).mockResolvedValue({ ...NO_LIST_SPOTS, settings: { s1: { spot_limit: 5, reply_by: null } } });
    await renderList();
    expect(selected(studyRow, "yes")).toBe(false);
  });
});
