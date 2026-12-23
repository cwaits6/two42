import type { CancelledDateRow, DateOnlyRow, NewEvent } from "@/screens/calendar/eventFormRows";
import type { EventQuestion } from "@/shared/questions";

import { ReadError } from "./backend";
import { createSupabaseEventWrites, EDITABLE_EVENT_COLUMNS } from "./eventWrites";
import { ok, recordingClient, refused } from "./testing/recordingClient";
import type { Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1"), logWarn: jest.fn(() => "ref-2") }));

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group = { groupId: "g1", name: "Tuesday group" };

const newEvent = { title: "Supper", group_id: "g1", start_time: "2027-03-10T15:00:00.000Z" } as NewEvent;

describe("adding an event", () => {
  it("adds it to the group's earliest calendar, as the member", async () => {
    const { client, queries } = recordingClient({ event_calendars: ok({ id: "cal1" }), events: ok([{ id: "e9" }]) });
    expect(await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, [])).toEqual({ ok: true, id: "e9" });
    expect(queries.event_calendars[0]).toEqual([
      ["select", "id"],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["order", "created_at"],
      ["order", "id"],
      ["limit", 1],
      ["maybeSingle"],
    ]);
    expect(queries.events[0]).toEqual([
      ["insert", { ...newEvent, group_id: "g1", calendar_id: "cal1", created_by: "u1" }],
      ["select", "id"],
    ]);
  });

  it("adds the calendar first for a group that has none", async () => {
    const { client, queries } = recordingClient({
      event_calendars: [ok(null), ok({ id: "cal2" })],
      events: ok([{ id: "e9" }]),
    });
    await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, []);
    expect(queries.event_calendars[1]).toEqual([
      ["insert", { org_id: "o1", group_id: "g1", name: "Tuesday group", color: "#B85C38" }],
      ["select", "id"],
      ["single"],
    ]);
    expect(queries.events[0][0]).toEqual(["insert", expect.objectContaining({ calendar_id: "cal2" })]);
  });

  it("adds nothing when the calendar couldn't be looked up, so no second one is made", async () => {
    const { client, queries } = recordingClient({ event_calendars: refused });
    expect(await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, [])).toEqual({
      ok: false,
      message: "Couldn't add the event. Try again.",
    });
    expect(queries.event_calendars).toHaveLength(1);
    expect(queries.events).toBeUndefined();
  });

  it("is refused when the insert returns no row", async () => {
    const { client } = recordingClient({ event_calendars: ok({ id: "cal1" }), events: ok([]) });
    expect(await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, [])).toEqual({
      ok: false,
      message: "Couldn't add the event. Try again.",
    });
  });
});

const question: EventQuestion = { id: "q1", kind: "short_answer", prompt: "What can you bring?", is_required: true, choices: [] };

describe("an event's questions", () => {
  const added = { event_calendars: ok({ id: "cal1" }), events: ok([{ id: "e9" }]) };
  const refusedWith = (code: string) => ({ rpc: { event_questions_save: { data: null, error: { code } } } });

  it("saves a new event's questions once the event is in", async () => {
    const { client, rpcs } = recordingClient(added);
    expect(await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, [question])).toEqual({ ok: true, id: "e9" });
    expect(rpcs).toEqual([["event_questions_save", expect.objectContaining({ _event_id: "e9" })]]);
  });

  it("takes a new event back when its questions don't save", async () => {
    const { client, queries } = recordingClient(added, refusedWith("42501"));
    expect((await createSupabaseEventWrites(client).addEvent(viewer, group, newEvent, [question])).ok).toBe(false);
    expect(queries.events[1]).toEqual(expect.arrayContaining([["delete"], ["eq", "id", "e9"], ["eq", "org_id", "o1"]]));
  });

  it.each([
    ["EQ001", true],
    ["EQ002", true],
    ["42501", false],
  ])("on %s, says whether someone answered since the form was read", async (code, stale) => {
    const { client } = recordingClient({}, refusedWith(code));
    expect(await createSupabaseEventWrites(client).saveEventQuestions(viewer, "e1", [question], [])).toMatchObject({ ok: false, stale });
  });

  it("reads the questions with the ones people have answered, and throws when either fails", async () => {
    const rows = { event_questions: ok([{ ...question, position: 0, event_question_choices: [] }]) };
    const { client } = recordingClient(rows, { rpc: { event_answered_questions: ok(["q1"]) } });
    expect(await createSupabaseEventWrites(client).eventQuestions(viewer, "e1")).toEqual({ asked: [question], answeredIds: ["q1"] });
    const failing = recordingClient(rows, { rpc: { event_answered_questions: refused } });
    await expect(createSupabaseEventWrites(failing.client).eventQuestions(viewer, "e1")).rejects.toThrow(ReadError);
  });

  it("deletes a question of this event only, and counts no row as a failure", async () => {
    const { client, queries } = recordingClient({ event_questions: [ok([{ id: "q1" }]), ok([])] });
    const writes = createSupabaseEventWrites(client);
    expect(await writes.deleteEventQuestion(viewer, "e1", "q1")).toEqual({ ok: true });
    expect(queries.event_questions[0]).toEqual([
      ["delete"],
      ["eq", "org_id", "o1"],
      ["eq", "id", "q1"],
      ["eq", "event_id", "e1"],
      ["select", "id"],
    ]);
    expect(await writes.deleteEventQuestion(viewer, "e1", "q1")).toEqual({ ok: false, message: "Couldn't delete the question. Try again." });
  });
});

describe("saving an event", () => {
  it("updates the row in the member's org and group", async () => {
    const { client, queries } = recordingClient({ events: ok([{ id: "e1" }]) });
    expect(await createSupabaseEventWrites(client).saveEvent(viewer, "g1", "e1", { title: "Study" })).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([
      ["update", { title: "Study" }],
      ["eq", "org_id", "o1"],
      ["eq", "id", "e1"],
      ["eq", "group_id", "g1"],
      ["select", "id"],
    ]);
  });

  it("counts a save that matched no row as a failure", async () => {
    const { client } = recordingClient({ events: ok([]) });
    expect(await createSupabaseEventWrites(client).saveEvent(viewer, "g1", "e1", {})).toEqual({
      ok: false,
      message: "Couldn't save the event. Try again.",
    });
  });

  it("saves one date as a row of its own, by the member", async () => {
    const row = { title: "Study", series_id: "s1" } as DateOnlyRow;
    const { client, queries } = recordingClient({ events: ok([{ id: "e2" }]) });
    expect(await createSupabaseEventWrites(client).saveEventDate(viewer, row)).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([["insert", { ...row, created_by: "u1" }], ["select", "id"]]);
  });

  it("answers a refused date with the web's words", async () => {
    const { client } = recordingClient({ events: refused });
    expect(await createSupabaseEventWrites(client).saveEventDate(viewer, { series_id: "s1" } as DateOnlyRow)).toEqual({
      ok: false,
      message: "Couldn't save this date. Try again.",
    });
  });
});

describe("deleting", () => {
  it("deletes one date with a cancelled row", async () => {
    const row = { title: "Study", series_id: "s1", is_cancelled: true } as CancelledDateRow;
    const { client, queries } = recordingClient({ events: ok([{ id: "e3" }]) });
    expect(await createSupabaseEventWrites(client).cancelEventDate(viewer, row)).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([["insert", { ...row, created_by: "u1" }], ["select", "id"]]);
  });

  it("deletes the event's row in the member's org and group", async () => {
    const { client, queries } = recordingClient({ events: ok([{ id: "e1" }]) });
    expect(await createSupabaseEventWrites(client).deleteEvent(viewer, "g1", "e1")).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([
      ["delete"],
      ["eq", "org_id", "o1"],
      ["eq", "id", "e1"],
      ["eq", "group_id", "g1"],
      ["select", "id"],
    ]);
  });

  it("cancels a date moved on its own, so its series' date stays deleted", async () => {
    const { client, queries } = recordingClient({ events: ok([{ id: "e4" }]) });
    expect(await createSupabaseEventWrites(client).cancelMovedDate(viewer, "g1", "e4")).toEqual({ ok: true });
    expect(queries.events[0]).toEqual([
      ["update", { is_cancelled: true }],
      ["eq", "org_id", "o1"],
      ["eq", "id", "e4"],
      ["eq", "group_id", "g1"],
      ["not", "series_id", "is", null],
      ["select", "id"],
    ]);
    const none = recordingClient({ events: ok([]) });
    expect((await createSupabaseEventWrites(none.client).cancelMovedDate(viewer, "g1", "e4")).ok).toBe(false);
  });

  it("counts a delete that matched no row as a failure", async () => {
    const { client } = recordingClient({ events: ok([]) });
    expect(await createSupabaseEventWrites(client).deleteEvent(viewer, "g1", "e1")).toEqual({
      ok: false,
      message: "Couldn't delete the event. Try again.",
    });
    const cancelled = recordingClient({ events: refused });
    expect(await createSupabaseEventWrites(cancelled.client).cancelEventDate(viewer, { series_id: "s1" } as CancelledDateRow)).toEqual({
      ok: false,
      message: "Couldn't delete this date. Try again.",
    });
  });
});

describe("the form's reads", () => {
  it("reads the group's settings, filling defaults the group never saved", async () => {
    const { client, queries } = recordingClient({ group_settings: ok({ calendar_event_notes: false, event_reminders_enabled: false, event_reminder_default_days: 7 }) });
    expect(await createSupabaseEventWrites(client).eventFormSettings(viewer, "g1")).toEqual({
      sharing: { joinDetails: true, notes: false, location: true },
      reminders: { enabled: false, defaultDays: 7 },
    });
    expect(queries.group_settings[0]).toEqual([
      ["select", "calendar_meeting_details, calendar_event_notes, calendar_event_location, event_reminders_enabled, event_reminder_default_days"],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["maybeSingle"],
    ]);
  });

  it("opens the form without the settings when they couldn't be read", async () => {
    const { client } = recordingClient({ group_settings: refused });
    expect(await createSupabaseEventWrites(client).eventFormSettings(viewer, "g1")).toEqual({
      sharing: null,
      reminders: { enabled: true, defaultDays: 1 },
    });
  });

  it("reads the stored row in the member's org and group, and fails loudly", async () => {
    const { client, queries } = recordingClient({ events: ok({ id: "e1" }) });
    expect(await createSupabaseEventWrites(client).eventForEdit(viewer, "g1", "e1")).toEqual({ id: "e1" });
    expect(queries.events[0]).toEqual([
      ["select", EDITABLE_EVENT_COLUMNS],
      ["eq", "org_id", "o1"],
      ["eq", "group_id", "g1"],
      ["eq", "id", "e1"],
      ["maybeSingle"],
    ]);
    expect(EDITABLE_EVENT_COLUMNS.split(/,\s*/)).toContain("show_attendee_list");
    const failing = recordingClient({ events: refused });
    await expect(createSupabaseEventWrites(failing.client).eventForEdit(viewer, "g1", "e1")).rejects.toBeInstanceOf(ReadError);
  });
});
