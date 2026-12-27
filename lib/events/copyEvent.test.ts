import { describe, expect, it } from "vitest";
import type { Event } from "@/lib/types";
import type { HostPerson } from "./coHosts";
import {
  copiedCoHosts,
  copyContactChoices,
  copyEnd,
  copyEndIsPartial,
  copyEndValue,
  copyStartValue,
  copyTimes,
  itemsToAdd,
  neededLabel,
  withCopyEnd,
  withCopyStart,
  type CopiedItem,
} from "./copyEvent";

const ZONE = "America/New_York";
const times = (start_time: string, end_time: string | null) => copyTimes({ start_time, end_time }, ZONE);

describe("the times of a copy", () => {
  const supper = times("2026-06-05T23:00:00.000Z", "2026-06-06T01:30:00.000Z");

  it("starts with the times of day and no date", () => {
    expect(supper).toMatchObject({ date: "", clock: "19:00" });
    expect(copyEnd(supper)).toEqual({ date: "", clock: "21:30" });
    expect(copyStartValue(supper)).toBe("");
    expect(copyEndValue(supper)).toBe("");
    expect(copyEndIsPartial(supper)).toBe(false);
  });

  it("fills in the end once the date is chosen, and follows a later date and time", () => {
    const chosen = withCopyStart(supper, { date: "2027-01-08" });
    expect(copyStartValue(chosen)).toBe("2027-01-08T19:00");
    expect(copyEndValue(chosen)).toBe("2027-01-08T21:30");
    expect(copyEndValue(withCopyStart(chosen, { date: "2027-01-09", clock: "22:00" }))).toBe("2027-01-10T00:30");
  });

  it("keeps an event that runs overnight or over days as long as it was", () => {
    const overnight = times("2026-06-06T02:00:00.000Z", "2026-06-06T11:00:00.000Z");
    expect(copyEndValue(withCopyStart(overnight, { date: "2027-02-28" }))).toBe("2027-03-01T07:00");
    const retreat = times("2026-06-05T21:00:00.000Z", "2026-06-07T16:00:00.000Z");
    expect(copyEndValue(withCopyStart(retreat, { date: "2027-02-26" }))).toBe("2027-02-28T12:00");
  });

  it("keeps the times on the clock when the length is one hour more or less that night", () => {
    // The clocks went back on 2026-11-01, so this took seven hours.
    const back = times("2026-11-01T03:00:00.000Z", "2026-11-01T10:00:00.000Z");
    expect(copyEndValue(withCopyStart(back, { date: "2026-12-05" }))).toBe("2026-12-06T05:00");
    const repeated = times("2026-11-01T05:30:00.000Z", "2026-11-01T06:15:00.000Z");
    expect(copyEndValue(withCopyStart(repeated, { date: "2026-12-05" }))).toBe("2026-12-05T02:15");
  });

  it("leaves the end empty for an event that had none, until the host sets one", () => {
    const open = withCopyStart(times("2026-06-05T23:00:00.000Z", null), { date: "2027-01-08" });
    expect(copyEnd(open)).toEqual({ date: "", clock: "" });
    expect(copyEndIsPartial(open)).toBe(false);
    const half = withCopyEnd(open, { date: "2027-01-08" });
    expect(copyEndIsPartial(half)).toBe(true);
    expect(copyEndValue(withCopyEnd(half, { clock: "20:00" }))).toBe("2027-01-08T20:00");
  });

  it("leaves an end the host set where it is", () => {
    const set = withCopyEnd(withCopyStart(supper, { date: "2027-01-08" }), { clock: "23:00" });
    expect(copyEndValue(withCopyStart(set, { date: "2027-01-07" }))).toBe("2027-01-08T23:00");
  });

  it("takes a new time for the end before the date is chosen", () => {
    expect(copyEndValue(withCopyStart(withCopyEnd(supper, { clock: "20:00" }), { date: "2027-01-08" }))).toBe("2027-01-08T20:00");
    expect(copyEndValue(withCopyStart(withCopyEnd(supper, { clock: "01:00" }), { date: "2027-01-08" }))).toBe("2027-01-09T01:00");
  });

  it("keeps the last day of an event over days when its end time changes first", () => {
    const end = (from: ReturnType<typeof times>, ...clocks: string[]) =>
      copyEndValue(withCopyStart(clocks.reduce((held, clock) => withCopyEnd(held, { clock }), from), { date: "2027-10-08" }));
    // Friday 18:00 to Sunday 12:00.
    const retreat = times("2026-06-05T22:00:00.000Z", "2026-06-07T16:00:00.000Z");
    expect(end(retreat, "19:00")).toBe("2027-10-10T19:00");
    expect(end(retreat, "11:00")).toBe("2027-10-10T11:00");
    // Monday 19:00 to Tuesday 20:00.
    const long = times("2026-06-08T23:00:00.000Z", "2026-06-10T00:00:00.000Z");
    expect(end(long, "18:00")).toBe("2027-10-09T18:00");
    expect(end(long, "18:00", "21:00")).toBe("2027-10-09T21:00");
  });

  it("ends a shorter event at the first such time after its start, whatever was typed on the way", () => {
    const typed = ["19:00", "01:00", "22:30"].reduce((held, clock) => withCopyEnd(held, { clock }), supper);
    expect(copyEndValue(withCopyStart(typed, { date: "2027-01-08" }))).toBe("2027-01-08T22:30");
    const overnight = times("2026-06-05T23:00:00.000Z", "2026-06-06T05:00:00.000Z");
    expect(copyEndValue(withCopyStart(withCopyEnd(overnight, { clock: "02:00" }), { date: "2027-01-08" }))).toBe("2027-01-09T02:00");
  });

  it("has no end once the host clears it", () => {
    const chosen = withCopyStart(supper, { date: "2027-01-08" });
    expect(copyEndValue(withCopyEnd(withCopyEnd(chosen, { date: "" }), { clock: "" }))).toBe("");
    expect(copyEndIsPartial(withCopyEnd(chosen, { date: "" }))).toBe(true);
  });
});

const person = (id: string): HostPerson => ({
  id,
  first_name: id,
  last_name: null,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
});
const host = (id: string) => ({ id, person: person(id) });

describe("the people of a copy", () => {
  it("leaves out whoever made the first event and whoever makes the copy", () => {
    const hosts = { maker: host("maker"), makerShown: true, coHosts: [host("me"), host("a"), host("maker"), host("b")] };
    expect(copiedCoHosts(hosts, "me").map((h) => h.id)).toEqual(["a", "b"]);
    expect(copiedCoHosts({ ...hosts, maker: null }, "me").map((h) => h.id)).toEqual(["a", "maker", "b"]);
  });

  it("offers the group's hosts and the form's co-hosts as the contact, each once", () => {
    const choices = copyContactChoices([person("leader")], [host("leader"), host("a"), { id: "left", person: null }]);
    expect(choices.map((c) => c.id)).toEqual(["leader", "a"]);
  });
});

describe("itemsToAdd", () => {
  const item = (name: string, everyDate: boolean): CopiedItem => ({ id: name, name, needed: 2, everyDate });
  const ITEMS = [item("Chips", true), item("Cake", false), item("Cups", true)];
  const NOW = new Date("2026-06-10T12:00:00.000Z");
  const saved = (over: Partial<Event>) =>
    ({
      id: "new",
      start_time: "2026-06-12T23:00:00.000Z",
      end_time: null,
      recurrence_frequency: null,
      recurrence_interval: 1,
      recurrence_end_mode: null,
      recurrence_count: null,
      recurrence_until: null,
      ...over,
    }) as Event;
  const WEEKLY = { recurrence_frequency: "weekly", recurrence_end_mode: "never" } as const;
  const add = (over: Partial<Event>, items = ITEMS) => itemsToAdd(saved(over), items, ZONE, NOW);
  const listed = (result: ReturnType<typeof add>) => result && [result.date, ...result.items.map((i) => `${i.name} ${i.everyDate}`)];

  it("puts every item on the one date of an event that doesn't repeat", () => {
    expect(listed(add({}))).toEqual(["2026-06-12", "Chips false", "Cake false", "Cups false"]);
  });

  it("keeps each item's kind and the order when the event repeats", () => {
    expect(listed(add(WEEKLY))).toEqual(["2026-06-12", "Chips true", "Cake false", "Cups true"]);
  });

  it("counts a date as ended at its end, or two hours after a start with none", () => {
    expect(add({ start_time: "2026-06-10T10:30:00.000Z" })?.date).toBe("2026-06-10");
    expect(add({ start_time: "2026-06-10T10:00:00.000Z" })).toBeNull();
    expect(add({ start_time: "2026-06-10T10:30:00.000Z", end_time: "2026-06-10T11:00:00.000Z" })).toBeNull();
    expect(add({ start_time: "2026-06-09T10:00:00.000Z", end_time: "2026-06-10T13:00:00.000Z" })?.date).toBe("2026-06-09");
  });

  it("adds the every-date items from the first date still to end, and leaves out the rest", () => {
    expect(listed(add({ ...WEEKLY, start_time: "2026-05-29T23:00:00.000Z" }))).toEqual(["2026-06-12", "Chips true", "Cups true"]);
    expect(add({ ...WEEKLY, start_time: "2026-05-29T23:00:00.000Z" }, [item("Cake", false)])).toBeNull();
  });

  it("adds them from a date that started before now and is still open", () => {
    const over = {
      recurrence_frequency: "daily",
      recurrence_end_mode: "count",
      recurrence_count: 3,
      start_time: "2026-06-05T12:00:00.000Z",
      end_time: "2026-06-08T13:00:00.000Z",
    } as const;
    expect(add(over)?.date).toBe("2026-06-07");
  });

  it("adds them to a copy of a cancelled event, which is on", () => {
    const marks = { is_cancelled: true, cancel_hidden: true, event_cancelled_at: "2026-06-01T00:00:00.000Z" };
    const over = { ...WEEKLY, ...marks, start_time: "2026-05-29T23:00:00.000Z" };
    expect(listed(add(over))).toEqual(["2026-06-12", "Chips true", "Cups true"]);
  });

  it("adds none once every date has ended", () => {
    const over = { start_time: "2026-05-01T23:00:00.000Z", recurrence_end_mode: "count", recurrence_count: 2 } as const;
    expect(add({ ...WEEKLY, ...over })).toBeNull();
  });

  it("finds the next date of an event that repeats every 12 years", () => {
    const over = { recurrence_frequency: "yearly", recurrence_interval: 12, start_time: "2026-06-01T23:00:00.000Z" } as const;
    expect(add({ ...WEEKLY, ...over })?.date).toBe("2038-06-01");
  });

  it("has nothing to add for an empty list", () => {
    expect(add({}, [])).toBeNull();
  });

  it("says how many are needed", () => {
    expect(neededLabel(2)).toBe("2 needed");
  });
});

describe("the days of a copy", () => {
  it("counts them again from a new start time", () => {
    // Jan 1 19:00 to Jan 3 08:00 in New York; from 09:00 the same length ends on Jan 2.
    const nights = times("2027-01-02T00:00:00.000Z", "2027-01-03T13:00:00.000Z");
    const moved = withCopyEnd(withCopyStart(nights, { clock: "09:00" }), { clock: "23:00" });
    expect(copyEndValue(withCopyStart(moved, { date: "2028-01-07" }))).toBe("2028-01-08T23:00");
  });
});
