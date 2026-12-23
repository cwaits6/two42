import type { Event, Viewer } from "@/data/types";
import type { CancelledDateRow, DateOnlyRow, NewEvent } from "@/screens/calendar/eventFormRows";

import { createDemoEventWrites } from "./eventWrites";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const series = {
  id: "s1",
  group_id: "g1",
  title: "Weekly study",
  start_time: "2027-03-04T00:00:00.000Z",
  recurrence_frequency: "weekly",
  series_id: null,
} as Event;

describe("the demo's event writes", () => {
  it("adds, saves and reads back an event with its calendar choice", async () => {
    const events: Event[] = [];
    const writes = createDemoEventWrites(events);
    const added = await writes.addEvent(viewer, { groupId: "g1", name: "Group" }, {
      title: "Supper",
      group_id: "g1",
      start_time: "2027-03-10T15:00:00.000Z",
      calendar_meeting_details: false,
      calendar_event_notes: null,
      calendar_event_location: null,
    } as NewEvent, []);
    if (!added.ok) throw new Error("not added");
    expect(events).toHaveLength(1);
    expect(events[0]).not.toHaveProperty("calendar_meeting_details");
    expect(await writes.saveEvent(viewer, "g1", added.id, { title: "Supper club" })).toEqual({ ok: true });
    expect(await writes.eventForEdit(viewer, "g1", added.id)).toMatchObject({ title: "Supper club", calendar_meeting_details: false });
    expect(await writes.eventForEdit(viewer, "g2", added.id)).toBeNull();
  });

  it("keeps the calendar choices a save leaves out", async () => {
    const writes = createDemoEventWrites([]);
    const added = await writes.addEvent(viewer, { groupId: "g1", name: "Group" }, {
      title: "Supper",
      group_id: "g1",
      start_time: "2027-03-10T15:00:00.000Z",
      calendar_meeting_details: false,
      calendar_event_notes: null,
      calendar_event_location: true,
    } as NewEvent, []);
    if (!added.ok) throw new Error("not added");
    await writes.saveEvent(viewer, "g1", added.id, { calendar_event_notes: false });
    expect(await writes.eventForEdit(viewer, "g1", added.id)).toMatchObject({
      calendar_meeting_details: false,
      calendar_event_notes: false,
      calendar_event_location: true,
    });
  });

  it("cancels a moved date in place, and only a moved date", async () => {
    const events: Event[] = [series];
    const writes = createDemoEventWrites(events);
    await writes.saveEventDate(viewer, { title: "Moved", group_id: "g1", start_time: "2027-03-11T00:00:00.000Z", series_id: "s1" } as DateOnlyRow);
    expect(await writes.cancelMovedDate(viewer, "g1", events[1].id)).toEqual({ ok: true });
    expect(events[1]).toMatchObject({ title: "Moved", series_id: "s1", is_cancelled: true });
    expect((await writes.cancelMovedDate(viewer, "g1", "s1")).ok).toBe(false);
  });

  it("deletes a series with every date that hangs off it", async () => {
    const events: Event[] = [series];
    const writes = createDemoEventWrites(events);
    await writes.saveEventDate(viewer, { title: "Moved", group_id: "g1", start_time: "2027-03-11T00:00:00.000Z", series_id: "s1" } as DateOnlyRow);
    await writes.cancelEventDate(viewer, { title: "Weekly study", group_id: "g1", start_time: "2027-03-18T00:00:00.000Z", series_id: "s1", is_cancelled: true } as CancelledDateRow);
    expect(events).toHaveLength(3);
    expect(events[2].is_cancelled).toBe(true);
    expect(await writes.deleteEvent(viewer, "g1", "s1")).toEqual({ ok: true });
    expect(events).toEqual([]);
    expect((await writes.deleteEvent(viewer, "g1", "s1")).ok).toBe(false);
  });
});
