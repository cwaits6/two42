import type { Event } from "@/data/types";

import { occurrenceHref, occurrenceKey, splitKey } from "./occurrence";

const date = { id: "e1", start_time: "2026-11-25T19:00:00+00:00" } as Event;

describe("an event date's link", () => {
  it("opens the event on the date its key names, with the start encoded", () => {
    expect(occurrenceHref("g1", occurrenceKey(date))).toBe("/g/g1/calendar/e1?occurrence=2026-11-25T19%3A00%3A00%2B00%3A00");
  });

  it("splits a key back into the event and the date", () => {
    expect(splitKey(occurrenceKey(date))).toEqual(["e1", "2026-11-25T19:00:00+00:00"]);
  });
});
