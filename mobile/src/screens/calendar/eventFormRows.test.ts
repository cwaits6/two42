import { NOT_CANCELLED } from "@/data/cancelledEvents";
import type { EditableEvent } from "@/data/eventColumns";
import type { EventCopySource } from "@/data/eventCopy";
import type { Event } from "@/data/types";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";
import { CHOOSE_DATE } from "@/shared/copyEvent";
import { REPLY_BY_ERROR, SPOT_LIMIT_ERROR } from "@/shared/spots";

import {
  cancelledDateRow,
  copyEventValues,
  dateOnlyUpdate,
  editEventErrors,
  editEventValues,
  eventUpdate,
  gettingThereOf,
  everyDateOnlyChanges,
  everyDateOnlyLine,
  firstReplyBy,
  loadedTimes,
  newEventErrors,
  newEventRow,
  newEventValues,
  withCopiedEnd,
  withCopiedStart,
  withStart,
  type EventFormValues,
} from "./eventFormRows";

const ZONE = "America/Chicago";
const REMINDERS = { enabled: true, defaultDays: 2 };

const series: EditableEvent = {
  id: "s1",
  group_id: "g1",
  title: "Weekly study",
  description: "Bring a Bible.",
  location: "The Sampleton home",
  start_time: "2027-03-04T01:00:00.000Z",
  end_time: "2027-03-04T02:30:00.000Z",
  calendar_id: "cal1",
  is_rsvp_enabled: true,
  show_attendee_list: true,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  recurrence_end_mode: "never",
  recurrence_count: null,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  series_home_date: null,
  ...NOT_CANCELLED,
  meeting_url: "https://example.zoom.us/j/1",
  meeting_id: null,
  meeting_passcode: null,
  meeting_show_on_dashboard: true,
  meeting_lead_minutes: 15,
  reminder_days_before: 1,
  ask_food_needs: false,
  chat_enabled: false,
  spot_limit: null,
  reply_by: null,
  cover_photo_url: null,
  cover_photo_shape: null,
  cover_photo_description: null,
  ...NO_HEAD_COUNT_SETTINGS,
  calendar_meeting_details: null,
  calendar_event_notes: null,
  calendar_event_location: null,
  created_by: "u1",
  show_maker_as_host: true,
};

const form = (fields: Partial<EventFormValues> = {}): EventFormValues => ({
  ...newEventValues(ZONE, REMINDERS, "2027-03-10"),
  title: "Supper",
  ...fields,
});

describe("Add event's starting values", () => {
  it("starts at the next whole hour on the church's clock, an hour long, with the group's reminder", () => {
    const values = newEventValues(ZONE, REMINDERS, null, new Date("2027-03-10T15:20:00Z"));
    expect(values.start).toBe("2027-03-10T10:00");
    expect(values.end).toBe("2027-03-10T11:00");
    expect(values.reminderDays).toBe(2);
    expect(values.rsvp).toBe(true);
    expect(values.showOnHome).toBe(true);
    expect(values.ownSharing).toBeNull();
    expect(values.tellGroup).toBeNull();
  });

  it("starts at 9:00 on a date it was opened for", () => {
    expect(newEventValues(ZONE, REMINDERS, "2027-03-10T00:00").start).toBe("2027-03-10T09:00");
  });

  it("moves an end still at its suggested hour with the start, and keeps one the leader set", () => {
    const values = form();
    expect(withStart(values, "2027-03-10T12:00", false).end).toBe("2027-03-10T13:00");
    const set = { ...values, end: "2027-03-10T15:00" };
    expect(withStart(set, "2027-03-10T12:00", false).end).toBe("2027-03-10T15:00");
    // Edit event also moves an end the new start passed.
    expect(withStart(set, "2027-03-10T16:00", true).end).toBe("2027-03-10T17:00");
    expect(withStart(set, "2027-03-10T16:00", false).end).toBe("2027-03-10T15:00");
  });
});

describe("Add event's checks", () => {
  it("passes a filled-in form", () => {
    expect(newEventErrors(form(), ZONE)).toEqual({});
  });

  it("uses the web's words", () => {
    expect(newEventErrors(form({ title: " " }), ZONE).title).toBe("Enter a title.");
    expect(newEventErrors(form({ end: "2027-03-10T08:00" }), ZONE).end_time).toBe("Enter an end time after the start time.");
    expect(newEventErrors(form({ repeats: true, endMode: "count", count: "1" }), ZONE).recurrence_count).toBe(
      "Enter a number from 2 to 999.",
    );
    expect(newEventErrors(form({ repeats: true, endMode: "count", count: "1000" }), ZONE).recurrence_count).toBeDefined();
    expect(newEventErrors(form({ repeats: true, endMode: "count", count: "2.5" }), ZONE).recurrence_count).toBeDefined();
    expect(newEventErrors(form({ repeats: true, endMode: "until", until: "" }), ZONE).recurrence_until).toBe(
      "Enter the date the event stops repeating.",
    );
    expect(newEventErrors(form({ repeats: true, endMode: "until", until: "2027-03-09T09:00" }), ZONE).recurrence_until).toBe(
      "Enter a date on or after the first event.",
    );
    expect(newEventErrors(form({ meetingUrl: "http://x" }), ZONE).meeting_url).toBe("Enter a meeting link that starts with https://");
    expect(newEventErrors(form({ passcode: "1234" }), ZONE).meeting_url).toBe(
      "Enter a meeting link or a meeting ID to go with the passcode.",
    );
  });

  it("leaves the repeat fields alone when the event doesn't repeat", () => {
    expect(newEventErrors(form({ endMode: "count", count: "1" }), ZONE)).toEqual({});
  });

  it("starts Every at 1", () => {
    expect(form().every).toBe("1");
  });

  it.each(["", "0", "13", "1.5"])("refuses %j in Every on an event that repeats, and not on one that doesn't", (every) => {
    expect(newEventErrors(form({ repeats: true, every }), ZONE)).toEqual({ recurrence_interval: "Enter a number from 1 to 12." });
    expect(newEventErrors(form({ repeats: false, every }), ZONE)).toEqual({});
  });

  it.each(["1", "2", "12"])("takes %j in Every", (every) => {
    expect(newEventErrors(form({ repeats: true, every }), ZONE)).toEqual({});
  });
});

describe("the row Add event inserts", () => {
  it("is the web's one-off row", () => {
    expect(newEventRow(form({ description: "", location: "  ", meetingId: " 123 " }), "g1", ZONE)).toEqual({
      title: "Supper",
      description: null,
      location: null,
      parking: null,
      entrance: null,
      accessibility: null,
      contact_profile_id: null,
      start_time: "2027-03-10T15:00:00.000Z",
      end_time: "2027-03-10T16:00:00.000Z",
      group_id: "g1",
      is_rsvp_enabled: true,
      show_attendee_list: true,
      show_maker_as_host: true,
      recurrence_frequency: null,
      recurrence_interval: 1,
      recurrence_end_mode: null,
      recurrence_count: null,
      recurrence_until: null,
      meeting_url: null,
      meeting_id: "123",
      meeting_passcode: null,
      meeting_show_on_dashboard: true,
      meeting_lead_minutes: 15,
      reminder_days_before: 2,
      ask_food_needs: false,
      spot_limit: null,
      reply_by: null,
      ask_head_counts: false,
      allow_others: false,
      others_limit: 1,
      ask_childcare: false,
      calendar_meeting_details: null,
      calendar_event_notes: null,
      calendar_event_location: null,
    });
  });

  it("carries the repeat rule for the end chosen, and only that end", () => {
    const never = newEventRow(form({ repeats: true, frequency: "monthly", count: "6" }), "g1", ZONE);
    expect(never).toMatchObject({ recurrence_frequency: "monthly", recurrence_end_mode: "never", recurrence_count: null, recurrence_until: null });
    const count = newEventRow(form({ repeats: true, endMode: "count", count: "6" }), "g1", ZONE);
    expect(count).toMatchObject({ recurrence_frequency: "weekly", recurrence_end_mode: "count", recurrence_count: 6, recurrence_until: null });
    const until = newEventRow(form({ repeats: true, endMode: "until", until: "2027-06-01T09:00" }), "g1", ZONE);
    expect(until).toMatchObject({ recurrence_end_mode: "until", recurrence_count: null, recurrence_until: "2027-06-01T14:00:00.000Z" });
  });

  it("carries the number in Every, and 1 for an event that doesn't repeat whatever the field holds", () => {
    expect(newEventRow(form({ repeats: true, every: "2" }), "g1", ZONE).recurrence_interval).toBe(2);
    expect(newEventRow(form({ repeats: true }), "g1", ZONE).recurrence_interval).toBe(1);
    expect(newEventRow(form({ repeats: false, every: "2" }), "g1", ZONE).recurrence_interval).toBe(1);
    expect(newEventRow(form({ repeats: false, every: "13" }), "g1", ZONE)).toMatchObject({ recurrence_frequency: null, recurrence_interval: 1 });
  });

  it("saves the event's own calendar choice", () => {
    const row = newEventRow(form({ ownSharing: { joinDetails: false, notes: true, location: true } }), "g1", ZONE);
    expect(row).toMatchObject({ calendar_meeting_details: false, calendar_event_notes: true, calendar_event_location: true });
  });
});

describe("Edit event", () => {
  const occurrence = "2027-03-18T01:00:00.000Z";

  it("loads a date of a series at that date's own times", () => {
    expect(loadedTimes(series, occurrence, ZONE)).toEqual({ start: "2027-03-17T20:00", end: "2027-03-17T21:30" });
    expect(loadedTimes(series, null, ZONE)).toEqual({ start: "2027-03-03T19:00", end: "2027-03-03T20:30" });
  });

  it("starts from the stored row, and follows the group's calendar choice until the event has its own", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const values = editEventValues(series, loaded, { joinDetails: false, notes: true, location: true }, ZONE);
    expect(values).toMatchObject({ title: "Weekly study", description: "Bring a Bible.", meetingUrl: "https://example.zoom.us/j/1", ownSharing: null, reminderDays: 1 });
    const own = editEventValues({ ...series, calendar_event_notes: false }, loaded, { joinDetails: false, notes: true, location: true }, ZONE);
    expect(own.ownSharing).toEqual({ joinDetails: false, notes: false, location: true });
  });

  it("saves every date with only the times the leader changed", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const values = editEventValues(series, loaded, null, ZONE);
    expect(eventUpdate(series, { ...values, title: "Study" }, loaded, ZONE, false)).toEqual({
      title: "Study",
      description: "Bring a Bible.",
      is_rsvp_enabled: true,
      show_attendee_list: true,
      meeting_url: "https://example.zoom.us/j/1",
      meeting_id: null,
      meeting_passcode: null,
      meeting_show_on_dashboard: true,
      meeting_lead_minutes: 15,
      reminder_days_before: 1,
      ask_food_needs: false,
      ask_head_counts: false,
      allow_others: false,
      others_limit: 1,
      ask_childcare: false,
      spot_limit: null,
      reply_by: null,
    });
    const moved = eventUpdate(series, { ...values, start: "2027-03-03T18:00" }, loaded, ZONE, false);
    expect(moved.start_time).toBe("2027-03-04T00:00:00.000Z");
    expect("end_time" in moved).toBe(false);
  });

  it("saves the location only when the leader changed it, so another host's stays", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const values = editEventValues(series, loaded, null, ZONE);
    const saved = (location: string) => [eventUpdate(series, { ...values, location }, loaded, ZONE, false), dateOnlyUpdate(series, occurrence, { ...values, location }, ZONE)];
    for (const change of saved(` ${series.location} `)) expect(change).not.toHaveProperty("location");
    for (const change of saved("Park")) expect(change.location).toBe("Park");
    for (const change of saved("")) expect(change.location).toBeNull();
  });

  it("moves a time changed on one date for every date onto the series' first date", () => {
    // The series' 7:00 p.m. on March 17, after the clocks change.
    const loaded = loadedTimes(series, "2027-03-18T00:00:00.000Z", ZONE);
    const values = editEventValues(series, loaded, null, ZONE);
    const seriesStart = "2027-03-03T19:00";
    const later = eventUpdate(series, { ...values, end: "2027-03-17T22:00" }, loaded, ZONE, false, seriesStart);
    expect(later.end_time).toBe("2027-03-04T04:00:00.000Z");
    expect("start_time" in later).toBe(false);
    const nextDay = eventUpdate(series, { ...values, start: "2027-03-18T18:00", end: "2027-03-18T19:30" }, loaded, ZONE, false, seriesStart);
    expect(nextDay).toMatchObject({ start_time: "2027-03-05T00:00:00.000Z", end_time: "2027-03-05T01:30:00.000Z" });
    const titleOnly = eventUpdate(series, { ...values, title: "Study" }, loaded, ZONE, false, seriesStart);
    expect("start_time" in titleOnly || "end_time" in titleOnly).toBe(false);
  });

  it("saves the calendar choice only once the leader changed it", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const values = editEventValues(series, loaded, null, ZONE);
    expect(eventUpdate(series, values, loaded, ZONE, true)).toMatchObject({
      calendar_meeting_details: null,
      calendar_event_notes: null,
      calendar_event_location: null,
    });
    expect("calendar_event_notes" in eventUpdate(series, values, loaded, ZONE, false)).toBe(false);
  });

  it("saves whether the group sees who's coming on the whole event, never on a date of it", () => {
    expect(newEventRow(form({ showAttendees: false }), "g1", ZONE).show_attendee_list).toBe(false);
    const loaded = loadedTimes(series, occurrence, ZONE);
    const values = editEventValues({ ...series, show_attendee_list: false }, loaded, null, ZONE);
    expect(values.showAttendees).toBe(false);
    expect(eventUpdate(series, values, loaded, ZONE, false).show_attendee_list).toBe(false);
    expect("show_attendee_list" in dateOnlyUpdate(series, occurrence, values, ZONE)).toBe(false);
    expect("show_attendee_list" in eventUpdate({ ...series, series_id: "s0" }, values, loaded, ZONE, false)).toBe(false);
  });

  it("saves neither the calendar choice, the reminder nor the meeting on a date already moved on its own", () => {
    const moved = { ...series, series_id: "s0", recurrence_frequency: null };
    const loaded = loadedTimes(moved, null, ZONE);
    const update = eventUpdate(moved, editEventValues(moved, loaded, null, ZONE), loaded, ZONE, true);
    expect("calendar_event_notes" in update).toBe(false);
    expect("reminder_days_before" in update).toBe(false);
    expect("meeting_url" in update).toBe(false);
    expect("meeting_lead_minutes" in update).toBe(false);
  });

  it("fills Every from the stored row, and saves no number with every date or with one date", () => {
    const everyOther = { ...series, recurrence_interval: 2 };
    const loaded = loadedTimes(everyOther, null, ZONE);
    const values = editEventValues(everyOther, loaded, null, ZONE);
    expect(values.every).toBe("2");
    const moved = eventUpdate(everyOther, { ...values, start: "2027-03-03T18:00" }, loaded, ZONE, false);
    expect(moved.start_time).toBe("2027-03-04T00:00:00.000Z");
    expect(moved).not.toHaveProperty("recurrence_interval");
    expect(moved).not.toHaveProperty("recurrence_frequency");
    const forDate = loadedTimes(everyOther, occurrence, ZONE);
    const one = dateOnlyUpdate(everyOther, occurrence, { ...editEventValues(everyOther, forDate, null, ZONE), title: "Study at the park" }, ZONE);
    expect(one).not.toHaveProperty("recurrence_interval");
  });

  it("doesn't check a stored number above 12 when the event is edited", () => {
    const stored = { ...series, recurrence_interval: 26 };
    const loaded = loadedTimes(stored, null, ZONE);
    const values = editEventValues(stored, loaded, null, ZONE);
    expect(values.every).toBe("26");
    expect(editEventErrors(values, { event: stored, loaded, zone: ZONE, seriesStart: null })).toEqual({});
  });

  it("saves this date only with what the leader changed of its time and place", () => {
    const loaded = loadedTimes(series, occurrence, ZONE);
    const values = { ...editEventValues(series, loaded, null, ZONE), title: "Study at the park", location: "Park" };
    expect(dateOnlyUpdate(series, occurrence, values, ZONE)).toEqual({
      title: "Study at the park",
      description: "Bring a Bible.",
      location: "Park",
      is_rsvp_enabled: true,
    });
  });

  describe("the times This date only saves", () => {
    const save = (values: Partial<EventFormValues>, from: EditableEvent = series, date = occurrence) => {
      const initial = editEventValues(from, loadedTimes(from, date, ZONE), null, ZONE);
      const { start_time, end_time } = dateOnlyUpdate(from, date, { ...initial, ...values }, ZONE);
      return [start_time, end_time];
    };

    it("are the ones typed, on the church's clock after a clock change", () => {
      expect(save({ start: "2027-03-17T18:00", end: "2027-03-17T19:30" })).toEqual(["2027-03-17T23:00:00.000Z", "2027-03-18T00:30:00.000Z"]);
    });

    it("can be on another day, and end after midnight", () => {
      expect(save({ start: "2027-03-18T18:00", end: "2027-03-19T00:30" })).toEqual(["2027-03-18T23:00:00.000Z", "2027-03-19T05:30:00.000Z"]);
    });

    it("keep the one that was not changed", () => {
      expect(save({ end: "2027-03-17T22:00" })).toEqual([occurrence, "2027-03-18T03:00:00.000Z"]);
      expect(save({ start: "2027-03-17T19:00" })).toEqual(["2027-03-18T00:00:00.000Z", "2027-03-18T02:30:00.000Z"]);
      expect(save({ title: "Other" })).toEqual([undefined, undefined]);
    });

    it("have no end when the date has none, until a new start suggests one", () => {
      const open = { ...series, end_time: null };
      expect(save({ title: "Other" }, open)).toEqual([undefined, undefined]);
      const values = withStart(editEventValues(open, loadedTimes(open, occurrence, ZONE), null, ZONE), "2027-03-17T19:00", true);
      expect(save(values, open)).toEqual(["2027-03-18T00:00:00.000Z", "2027-03-18T01:00:00.000Z"]);
    });

    it("leave a stored end no later than the start alone until a time changes", () => {
      const flat = { ...series, end_time: series.start_time };
      expect(save({ title: "Other" }, flat)).toEqual([undefined, undefined]);
      expect(save({ start: "2027-03-17T20:15" }, flat)).toEqual(["2027-03-18T01:15:00.000Z", "2027-03-18T02:00:00.000Z"]);
    });

    it("read an end typed in the repeated autumn hour as after a start in its second pass", () => {
      const second = "2027-11-07T07:15:00.000Z";
      const autumn = { ...series, start_time: second, end_time: "2027-11-07T07:20:00.000Z" };
      expect(save({ end: "2027-11-07T01:30" }, autumn, second)).toEqual([second, "2027-11-07T07:30:00.000Z"]);
    });

    it("keep a typed end in a repeat shorter than an hour", () => {
      const second = "2027-04-03T15:05:00.000Z";
      const autumn = { ...series, start_time: second, end_time: "2027-04-03T15:10:00.000Z" };
      const zone = "Australia/Lord_Howe";
      const initial = editEventValues(autumn, loadedTimes(autumn, second, zone), null, zone);
      const row = dateOnlyUpdate(autumn, second, { ...initial, end: "2027-04-04T01:50" }, zone);
      expect(row.end_time).toBe("2027-04-03T15:20:00.000Z");
    });
  });

  it("checks the meeting only when it is saved", () => {
    const values = { ...form(), meetingUrl: "http://x" };
    expect(editEventErrors(values, null)).toEqual({});
    expect(editEventErrors(values, { event: series, loaded: loadedTimes(series, null, ZONE), zone: ZONE, seriesStart: null }).meeting_url).toBeDefined();
  });

  it("says when This date only would leave changes behind", () => {
    const loaded = loadedTimes(series, occurrence, ZONE);
    const initial = editEventValues(series, loaded, null, ZONE);
    expect(everyDateOnlyChanges(series, { ...initial, title: "Other" }, initial, false, false)).toBe(false);
    expect(everyDateOnlyChanges(series, { ...initial, start: "2027-03-18T18:00", end: "2027-03-18T19:00" }, initial, false, false)).toBe(false);
    expect(everyDateOnlyChanges(series, { ...initial, showAttendees: false }, initial, false, false)).toBe(true);
    expect(everyDateOnlyChanges(series, { ...initial, meetingUrl: "" }, initial, false, false)).toBe(true);
    expect(everyDateOnlyChanges(series, initial, initial, true, false)).toBe(true);
    expect(everyDateOnlyChanges(series, { ...initial, headCounts: { ...initial.headCounts, ask_head_counts: true } }, initial, false, false)).toBe(true);
    expect(everyDateOnlyChanges(series, { ...initial, showAsHost: false }, initial, false, false)).toBe(true);
  });

  it("names whether you show as a host only to the person who has the switch", () => {
    expect(everyDateOnlyLine(false)).toBe(
      "Changes to the cover photo, who can see who’s coming, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date.",
    );
    expect(everyDateOnlyLine(true)).toBe(
      "Changes to the cover photo, who can see who’s coming, whether you show as a host, online meeting, reminder, calendar subscriptions, head counts, spot limit, questions or food needs are saved only for every date.",
    );
  });
});

describe("Show me as a host", () => {
  const loaded = loadedTimes(series, null, ZONE);
  const values = editEventValues(series, loaded, null, ZONE);

  it("is on for a new event, and the row carries the choice", () => {
    expect(form().showAsHost).toBe(true);
    expect(newEventRow(form(), "g1", ZONE).show_maker_as_host).toBe(true);
    expect(newEventRow(form({ showAsHost: false }), "g1", ZONE).show_maker_as_host).toBe(false);
  });

  it("starts from the event's own choice", () => {
    expect(values.showAsHost).toBe(true);
    expect(editEventValues({ ...series, show_maker_as_host: false }, loaded, null, ZONE).showAsHost).toBe(false);
  });

  it("is saved for every date only by the maker, and only once they changed it", () => {
    const save = (showAsHost: boolean, shownAsHost: boolean | null) =>
      eventUpdate(series, { ...values, showAsHost }, loaded, ZONE, false, null, false, shownAsHost);
    expect(save(false, true)).toMatchObject({ show_maker_as_host: false });
    expect(save(true, false)).toMatchObject({ show_maker_as_host: true });
    expect(save(true, true)).not.toHaveProperty("show_maker_as_host");
    expect(save(false, false)).not.toHaveProperty("show_maker_as_host");
    // A failed save that carried it may have landed, so the next one sends the switch as it stands.
    expect(eventUpdate(series, values, loaded, ZONE, false, null, false, true, true)).toMatchObject({ show_maker_as_host: true });
    expect(eventUpdate(series, values, loaded, ZONE, false, null, false, null, true)).not.toHaveProperty("show_maker_as_host");
    // Anyone else's save, and one made as an installed app makes it, leaves it out.
    expect(save(false, null)).not.toHaveProperty("show_maker_as_host");
    expect(eventUpdate(series, values, loaded, ZONE, false)).not.toHaveProperty("show_maker_as_host");
  });

  it("is never saved for one date, or on a date moved on its own", () => {
    expect(dateOnlyUpdate(series, "2027-03-18T01:00:00.000Z", { ...values, showAsHost: false }, ZONE)).not.toHaveProperty("show_maker_as_host");
    const moved = { ...series, series_id: "s0" };
    expect(eventUpdate(moved, { ...values, showAsHost: false }, loaded, ZONE, false, null, false, true)).not.toHaveProperty("show_maker_as_host");
  });
});

describe("what a Going answer is asked for", () => {
  const asked = { ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: true };

  it("starts off for a new event and from the stored row for one edited", () => {
    expect(form().headCounts).toEqual(NO_HEAD_COUNT_SETTINGS);
    expect(editEventValues({ ...series, ...asked }, loadedTimes(series, null, ZONE), null, ZONE).headCounts).toEqual(asked);
  });

  it("is saved with a new event and with every date, never with one date", () => {
    const values = form({ headCounts: asked });
    const loaded = { start: values.start, end: values.end };
    expect(newEventRow(values, "g1", ZONE)).toMatchObject(asked);
    expect(eventUpdate(series, values, loaded, ZONE, false)).toMatchObject(asked);
    const oneDate = [
      eventUpdate({ ...series, series_id: "s1" }, values, loaded, ZONE, false),
      dateOnlyUpdate(series, "2027-03-18T01:00:00.000Z", values, ZONE),
    ];
    for (const row of oneDate) for (const column of Object.keys(asked)) expect(row).not.toHaveProperty(column);
  });
});

describe("questions and food needs", () => {
  const question = { id: "q1", kind: "short_answer" as const, prompt: "What can you bring?", is_required: false, choices: [] };

  it("saves the food needs setting with a new event and every date, never with one date", () => {
    const values = form({ foodNeeds: true });
    const loaded = { start: values.start, end: values.end };
    expect(newEventRow(values, "g1", ZONE).ask_food_needs).toBe(true);
    expect(eventUpdate(series, values, loaded, ZONE, false).ask_food_needs).toBe(true);
    expect(eventUpdate({ ...series, series_id: "s1" }, values, loaded, ZONE, false)).not.toHaveProperty("ask_food_needs");
    expect(dateOnlyUpdate(series, "2027-03-18T01:00:00.000Z", values, ZONE)).not.toHaveProperty("ask_food_needs");
  });

  it("starts from what is stored, and counts a change to either as one for every date", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const initial = editEventValues({ ...series, ask_food_needs: true }, loaded, null, ZONE, [question]);
    expect([initial.foodNeeds, initial.questions]).toEqual([true, [question]]);
    expect(everyDateOnlyChanges(series, initial, initial, false, false)).toBe(false);
    expect(everyDateOnlyChanges(series, { ...initial, foodNeeds: false }, initial, false, false)).toBe(true);
    expect(everyDateOnlyChanges(series, { ...initial, questions: [{ ...question, prompt: "Bring" }] }, initial, false, false)).toBe(true);
  });
});

describe("Delete event's This date only", () => {
  it("is the web's cancelled row for the date", () => {
    const occurrence = "2027-03-18T01:00:00Z";
    expect(cancelledDateRow(series as Event, occurrence)).toEqual({
      title: "Weekly study",
      start_time: "2027-03-18T01:00:00.000Z",
      end_time: "2027-03-18T02:30:00.000Z",
      group_id: "g1",
      calendar_id: "cal1",
      series_id: "s1",
      series_occurrence_date: "2027-03-18T01:00:00.000Z",
      is_cancelled: true,
    });
  });
});

describe("a spot limit and a reply-by date", () => {
  const spots = { limit: "12", replyBy: "2027-03-09T17:00" };
  const oneOff: EditableEvent = { ...series, id: "e1", recurrence_frequency: null, recurrence_end_mode: null, spot_limit: 8, reply_by: "2027-03-02T23:00:00.000Z" };
  const loaded = loadedTimes(oneOff, null, ZONE);

  it("are saved with a new event, the reply-by date on the church's clock", () => {
    expect(newEventRow(form({ spots }), "g1", ZONE)).toMatchObject({ spot_limit: 12, reply_by: "2027-03-09T23:00:00.000Z" });
    expect(newEventRow(form({ spots, repeats: true }), "g1", ZONE)).toMatchObject({ spot_limit: 12, reply_by: null });
  });

  it("are checked against the event's start, and not while Ask for RSVPs is off", () => {
    const wrong = { limit: "0", replyBy: "2027-03-10T09:00" };
    expect(newEventErrors(form({ spots: wrong }), ZONE)).toEqual({ spot_limit: SPOT_LIMIT_ERROR, reply_by: REPLY_BY_ERROR });
    expect(newEventErrors(form({ spots: wrong, rsvp: false }), ZONE)).toEqual({});
  });

  it("catch a start moved before the reply-by date", () => {
    const values = { ...editEventValues(oneOff, loaded, null, ZONE), start: "2027-03-02T16:00", end: "2027-03-02T17:00" };
    expect(editEventErrors(values, { event: oneOff, loaded, zone: ZONE, seriesStart: null })).toEqual({ reply_by: REPLY_BY_ERROR });
  });

  it("start from what is stored, and one date saves neither", () => {
    const values = editEventValues(oneOff, loaded, null, ZONE);
    expect(values.spots).toEqual({ limit: "8", replyBy: "2027-03-02T17:00" });
    expect(eventUpdate(oneOff, values, loaded, ZONE, false)).toMatchObject({ spot_limit: 8, reply_by: oneOff.reply_by });
    const oneDate = dateOnlyUpdate(series, "2027-03-18T01:00:00.000Z", values, ZONE);
    for (const column of ["spot_limit", "reply_by"]) expect(oneDate).not.toHaveProperty(column);
    expect(everyDateOnlyChanges(series, { ...values, spots: { ...values.spots, limit: "9" } }, values, false, false)).toBe(true);
  });

  it("suggest a reply-by date before the start", () => {
    const suggested = firstReplyBy("2027-03-10T09:00", ZONE, new Date("2027-03-01T12:00:00Z"));
    expect(suggested < "2027-03-10T09:00").toBe(true);
  });
});

describe("parking, entrance, accessibility and the contact on the day", () => {
  const ann = { id: "p1", first_name: "Ann", last_name: "Sampleton", preferred_name: null, suffix: null };
  const stored = { parking: "Lot B", entrance: null, accessibility: "Ramp at the side door", contact_profile_id: "p1" };

  it("start empty on a new event, and as stored on an edit", () => {
    expect(form()).toMatchObject({ parking: "", entrance: "", accessibility: "", contactId: null });
    const loaded = loadedTimes(series, null, ZONE);
    expect(editEventValues(series, loaded, null, ZONE, [], stored)).toMatchObject({
      parking: "Lot B",
      entrance: "",
      accessibility: "Ramp at the side door",
      contactId: "p1",
    });
  });

  it("go into the row Add event inserts, trimmed, with a blank as null", () => {
    const row = newEventRow(form({ parking: " Lot B ", entrance: "  ", contactId: "p1" }), "g1", ZONE, false, [ann]);
    expect(row).toMatchObject({ parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "p1" });
  });

  it("are in no save of the event's own row, for every date or one", () => {
    const loaded = loadedTimes(series, null, ZONE);
    const values = { ...editEventValues(series, loaded, null, ZONE, [], stored), parking: "Street", contactId: null };
    for (const update of [eventUpdate(series, values, loaded, ZONE, false), dateOnlyUpdate(series, series.start_time, values, ZONE)]) {
      for (const column of ["parking", "entrance", "accessibility", "contact_profile_id"]) expect(update).not.toHaveProperty(column);
    }
  });

  it("show someone who is no longer a host as no contact, and keep the stored contact when the hosts couldn't be read", () => {
    expect(gettingThereOf(form({ contactId: "p1" }), [ann]).contact_profile_id).toBe("p1");
    expect(gettingThereOf(form({ contactId: "p1" }), []).contact_profile_id).toBeNull();
    expect(gettingThereOf(form({ contactId: null }), null, "p1").contact_profile_id).toBe("p1");
  });
});

describe("a copy", () => {
  // What a copy does with every column the form reads, so a new one stops the typecheck until someone decides.
  const COLUMNS = {
    title: "copied",
    description: "copied",
    location: "copied",
    is_rsvp_enabled: "copied",
    show_attendee_list: "copied",
    show_maker_as_host: "copied",
    chat_enabled: "copied",
    ask_head_counts: "copied",
    allow_others: "copied",
    others_limit: "copied",
    ask_childcare: "copied",
    ask_food_needs: "copied",
    spot_limit: "copied",
    recurrence_frequency: "copied",
    recurrence_interval: "copied",
    recurrence_end_mode: "copied",
    recurrence_count: "copied",
    meeting_url: "copied",
    meeting_id: "copied",
    meeting_passcode: "copied",
    meeting_show_on_dashboard: "copied",
    meeting_lead_minutes: "copied",
    reminder_days_before: "copied",
    calendar_meeting_details: "copied",
    calendar_event_notes: "copied",
    calendar_event_location: "copied",
    // Stored as the new event's own file, once the event exists.
    cover_photo_url: "apart",
    cover_photo_shape: "apart",
    cover_photo_description: "apart",
    group_id: "fresh",
    calendar_id: "fresh",
    created_by: "fresh",
    start_time: "date",
    end_time: "date",
    reply_by: "date",
    recurrence_until: "date",
    id: "system",
    series_id: "system",
    series_occurrence_date: "system",
    series_home_date: "system",
    is_cancelled: "system",
    date_cancelled_at: "system",
    cancel_placeholder: "system",
    cancel_hidden: "system",
    event_cancelled_at: "system",
    event_cancel_shown_until: "system",
  } as const satisfies Record<keyof EditableEvent, "copied" | "apart" | "fresh" | "date" | "system">;
  /** Every setting on something other than what a new event starts with. */
  const FULL: EditableEvent = {
    ...series,
    is_rsvp_enabled: true,
    show_attendee_list: false,
    show_maker_as_host: false,
    ask_head_counts: true,
    allow_others: true,
    others_limit: 3,
    ask_childcare: true,
    ask_food_needs: true,
    spot_limit: 12,
    reply_by: "2027-03-01T00:00:00.000Z",
    recurrence_frequency: "monthly",
    recurrence_interval: 2,
    recurrence_end_mode: "count",
    recurrence_count: 7,
    recurrence_until: null,
    meeting_id: "123",
    meeting_passcode: "456",
    meeting_show_on_dashboard: false,
    meeting_lead_minutes: 30,
    reminder_days_before: 7,
    calendar_meeting_details: false,
    calendar_event_notes: false,
    calendar_event_location: false,
    event_cancelled_at: "2027-01-01T00:00:00.000Z",
  };
  const THERE = { parking: "Street", entrance: "Side door", accessibility: "A ramp", contact_profile_id: "leader" };
  const person = (id: string) => ({ id, first_name: id, last_name: null, preferred_name: null, suffix: null, avatar_url: null });
  const copyOf = (event: Partial<EditableEvent> = {}, over: Partial<EventCopySource> = {}): EventCopySource => ({
    event: { ...FULL, ...event },
    showAsHost: false,
    membersAddItems: false,
    there: THERE,
    coHosts: [{ id: "a", person: person("a") }],
    questions: [],
    items: [],
    cover: null,
    contactChoices: [person("leader")],
    messagesOn: true,
    settings: { sharing: { joinDetails: true, notes: true, location: true }, reminders: REMINDERS },
    ...over,
  });
  const start = (event?: Partial<EditableEvent>, over?: Partial<EventCopySource>) => copyEventValues(copyOf(event, over), ZONE);
  const ONCE = { recurrence_frequency: null, recurrence_interval: 1, recurrence_end_mode: null, recurrence_count: null } as const;

  it("adds an event with every setting of the first one", () => {
    const row = newEventRow(withCopiedStart(start(), { date: "2028-01-07" }), "g1", ZONE, true, [person("leader")]);
    const copied = Object.entries(COLUMNS).filter(([column, kind]) => kind === "copied" && column !== "chat_enabled");
    expect(row).toMatchObject(Object.fromEntries(copied.map(([column]) => [column, FULL[column as keyof EditableEvent]])));
    expect(row).toMatchObject({ ...THERE, reply_by: null, recurrence_until: null });
    for (const [column, kind] of Object.entries(COLUMNS)) if (kind === "system") expect(row).not.toHaveProperty(column);
  });

  it("has no date until one is chosen, and then keeps the times and the length", () => {
    const values = start();
    expect([values.start, values.end, values.until, values.spots.replyBy]).toEqual(["", "", "", ""]);
    expect(newEventErrors(values, ZONE)).toEqual({ start_time: CHOOSE_DATE });
    const chosen = withCopiedStart(values, { date: "2028-01-07" });
    expect([chosen.start, chosen.end]).toEqual(["2028-01-07T19:00", "2028-01-07T20:30"]);
    expect(newEventErrors(chosen, ZONE)).toEqual({});
  });

  it("leaves the end empty for an event with none, and ends a day chosen for it an hour after the start's time", () => {
    const chosen = withCopiedStart(start({ end_time: null }), { date: "2028-01-07" });
    expect(chosen.end).toBe("");
    expect(newEventRow(chosen, "g1", ZONE).end_time).toBeNull();
    expect(withCopiedEnd(chosen, { date: "2028-01-07" }).end).toBe("2028-01-07T20:00");
    expect(withCopiedEnd(withCopiedStart(start(), { date: "2028-01-07" }), { date: "2028-01-08", clock: "09:00" }).end).toBe("2028-01-08T09:00");
  });

  it("asks for the date it stops repeating", () => {
    const values = start({ recurrence_end_mode: "until", recurrence_until: "2028-01-01T00:00:00.000Z" });
    expect(newEventErrors(values, ZONE).recurrence_until).toBe("Enter the date the event stops repeating.");
  });

  it("copies the chat for one date only, and while Messages is on", () => {
    const chat = (event: Partial<EditableEvent>, messagesOn: boolean) =>
      newEventRow(withCopiedStart(start({ chat_enabled: true, show_attendee_list: true, ...event }, { messagesOn }), { date: "2028-01-07" }), "g1", ZONE, messagesOn).chat_enabled;
    expect(chat(ONCE, true)).toBe(true);
    expect(chat(ONCE, false)).toBeUndefined();
    expect(chat({}, true)).toBeUndefined();
  });

  it("keeps a contact who can host, a co-host in the form among them, and no one else", () => {
    const contact = (id: string) => start({}, { there: { ...THERE, contact_profile_id: id } }).contactId;
    expect([contact("leader"), contact("a"), contact("maker")]).toEqual(["leader", "a", null]);
  });

  it("starts a reply-by date on the next whole hour while the event has no date", () => {
    expect(firstReplyBy("", ZONE, new Date("2027-03-01T15:20:00Z"))).toBe("2027-03-01T10:00");
  });
});
