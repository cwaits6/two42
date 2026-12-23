import { NO_LIST_SPOTS } from "@/data/eventSpots";
import { NO_EVERY_DATE_READ } from "@/data/everyDate";
import type { Event } from "@/data/types";
import type { ReplyRow } from "@/shared/replies";

import { listReply, nextStatus, replyKeyName, withReply } from "./listReplies";

const ZONE = "America/New_York";
const now = new Date("2099-03-01T12:00:00Z");
const event = (fields: Partial<Event>) =>
  ({
    id: "e1",
    group_id: "g1",
    start_time: "2099-03-05T00:00:00Z",
    end_time: "2099-03-05T02:00:00Z",
    is_rsvp_enabled: true,
    series_id: null,
    series_occurrence_date: null,
    ...fields,
  }) as Event;
const row = (event_id: string, occurrence_date: string | null, status: ReplyRow["status"], user_id = "u1"): ReplyRow => ({
  event_id,
  user_id,
  status,
  occurrence_date,
  waiting_order: null,
  from_series: false,
});
const none = new Map<string, null>();

describe("a List row's reply", () => {
  it("is the member's answer for the date, keyed by its day in the church's zone", () => {
    // 7:00 PM on March 4 in New York.
    const reply = listReply(event({}), [row("e1", "2099-03-04", "maybe"), row("e1", "2099-03-04", "yes", "u2")], none, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ);
    expect(reply).toMatchObject({ key: { eventId: "e1", date: "2099-03-04", editedId: null }, status: "maybe" });
  });

  it("answers one date of a repeating event, not its others", () => {
    const second = event({ start_time: "2099-03-12T00:00:00Z", end_time: "2099-03-12T02:00:00Z" });
    expect(listReply(second, [row("e1", "2099-03-04", "yes")], none, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ)?.status).toBeNull();
  });

  it("keeps a date edited on its own on its series, under the day it stood on", () => {
    const edited = event({ id: "x1", series_id: "e1", series_occurrence_date: "2099-03-05T00:00:00Z", start_time: "2099-03-06T00:00:00Z" });
    const reply = listReply(edited, [row("e1", "2099-03-04", "no")], none, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ);
    expect(reply).toMatchObject({ key: { eventId: "e1", date: "2099-03-04", editedId: "x1" }, status: "no" });
  });

  it("shows a reply still saving over the one read", () => {
    const saving = new Map([["e1|2099-03-04", null]]);
    expect(listReply(event({}), [row("e1", "2099-03-04", "yes")], saving, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ)?.status).toBeNull();
  });

  it("is absent when the event takes no replies, or the date has ended", () => {
    expect(listReply(event({ is_rsvp_enabled: false }), [], none, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ)).toBeNull();
    expect(listReply(event({}), [], none, "u1", ZONE, new Date("2099-03-05T02:00:01Z"), NO_LIST_SPOTS, NO_EVERY_DATE_READ)).toBeNull();
    expect(listReply(event({}), [], none, "u1", ZONE, new Date("2099-03-05T01:00:00Z"), NO_LIST_SPOTS, NO_EVERY_DATE_READ)).not.toBeNull();
  });
});

describe("choosing an answer", () => {
  it("clears it when it is chosen again, as on the event's page", () => {
    expect(nextStatus("yes", "yes")).toBeNull();
    expect(nextStatus("yes", "maybe")).toBe("maybe");
    expect(nextStatus(null, "no")).toBe("no");
  });
});

describe("the member's rows after a saved reply", () => {
  const key = { eventId: "e1", date: "2099-03-04", editedId: null };

  it("replace the date's row and leave other dates and other people alone", () => {
    const rows = [row("e1", "2099-03-04", "yes"), row("e1", "2099-03-11", "yes"), row("e1", "2099-03-04", "no", "u2")];
    const next = withReply(rows, key, "u1", "maybe");
    expect(next).toEqual([rows[1], rows[2], row("e1", "2099-03-04", "maybe")]);
    expect(listReply(event({}), next, none, "u1", ZONE, now, NO_LIST_SPOTS, NO_EVERY_DATE_READ)?.status).toBe("maybe");
  });

  it("drop the row when the reply was cleared", () => {
    expect(withReply([row("e1", "2099-03-04", "yes")], key, "u1", null)).toEqual([]);
  });

  it("drop a row on an edited date's own id, which would otherwise win over the series", () => {
    const edited = { eventId: "e1", date: "2099-03-04", editedId: "x1" };
    expect(withReply([row("x1", null, "yes")], edited, "u1", "no")).toEqual([row("e1", "2099-03-04", "no")]);
  });

  it("names a key by its event and day", () => {
    expect(replyKeyName(key)).toBe("e1|2099-03-04");
  });
});

describe("a List row's spots", () => {
  const settings = (spot_limit: number | null, reply_by: string | null) => ({ e1: { spot_limit, reply_by } });
  const read = { spots: [{ event_id: "e1", occurrence_date: "2099-03-04", taken: 2, waiting: 0 }], positions: [], hostedIds: [] };

  it("come from the series for a date edited on its own", () => {
    const edited = event({ id: "x1", series_id: "e1", series_occurrence_date: "2099-03-05T00:00:00Z", start_time: "2099-03-06T00:00:00Z" });
    expect(listReply(edited, [], none, "u1", ZONE, now, { settings: settings(3, null), read }, NO_EVERY_DATE_READ)?.spots).toMatchObject({ limited: true, left: 1 });
  });

  it("turn Going and Maybe off once replies are closed, except for a host", () => {
    const closed = { settings: settings(null, "2099-02-28T00:00:00Z"), read };
    expect(listReply(event({}), [], none, "u1", ZONE, now, closed, NO_EVERY_DATE_READ)?.off).toEqual(["yes", "maybe"]);
    expect(listReply(event({}), [row("e1", "2099-03-04", "yes")], none, "u1", ZONE, now, closed, NO_EVERY_DATE_READ)?.off).toEqual(["maybe"]);
    expect(listReply(event({}), [], none, "u1", ZONE, now, { ...closed, read: { ...read, hostedIds: ["e1"] } }, NO_EVERY_DATE_READ)?.off).toEqual([]);
  });
});
