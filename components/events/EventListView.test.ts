// @vitest-environment jsdom
import { act, createElement, type ReactNode, type Ref } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expandOccurrences } from "@/lib/recurrence";
import type { ReplyRow } from "@/lib/events/replies";
import { NO_SPOTS_READ, spotsLine, type DateSpots, type SpotSettings, type SpotsRead } from "@/lib/events/spots";
import type { MeetingDetails } from "@/lib/meetings";
import type { CoversById } from "@/lib/events/coverPhotoReads";
import { NO_EVERY_DATE_READ, type EveryDateRead } from "@/lib/events/everyDateReads";
import type { Event } from "@/lib/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/link", () => ({
  default: ({ href, children, ref, ...rest }: { href: string; children: ReactNode; ref?: Ref<HTMLAnchorElement> }) =>
    createElement("a", { href, ref, ...rest }, children),
}));
const notesAdded: (string | null | undefined)[] = [];
vi.mock("@/components/events/AddToCalendarButton", () => ({
  AddToCalendarButton: ({ description }: { description?: string | null }) => {
    notesAdded.push(description);
    return null;
  },
}));
vi.mock("@/components/events/CalendarToolbar", () => ({ CalendarToolbar: () => null }));
vi.mock("@/components/events/RsvpControl", () => ({
  RsvpControl: ({
    eventId,
    occurrenceDate,
    currentStatus,
    isWaiting,
    spots,
    formHref,
  }: {
    eventId: string;
    occurrenceDate: string;
    currentStatus: string | null;
    isWaiting: boolean;
    spots: DateSpots;
    formHref?: string;
  }) => {
    const facts = [spots.left !== null && spotsLine(spots.left), spots.replyBy, spots.closed && "closed", isWaiting && "waiting"];
    return createElement(
      "output",
      { "data-event": eventId, "data-date": occurrenceDate, "data-form": formHref },
      [currentStatus ?? "none", ...facts.filter(Boolean)].join(", "),
    );
  },
}));

vi.mock("@/components/events/EveryDateControl", () => ({
  EveryDateControl: ({ eventId, answers, formHref }: { eventId: string; answers: { profile_id: string }[]; formHref?: string }) =>
    createElement("i", { "data-every": eventId, "data-form": formHref }, answers.map((a) => a.profile_id).join(",")),
}));

const { EventListView, LIST_PAGE } = await import("./EventListView");

const ZONE = "America/New_York";
const SUNDAYS = {
  id: "sunday-class",
  title: "Sunday Class",
  description: null,
  location: "Room 242",
  start_time: "2031-11-02T14:30:00Z",
  end_time: "2031-11-02T15:30:00Z",
  created_by: null,
  created_at: "2031-01-01T00:00:00Z",
  calendar_id: null,
  group_id: "b",
  is_rsvp_enabled: true,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "count",
  recurrence_count: 25,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  is_cancelled: false,
} as Event;
const dates = expandOccurrences(SUNDAYS, ZONE, undefined, new Date("2033-01-01T00:00:00Z"));
const groups = [{ id: "b", name: "Group B", color: "#B5532E", canManage: false }];

let mounted: { root: Root; container: HTMLElement } | null = null;

async function mount(
  replies: ReplyRow[] = [],
  events: Event[] = dates,
  createHref: string | null = null,
  seriesById: ReadonlyMap<string, MeetingDetails & SpotSettings & Pick<Event, "recurrence_frequency" | "is_rsvp_enabled">> = new Map(),
  formEventIds: string[] | null = [],
  spotsRead: SpotsRead = NO_SPOTS_READ,
  everyDateRead: EveryDateRead = NO_EVERY_DATE_READ,
  canManage = false,
  covers: CoversById = {},
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  await act(async () => {
    root.render(
      createElement(EventListView, {
        groups: groups.map((g) => ({ ...g, canManage })),
        events,
        replies,
        formEventIds,
        everyDateRead,
        spotsRead,
        covers,
        readAt: "2031-10-01T00:00:00Z",
        userId: "me",
        createHref,
        timeZone: ZONE,
        viewSwitch: null,
        seriesById,
      }),
    );
  });
  const cards = () => Array.from(container.querySelectorAll("[data-date]"));
  const more = () =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Show more dates");
  return {
    container,
    cards,
    replies: () => cards().map((c) => [c.getAttribute("data-date"), c.textContent]),
    controls: () => cards().map((c) => [c.getAttribute("data-event"), c.getAttribute("data-date"), c.textContent]),
    more,
    async showMore() {
      await act(async () => {
        more()?.click();
      });
    },
  };
}

afterEach(async () => {
  if (!mounted) return;
  const { root, container } = mounted;
  await act(async () => root.unmount());
  container.remove();
  mounted = null;
  notesAdded.length = 0;
});

describe("EventListView", () => {
  it("offers Add event in the empty state when given a link", async () => {
    const view = await mount([], [], "/g/b/events/new");
    const links = Array.from(view.container.querySelectorAll("a")).filter((a) => a.textContent === "Add event");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/g/b/events/new"]);
  });

  it("shows a page of dates and adds a page each time Show more dates is pressed", async () => {
    const view = await mount();
    expect(view.cards()).toHaveLength(LIST_PAGE);
    await view.showMore();
    expect(view.cards()).toHaveLength(2 * LIST_PAGE);
    await view.showMore();
    expect(view.cards()).toHaveLength(dates.length);
    expect(view.more()).toBeUndefined();
  });

  it("reaches a date in a later month and moves focus to the first date added", async () => {
    const view = await mount();
    expect(view.container.textContent).not.toContain("Sunday, January 11, 2032");
    await view.showMore();
    expect(view.container.textContent).toContain("Sunday, January 11, 2032");
    expect(document.activeElement?.textContent).toBe("Sunday Class");
    const titles = Array.from(view.container.querySelectorAll("a")).filter((a) => a.textContent === "Sunday Class");
    expect(document.activeElement).toBe(titles[LIST_PAGE]);
  });

  it("gives each date the reply for that date only", async () => {
    const view = await mount([
      { event_id: "sunday-class", user_id: "me", status: "no", occurrence_date: "2031-11-02", waiting_order: null, from_series: false },
      { event_id: "sunday-class", user_id: "me", status: "yes", occurrence_date: "2031-11-16", waiting_order: null, from_series: false },
      { event_id: "sunday-class", user_id: "someone-else", status: "maybe", occurrence_date: "2031-11-09", waiting_order: null, from_series: false },
    ]);
    expect(view.replies().slice(0, 4)).toEqual([
      ["2031-11-02", "no"],
      ["2031-11-09", "none"],
      ["2031-11-16", "yes"],
      ["2031-11-23", "none"],
    ]);
  });

  it("gives each date its own spots, with an edited date on its series' limit, and marks a waiting answer", async () => {
    const limited = { ...SUNDAYS, spot_limit: 10 } as Event;
    const edited = {
      ...SUNDAYS,
      id: "edited",
      spot_limit: null,
      start_time: "2031-11-16T18:00:00Z",
      recurrence_frequency: null,
      series_id: "sunday-class",
      series_occurrence_date: "2031-11-16T14:30:00Z",
    } as Event;
    const taken = (occurrence_date: string, n: number) => ({ event_id: "sunday-class", occurrence_date, taken: n, waiting: 0 });
    const view = await mount(
      [{ event_id: "sunday-class", user_id: "me", status: "yes", occurrence_date: "2031-11-02", waiting_order: 4, from_series: false }],
      [{ ...dates[0], spot_limit: 10 } as Event, { ...dates[1], spot_limit: 10 } as Event, edited],
      null,
      new Map([["sunday-class", limited]]),
      [],
      { ...NO_SPOTS_READ, spots: [taken("2031-11-02", 10), taken("2031-11-16", 9)] },
    );
    expect(view.replies()).toEqual([
      ["2031-11-02", "yes, Full, waiting"],
      ["2031-11-09", "none, 10 spots left"],
      ["2031-11-16", "none, 1 spot left"],
    ]);
  });

  it("saves a date edited on its own against its series and its series day", async () => {
    // Moved from Sunday morning to Monday evening: its own id and start differ from the series'.
    const moved = {
      ...SUNDAYS,
      id: "moved-sunday",
      start_time: "2031-11-10T23:00:00Z",
      end_time: "2031-11-11T00:00:00Z",
      recurrence_frequency: null,
      recurrence_end_mode: null,
      recurrence_count: null,
      series_id: "sunday-class",
      series_occurrence_date: "2031-11-09T14:30:00Z",
    } as Event;
    const view = await mount(
      [
        { event_id: "moved-sunday", user_id: "me", status: "maybe", occurrence_date: "2031-11-09", waiting_order: null, from_series: false },
        { event_id: "sunday-class", user_id: "me", status: "no", occurrence_date: "2031-11-09", waiting_order: null, from_series: false },
      ],
      [dates[0], moved, dates[2]],
    );
    expect(view.controls()).toEqual([
      ["sunday-class", "2031-11-02", "none"],
      ["sunday-class", "2031-11-09", "maybe"],
      ["sunday-class", "2031-11-16", "none"],
    ]);
  });

  it("keeps each shown date's date, time and place", async () => {
    const view = await mount([], dates.slice(0, 2));
    const text = view.container.textContent ?? "";
    expect(text).toContain("Sunday, November 2, 2031");
    expect(text).toContain("Sunday, November 9, 2031");
    expect(text).toContain("9:30 AM");
    expect(text).toContain("Room 242");
    expect(view.more()).toBeUndefined();
  });

  it("adds a moved date of a repeating event with the series' meeting", async () => {
    const moved = {
      ...SUNDAYS,
      id: "moved-sunday",
      description: "Moved to Monday",
      start_time: "2031-11-10T23:00:00Z",
      end_time: "2031-11-11T00:00:00Z",
      recurrence_frequency: null,
      series_id: "sunday-class",
      series_occurrence_date: "2031-11-09T14:30:00Z",
      meeting_url: null,
      meeting_id: null,
      meeting_passcode: null,
    } as Event;
    await mount([], [moved], null, new Map([
      ["sunday-class", { meeting_url: "https://zoom.us/j/123", meeting_id: "123", meeting_passcode: "faith", spot_limit: null, reply_by: null, recurrence_frequency: "weekly", is_rsvp_enabled: true }],
    ]));
    expect(notesAdded.at(-1)).toBe(
      "Moved to Monday\n\nOnline meeting\nJoin: https://zoom.us/j/123\nMeeting ID: 123\nPasscode: faith",
    );
  });
});

describe("EventListView every date", () => {
  const moved = { ...SUNDAYS, id: "moved", series_id: SUNDAYS.id, series_occurrence_date: dates[1].start_time, recurrence_frequency: null } as Event;
  const once = { ...SUNDAYS, id: "once", recurrence_frequency: null } as Event;
  const show = (read: EveryDateRead, events = [dates[0], moved, once], over: Partial<Event> = {}) =>
    mount([], events, null, new Map([[SUNDAYS.id, { ...SUNDAYS, ...over }]]), [], NO_SPOTS_READ, read);
  const choices = (view: Awaited<ReturnType<typeof show>>) =>
    Array.from(view.container.querySelectorAll("[data-every]")).map((c) => [c.getAttribute("data-every"), c.getAttribute("data-form"), c.textContent]);
  const answer = (profile_id: string, status: string) => ({ event_id: SUNDAYS.id, profile_id, first_name: "Ann", status });

  it("offers it on each date of a repeating event, a moved one too, and never on an event with one date", async () => {
    const view = await show({ answers: [answer("c", "no")], askingIds: [] });
    expect(choices(view)).toEqual([[SUNDAYS.id, null, "c"], [SUNDAYS.id, null, "c"]]);
  });

  it("leaves it out on a date that asks for RSVPs while its series doesn't", async () => {
    expect(choices(await show({ answers: [], askingIds: [] }, [moved], { is_rsvp_enabled: false }))).toEqual([]);
  });

  it("opens the date's page with it picked when the event asks for anything", async () => {
    const view = await show({ answers: [], askingIds: [SUNDAYS.id] });
    expect(choices(view).map(([, href]) => href)).toEqual([
      `/g/b/calendar/sunday-class?occurrence=${encodeURIComponent(dates[0].start_time)}&answer=every`,
      "/g/b/calendar/moved?answer=every",
    ]);
  });

  it("leaves it out when the answers couldn't be read", async () => {
    expect(choices(await show({ answers: null, askingIds: [] }))).toEqual([]);
  });

  it("shows the member's own on a date with no row, unless a limit leaves their spot unknown", async () => {
    const read = { answers: [answer("me", "yes")], askingIds: [] };
    expect((await show(read)).replies().map(([, text]) => text)).toEqual(["yes", "yes", "none"]);
    const limited = await show(read, [{ ...dates[0], spot_limit: 5 }, moved], { spot_limit: 5 });
    expect(limited.replies().map(([, text]) => text)).toEqual(["none, 5 spots left", "none, 5 spots left"]);
  });
});

describe("EventListView quick Going", () => {
  const moved = { ...SUNDAYS, id: "moved", series_id: SUNDAYS.id, series_occurrence_date: dates[1].start_time, recurrence_frequency: null } as Event;
  const forms = async (ids: string[] | null) => {
    const view = await mount([], [dates[0], moved], null, new Map(), ids);
    return view.cards().map((c) => c.getAttribute("data-form"));
  };

  it("opens the date's own page for an event that needs its form, a moved date by its series", async () => {
    expect(await forms([SUNDAYS.id])).toEqual([
      `/g/b/calendar/sunday-class?occurrence=${encodeURIComponent(dates[0].start_time)}&answer=yes`,
      "/g/b/calendar/moved?answer=yes",
    ]);
  });

  it("saves in the list for any other event", async () => {
    expect(await forms([])).toEqual([null, null]);
  });

  it("opens the page for every event when which need it can't be read", async () => {
    expect((await forms(null)).every(Boolean)).toBe(true);
  });
});

describe("EventListView with a cancelled date", () => {
  const cancelled = {
    ...dates[1],
    id: "x1",
    series_id: SUNDAYS.id,
    series_occurrence_date: dates[1].start_time,
    recurrence_frequency: null,
    is_cancelled: true,
    date_cancelled_at: "2031-10-01T00:00:00Z",
    event_cancelled_at: null,
  } as Event;

  it("marks the card and leaves only the way to its page", async () => {
    const { container, cards } = await mount([], [dates[0], cancelled]);

    expect(container.textContent?.match(/Cancelled/g)).toHaveLength(1);
    expect(cards()).toHaveLength(1);
    expect(notesAdded).toHaveLength(1);
    expect(container.querySelector(`a[href*="x1"]`)).not.toBeNull();
  });

  it("has no Edit link for someone who manages the calendar, though the dates that are on do", async () => {
    const { container } = await mount([], [dates[0], cancelled], null, new Map(), [], NO_SPOTS_READ, NO_EVERY_DATE_READ, true);
    const edits = Array.from(container.querySelectorAll('a[href*="/edit"]')).map((a) => a.getAttribute("href"));
    expect(edits).toEqual([expect.stringContaining(`/g/b/calendar/${SUNDAYS.id}/edit`)]);
  });
});

describe("EventListView cover photos", () => {
  const COVERS: CoversById = { "sunday-class": { src: "signed", shape: "card", description: "An oak" } };
  const withCovers = (events: Event[], covers: CoversById) =>
    mount([], events, null, new Map(), [], NO_SPOTS_READ, NO_EVERY_DATE_READ, false, covers);
  const images = () => [...mounted!.container.querySelectorAll("img")];

  it("shows the event's photo and reads its description on every date, one saved on its own too", async () => {
    const moved = { ...dates[1], id: "moved", series_id: "sunday-class", recurrence_frequency: null } as Event;
    await withCovers([dates[0], moved], COVERS);
    expect(images().map((img) => [img.getAttribute("src"), img.alt])).toEqual([
      ["signed", "An oak"],
      ["signed", "An oak"],
    ]);
  });

  it("is no taller than the date beside it, and adds nothing to an event without one", async () => {
    await withCovers([dates[0], { ...dates[1], id: "plain" } as Event], COVERS);
    const [img] = images();
    expect(images()).toHaveLength(1);
    expect(img.className).toContain("h-16");
    expect(img.previousElementSibling!.className).toContain("h-16");
  });
});
