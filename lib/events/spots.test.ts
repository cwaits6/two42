import { describe, expect, it } from "vitest";
import {
  dateSpots,
  FULL_HELP,
  LATE_ANSWER,
  LATE_COUNTS,
  MOVED_IN,
  NO_DATE_SPOTS,
  NO_SPOTS_READ,
  placeLines,
  positionLine,
  REPLY_BY_ERROR,
  replyByLine,
  replyRules,
  SPOT_LIMIT_ERROR,
  spotColumns,
  spotDays,
  spotDraftOf,
  spotErrors,
  spotsLine,
  spotsRefusal,
  waitingList,
  type DateSpots,
  type PositionRow,
} from "./spots";

const ZONE = "America/New_York";
const NOW = new Date("2031-11-01T12:00:00Z");
const KEY = { eventId: "e", date: "2031-11-02" };
const place = (profile_id: string, position: number, over: Partial<PositionRow> = {}): PositionRow => ({
  event_id: "e",
  occurrence_date: "2031-11-02",
  profile_id,
  first_name: profile_id,
  position,
  from_series: false,
  ...over,
});

describe("spotDays", () => {
  const week = { from: "2031-10-31", to: "2031-11-09" };
  const moved = (from: string, to: string) => ({ start_time: `${to}T23:00:00Z`, series_occurrence_date: `${from}T23:00:00Z` });

  it("reaches back and ahead to the day each moved date in the range stood on", () => {
    expect(spotDays([moved("2032-01-20", "2031-11-05")], week, ZONE)).toEqual({ from: "2031-10-31", to: "2032-01-20" });
    expect(spotDays([moved("2031-08-05", "2031-11-05")], week, ZONE)).toEqual({ from: "2031-08-05", to: "2031-11-09" });
  });

  it("stays as it is for a date moved out of the range, and for one that never moved", () => {
    const own = { start_time: "2032-02-01T23:00:00Z", series_occurrence_date: null };
    expect(spotDays([moved("2031-11-05", "2032-01-20"), own], week, ZONE)).toEqual(week);
    expect(spotDays([moved("2031-08-05", "2032-01-20")], week, ZONE)).toEqual(week);
    expect(spotDays([moved("2032-01-20", "2031-08-05")], week, ZONE)).toEqual(week);
  });

  it("counts days in the church's zone", () => {
    const late = { start_time: "2031-11-05T23:00:00Z", series_occurrence_date: "2032-01-21T02:00:00Z" };
    expect(spotDays([late], week, ZONE).to).toBe("2032-01-20");
  });
});

describe("dateSpots", () => {
  const spots = (limit: number | null, taken?: number) =>
    dateSpots(
      { spot_limit: limit, reply_by: null },
      KEY,
      { ...NO_SPOTS_READ, spots: taken === undefined ? [] : [{ ...KEY, event_id: "e", occurrence_date: KEY.date, taken, waiting: 0 }] },
      { now: NOW, timeZone: ZONE },
    );

  it("counts down from the limit, and stays at none past a limit lowered since", () => {
    expect([spots(10).left, spots(10, 9).left, spots(8, 10).left, spots(null, 3).left]).toEqual([10, 1, 0, null]);
    expect([0, 1, 4].map(spotsLine)).toEqual(["Full", "1 spot left", "4 spots left"]);
  });

  it("says nothing of the spots when they couldn't be read, and still knows there is a limit", () => {
    const read = dateSpots({ spot_limit: 5, reply_by: null }, KEY, { ...NO_SPOTS_READ, spots: null }, { now: NOW, timeZone: ZONE });
    expect([read.left, read.limited]).toEqual([null, true]);
  });

  it("keeps the rows of its own date and event", () => {
    const read = {
      ...NO_SPOTS_READ,
      positions: [place("me", 1), place("me", 2, { occurrence_date: "2031-11-09" }), place("me", 3, { event_id: "other" })],
    };
    const shown = dateSpots({ spot_limit: 5, reply_by: null }, KEY, read, { now: NOW, timeZone: ZONE });
    expect(shown.positions.map((p) => p.position)).toEqual([1]);
  });

  it("closes at the reply-by time, and names a host only for their event", () => {
    const at = (reply_by: string, hostedIds: string[] = []) =>
      dateSpots({ spot_limit: null, reply_by }, KEY, { ...NO_SPOTS_READ, hostedIds }, { now: NOW, timeZone: ZONE });
    expect(at("2031-11-01T12:00:01Z").closed).toBe(false);
    expect(at("2031-11-01T12:00:00Z").closed).toBe(true);
    expect([at(NOW.toISOString(), ["e"]).isHost, at(NOW.toISOString(), ["other"]).isHost]).toEqual([true, false]);
    expect(replyByLine(at("2031-11-01T21:00:00Z"))).toBe("Reply by Saturday, November 1 at 5:00 PM");
    expect(replyByLine(at("2031-10-31T21:00:00Z"))).toBe(
      "Replies closed on Friday, October 31 at 5:00 PM. You can still change to Can't go or lower your numbers.",
    );
  });
});

describe("placeLines", () => {
  const full: DateSpots = { ...NO_DATE_SPOTS, limited: true, left: 0 };
  const lines = (spots: DateSpots, status: "yes" | "maybe" | null, isWaiting = false) =>
    placeLines(spots, { status, isWaiting }, "me");

  it("says how to join a full date's list only to someone who isn't Going and still can", () => {
    expect(lines(full, null).help).toBe(FULL_HELP);
    expect(lines(full, "maybe").help).toBe(FULL_HELP);
    expect(lines(full, "yes").help).toBeNull();
    expect(lines({ ...full, left: 1 }, null).help).toBeNull();
    expect(lines({ ...full, closed: true }, null).help).toBeNull();
    expect(lines({ ...full, closed: true, isHost: true }, null).help).toBe(FULL_HELP);
  });

  it("gives the member's place, then their household's in list order", () => {
    const positions = [place("Sam", 3), place("me", 2), place("Chloe", 1), place("x", 4, { first_name: " " })];
    expect(lines({ ...full, positions }, "yes", true)).toEqual({
      help: null,
      own: "You're number 2 on the waiting list.",
      household: [
        "Chloe is number 1 on the waiting list.",
        "Sam is number 3 on the waiting list.",
        "Someone in your household is number 4 on the waiting list.",
      ],
    });
  });

  it("says You're going only for a spot on a date with a limit", () => {
    expect(lines(full, "yes").own).toBe(MOVED_IN);
    expect(lines(full, "yes", true).own).toBeNull();
    expect(lines(NO_DATE_SPOTS, "yes").own).toBeNull();
  });

  it("says when a place comes from an answer for every date, to the member alone", () => {
    expect(positionLine(place("Sam", 1, { from_series: true }), true)).toBe(
      "From your answer for every date. You're number 1 on the waiting list.",
    );
    expect(positionLine(place("Sam", 1, { from_series: true }), false)).toBe("Sam is number 1 on the waiting list.");
  });
});

describe("placeLines on a date filled from an answer for every date", () => {
  const every = { isWaiting: false, fromSeries: true };
  const sam = { event_id: "e", occurrence_date: "d", profile_id: "s", first_name: "Sam", position: 1, from_series: true };

  it("says where the answer comes from, with or without a limit", () => {
    expect(placeLines(NO_DATE_SPOTS, { status: "no", ...every }, "me").own).toBe("From your answer for every date");
    expect(placeLines({ ...NO_DATE_SPOTS, limited: true }, { status: "yes", ...every }, "me").own).toBe("From your answer for every date");
    expect(placeLines(NO_DATE_SPOTS, { status: null, ...every }, "me").own).toBeNull();
  });

  it("says it once when the same answer left someone of the household waiting", () => {
    const spots = { ...NO_DATE_SPOTS, limited: true, left: 0, positions: [sam] };
    expect(placeLines(spots, { status: "yes", ...every }, "me")).toEqual({
      help: null,
      own: null,
      household: ["From your answer for every date. Sam is number 1 on the waiting list."],
    });
    expect(placeLines({ ...spots, positions: [{ ...sam, from_series: false }] }, { status: "yes", ...every }, "me")).toEqual({
      help: null,
      own: "From your answer for every date",
      household: ["Sam is number 1 on the waiting list."],
    });
  });
});

describe("replyRules", () => {
  const closed = { closed: true, isHost: false };
  it("leaves everything on until replies close", () => {
    expect(replyRules({ closed: false, isHost: false }, "me", ["me", "kid"], null)).toEqual({ off: [], lowerOnly: false, hostOnly: false });
  });
  it("then turns Going and Maybe off but for the answer held, and lets the counts only go down", () => {
    expect(replyRules(closed, "me", ["me"], null)).toEqual({ off: ["yes", "maybe"], lowerOnly: true, hostOnly: false });
    expect(replyRules(closed, "me", ["me"], "yes").off).toEqual(["maybe"]);
    expect(replyRules(closed, "me", ["me"], "maybe").off).toEqual(["yes"]);
  });
  it("lets a host answer for themselves alone, and not when they aren't chosen", () => {
    const host = { closed: true, isHost: true };
    expect(replyRules(host, "me", ["me"], null)).toEqual({ off: [], lowerOnly: false, hostOnly: false });
    expect(replyRules(host, "me", ["me", "kid"], null)).toEqual({ off: [], lowerOnly: false, hostOnly: true });
    expect(replyRules(host, "me", ["kid"], null)).toEqual({ off: ["yes", "maybe"], lowerOnly: true, hostOnly: false });
  });
});

describe("spotsRefusal", () => {
  it("says how many spots are left", () => {
    expect(["0", "1", "2"].map((left) => spotsRefusal("SP001", left))).toEqual([
      "No spots are left.",
      "Only 1 spot is left.",
      "Only 2 spots are left.",
    ]);
  });
  it("has a line for each late refusal and none for anything else", () => {
    expect([spotsRefusal("RC001", null), spotsRefusal("RC002", null)]).toEqual([LATE_ANSWER, LATE_COUNTS]);
    expect([spotsRefusal("42501", null), spotsRefusal(undefined, undefined), spotsRefusal("SP001", null)]).toEqual([null, null, null]);
  });
});

describe("the event form's two settings", () => {
  const stored = { spot_limit: null, reply_by: null };
  const form = { startAt: "2031-11-02T22:00:00Z", repeats: false, asks: true, timeZone: ZONE, stored };

  it("takes a whole number of 1 or more, or nothing", () => {
    for (const limit of ["", " ", "1", " 12 "]) expect(spotErrors({ limit, replyBy: "" }, form)).toEqual({});
    for (const limit of ["0", "-1", "1.5", "ten"]) {
      expect(spotErrors({ limit, replyBy: "" }, form)).toEqual({ spot_limit: SPOT_LIMIT_ERROR });
    }
    expect(spotColumns({ limit: " 12 ", replyBy: "" }, form)).toEqual({ spot_limit: 12, reply_by: null });
  });

  it("takes a reply-by time before the start, in the church's zone", () => {
    expect(spotErrors({ limit: "", replyBy: "2031-11-02T16:59" }, form)).toEqual({});
    expect(spotErrors({ limit: "", replyBy: "2031-11-02T17:00" }, form)).toEqual({ reply_by: REPLY_BY_ERROR });
    expect(spotColumns({ limit: "", replyBy: "2031-11-01T17:00" }, form).reply_by).toBe("2031-11-01T21:00:00.000Z");
  });

  it("drops the reply-by time of an event that repeats", () => {
    const repeating = { ...form, repeats: true };
    const draft = { limit: "", replyBy: "2032-01-01T10:00" };
    expect(spotErrors(draft, repeating)).toEqual({});
    expect(spotColumns(draft, repeating).reply_by).toBeNull();
  });

  it("keeps the stored values with RSVPs off, save a reply-by time the start has moved before", () => {
    const held = { spot_limit: 8, reply_by: "2031-11-01T21:00:00+00:00" };
    const off = { ...form, asks: false, stored: held };
    expect(spotErrors({ limit: "x", replyBy: "2031-12-01T10:00" }, off)).toEqual({});
    expect(spotColumns({ ...spotDraftOf(held, ZONE), limit: "x" }, off)).toEqual(held);
    expect(spotColumns(spotDraftOf(held, ZONE), { ...off, startAt: "2031-10-30T22:00:00Z" }).reply_by).toBeNull();
  });

  it("keeps the stored instant of a time left alone in the hour that repeats", () => {
    const held = { spot_limit: null, reply_by: "2031-11-02T06:30:00+00:00" };
    expect(spotColumns(spotDraftOf(held, ZONE), { ...form, stored: held }).reply_by).toBe(held.reply_by);
  });
});

describe("waitingList", () => {
  const person = (id: string, family_id: string | null = null) => ({ id, family_id });
  const replies = (held: Record<string, number | null>) =>
    new Map(Object.entries(held).map(([id, waiting_order]) => [id, { waiting_order }]));
  const shown = (list: ReturnType<typeof waitingList<{ id: string; family_id: string | null }>>) =>
    list.entries.map((e) => `${e.number}. ${e.people.map((p) => p.id).join(", ")}`);
  const set = (over: object) => ({ family_id: null, profile_id: null, others_adults: 1, others_kids: 0, childcare_kids: 0, ...over });

  it("gives each answer one line in list order, and counts answers rather than people", () => {
    const list = waitingList(replies({ ann: 9, dana: 4, sam: 4, going: null }), [
      person("ann"),
      person("dana", "f"),
      person("going"),
      person("sam", "f"),
    ]);
    expect([list.size, shown(list)]).toEqual([2, ["1. dana, sam", "2. ann"]]);
  });

  it("gives a hidden person a line of their own under their answer's number", () => {
    const list = waitingList(replies({ hidden: 4, dana: 4, sam: 4 }), [person("hidden"), person("dana", "f"), person("sam", "f")]);
    expect([list.size, shown(list)]).toEqual([1, ["1. dana, sam", "1. hidden"]]);
  });

  it("has no line for someone it can't name, and keeps every number and the size", () => {
    const list = waitingList(replies({ gone: 1, ann: 2, dana: 3, left: 3 }), [person("ann"), person("dana", "f")]);
    expect([list.size, shown(list)]).toEqual([3, ["2. ann", "3. dana"]]);
  });

  it("puts what a household brings under the answer it belongs to, once", () => {
    const people = [person("dana", "f"), person("sam", "f"), person("hidden"), person("ann")];
    const list = waitingList(replies({ dana: 1, hidden: 1, sam: 2, ann: 3 }), people, [
      set({ family_id: "f", waiting_order: 1 }),
      set({ profile_id: "ann", waiting_order: null }),
    ]);
    expect(list.entries.map((e) => [e.people[0].id, !!e.counts])).toEqual([
      ["dana", true],
      ["hidden", false],
      ["sam", false],
      ["ann", false],
    ]);
  });

  it("puts it under a hidden person when the answer names nobody else", () => {
    const list = waitingList(replies({ hidden: 1 }), [person("hidden")], [set({ profile_id: "hidden", waiting_order: 1 })]);
    expect(list.entries[0].counts).not.toBeNull();
  });
});
