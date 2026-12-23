import { describe, expect, it } from "vitest";
import { everyDateTimeChanges, isMovedDate, oneDateTimes, rebase } from "./eventUpdate";

const CHICAGO = "America/Chicago";

// A weekly series whose first date is before the spring change, opened from a date after it.
const springSeriesStart = "2027-03-04T01:00:00.000Z";
const springOpened = { start: "2027-03-17T19:00", end: "2027-03-17T20:00" };

describe("everyDateTimeChanges opened from one date", () => {
  it("moves a new start time onto the series' first date, not the opened one", () => {
    expect(
      everyDateTimeChanges({ ...springOpened, start: "2027-03-17T18:00" }, springOpened, CHICAGO, springSeriesStart)
    ).toEqual({ start_time: "2027-03-04T00:00:00.000Z", end_time: "2027-03-04T02:00:00.000Z" });
  });

  it("moves a new end time onto the series' first date and leaves the start alone", () => {
    expect(
      everyDateTimeChanges({ ...springOpened, end: "2027-03-17T21:30" }, springOpened, CHICAGO, springSeriesStart)
    ).toEqual({ end_time: "2027-03-04T03:30:00.000Z" });
  });

  it("keeps the time typed across the spring change, not the UTC offset of the opened date", () => {
    // 18:00 on the opened date is 23:00 UTC (CDT); on the first date it is 00:00 UTC next day (CST).
    const changes = everyDateTimeChanges(
      { start: "2027-03-17T18:00", end: "2027-03-17T19:00" },
      springOpened,
      CHICAGO,
      springSeriesStart
    );
    expect(changes).toEqual({
      start_time: "2027-03-04T00:00:00.000Z",
      end_time: "2027-03-04T01:00:00.000Z",
    });
  });

  it("keeps the time typed across the autumn change", () => {
    const opened = { start: "2027-11-10T19:00", end: "2027-11-10T20:00" };
    // First date 2027-10-27 is CDT (UTC-5); the opened date is CST (UTC-6).
    expect(
      everyDateTimeChanges({ start: "2027-11-10T20:00", end: "2027-11-10T21:00" }, opened, CHICAGO, "2027-10-28T00:00:00.000Z")
    ).toEqual({
      start_time: "2027-10-28T01:00:00.000Z",
      end_time: "2027-10-28T02:00:00.000Z",
    });
  });

  it("keeps the length typed on a date the spring change falls inside", () => {
    // 01:00–04:00 CST on the first date is three hours, so the opened date shows 01:00–05:00 CDT.
    const opened = { start: "2027-03-14T01:00", end: "2027-03-14T05:00" };
    expect(
      everyDateTimeChanges({ ...opened, end: "2027-03-14T04:00" }, opened, CHICAGO, "2027-03-07T07:00:00.000Z")
    ).toEqual({ end_time: "2027-03-07T09:00:00.000Z" });
  });

  it("keeps the length typed when only the start moves on a date the spring change falls inside", () => {
    // 03:00–05:00 CDT is two hours, so the first date runs 03:00–05:00 CST.
    const opened = { start: "2027-03-14T01:00", end: "2027-03-14T05:00" };
    expect(
      everyDateTimeChanges({ ...opened, start: "2027-03-14T03:00" }, opened, CHICAGO, "2027-03-07T07:00:00.000Z")
    ).toEqual({ start_time: "2027-03-07T09:00:00.000Z", end_time: "2027-03-07T11:00:00.000Z" });
  });

  it("measures the length from the stored end when it falls in the repeated autumn hour", () => {
    // 00:30 CDT to the second 01:30 (CST) is two hours; the input shows that end as 01:30 either way.
    const opened = {
      start: "2027-11-07T00:30",
      end: "2027-11-07T01:30",
      startAt: "2027-11-07T05:30:00.000Z",
      endAt: "2027-11-07T07:30:00.000Z",
    };
    expect(
      everyDateTimeChanges({ ...opened, start: "2027-11-07T00:45" }, opened, CHICAGO, "2027-10-31T05:30:00.000Z")
    ).toEqual({ start_time: "2027-10-31T05:45:00.000Z", end_time: "2027-10-31T07:30:00.000Z" });
  });

  it("keeps the end after a stored start in the second repeated autumn hour", () => {
    const opened = {
      start: "2027-11-07T01:15",
      end: "2027-11-07T01:20",
      startAt: "2027-11-07T07:15:00.000Z",
      endAt: "2027-11-07T07:20:00.000Z",
    };
    expect(
      everyDateTimeChanges({ ...opened, end: "2027-11-07T01:30" }, opened, CHICAGO, "2027-03-07T07:15:00.000Z")
    ).toEqual({ end_time: "2027-03-07T07:30:00.000Z" });
  });

  it("carries a change of day over to the first date", () => {
    expect(
      everyDateTimeChanges(
        { start: "2027-03-18T19:00", end: "2027-03-18T20:00" },
        springOpened,
        CHICAGO,
        springSeriesStart
      )
    ).toEqual({ start_time: "2027-03-05T01:00:00.000Z", end_time: "2027-03-05T02:00:00.000Z" });
  });

  it("writes no time the leader left alone", () => {
    expect(everyDateTimeChanges(springOpened, springOpened, CHICAGO, springSeriesStart)).toEqual({});
  });

  it("clears the end time when the leader empties it", () => {
    expect(everyDateTimeChanges({ ...springOpened, end: "" }, springOpened, CHICAGO, springSeriesStart)).toEqual({
      end_time: null,
    });
  });
});

describe("everyDateTimeChanges opened on the event itself", () => {
  it("saves the times as typed", () => {
    const loaded = { start: "2027-03-03T19:00", end: "2027-03-03T20:00" };
    expect(
      everyDateTimeChanges({ start: "2027-03-03T18:30", end: "2027-03-03T20:00" }, loaded, CHICAGO, null)
    ).toEqual({ start_time: "2027-03-04T00:30:00.000Z" });
  });
});

describe("oneDateTimes", () => {
  // Weekly from 3 March 2027, 7 to 8 pm CST, opened from 17 March, after the spring change.
  const weekly = { start_time: springSeriesStart, end_time: "2027-03-04T02:00:00.000Z" };
  const opened = "2027-03-18T00:00:00.000Z";
  const loaded = { ...springOpened, startAt: opened, endAt: "2027-03-18T01:00:00.000Z" };
  const save = (values: Partial<typeof springOpened>) =>
    oneDateTimes({ ...springOpened, ...values }, loaded, loaded.end, CHICAGO, weekly, opened);

  it("saves both times as typed on the church's clock", () => {
    expect(save({ start: "2027-03-17T18:00", end: "2027-03-17T19:30" })).toEqual({
      start_time: "2027-03-17T23:00:00.000Z",
      end_time: "2027-03-18T00:30:00.000Z",
    });
  });

  it("saves another day, in the past or past midnight", () => {
    expect(save({ start: "2027-03-18T18:00", end: "2027-03-19T00:30" })).toEqual({
      start_time: "2027-03-18T23:00:00.000Z",
      end_time: "2027-03-19T05:30:00.000Z",
    });
    expect(save({ start: "2026-01-07T18:00", end: "2026-01-07T19:00" })).toEqual({
      start_time: "2026-01-08T00:00:00.000Z",
      end_time: "2026-01-08T01:00:00.000Z",
    });
  });

  it("keeps the time that was not changed", () => {
    expect(save({ end: "2027-03-17T21:00" })).toEqual({ start_time: opened, end_time: "2027-03-18T02:00:00.000Z" });
    expect(save({ start: "2027-03-17T18:00" })).toEqual({
      start_time: "2027-03-17T23:00:00.000Z",
      end_time: "2027-03-18T01:00:00.000Z",
    });
    expect(save({})).toEqual({ start_time: opened, end_time: "2027-03-18T01:00:00.000Z" });
  });

  it("saves no end time when it is emptied", () => {
    expect(save({ end: "" })).toEqual({ start_time: opened, end_time: null });
  });

  it("keeps a date with no end time without one, and saves the end a new start suggests", () => {
    const open = { ...weekly, end_time: null };
    const bare = { start: loaded.start, end: "", startAt: opened, endAt: null };
    expect(oneDateTimes({ start: loaded.start, end: "" }, bare, "", CHICAGO, open, opened)).toEqual({ start_time: opened, end_time: null });
    expect(
      oneDateTimes({ start: "2027-03-17T18:00", end: "2027-03-17T19:00" }, bare, "", CHICAGO, open, opened)
    ).toEqual({ start_time: "2027-03-17T23:00:00.000Z", end_time: "2027-03-18T00:00:00.000Z" });
  });

  it("leaves a stored end that is no later than the start alone until a time changes", () => {
    const flat = { ...weekly, end_time: weekly.start_time };
    const same = { start: loaded.start, end: loaded.start, startAt: opened, endAt: opened };
    const suggested = "2027-03-17T20:00";
    expect(oneDateTimes({ start: loaded.start, end: suggested }, same, suggested, CHICAGO, flat, opened)).toEqual({
      start_time: opened,
      end_time: opened,
    });
    expect(oneDateTimes({ start: "2027-03-17T19:15", end: suggested }, same, suggested, CHICAGO, flat, opened)).toEqual({
      start_time: "2027-03-18T00:15:00.000Z",
      end_time: "2027-03-18T01:00:00.000Z",
    });
  });

  it("reads a typed end in the repeated autumn hour as after a start in its second pass", () => {
    const second = "2027-11-07T07:15:00.000Z";
    const autumn = { start_time: second, end_time: "2027-11-07T07:20:00.000Z" };
    const at = { start: "2027-11-07T01:15", end: "2027-11-07T01:20", startAt: second, endAt: autumn.end_time };
    expect(oneDateTimes({ ...at, end: "2027-11-07T01:30" }, at, at.end, CHICAGO, autumn, second)).toEqual({
      start_time: second,
      end_time: "2027-11-07T07:30:00.000Z",
    });
  });

  it("keeps a typed end in a repeat shorter than an hour", () => {
    const second = "2027-04-03T15:05:00.000Z";
    const autumn = { start_time: second, end_time: "2027-04-03T15:10:00.000Z" };
    const at = { start: "2027-04-04T01:35", end: "2027-04-04T01:40", startAt: second, endAt: autumn.end_time };
    expect(oneDateTimes({ ...at, end: "2027-04-04T01:50" }, at, at.end, "Australia/Lord_Howe", autumn, second)).toEqual({
      start_time: second,
      end_time: "2027-04-03T15:20:00.000Z",
    });
  });
});

describe("rebase", () => {
  it("counts the distance in wall-clock time", () => {
    expect(rebase("2027-03-14T01:30", "2027-03-14T01:00", "2027-03-07T01:00")).toBe("2027-03-07T01:30");
    expect(rebase("2027-03-15T03:00", "2027-03-14T01:00", "2027-03-07T01:00")).toBe("2027-03-08T03:00");
  });
});

describe("isMovedDate", () => {
  it("is a row of a series that does not repeat itself", () => {
    expect(isMovedDate({ series_id: "s1", recurrence_frequency: null })).toBe(true);
    expect(isMovedDate({ series_id: null, recurrence_frequency: "weekly" })).toBe(false);
    expect(isMovedDate({ series_id: null, recurrence_frequency: null })).toBe(false);
  });
});
