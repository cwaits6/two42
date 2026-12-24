import { createSupabaseAnswerNotices } from "./answerNotices";
import { ReadError } from "./backend";
import { ok, recordingClient, refused, type Answer } from "./testing/recordingClient";
import type { Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const SERIES = { id: "s1", start_time: "2026-01-01T15:00:00Z", end_time: null, is_rsvp_enabled: true, recurrence_frequency: "weekly", recurrence_end_mode: "never" };
// The paged read of edited dates is sent first, so its empty page is the first answer.
const events = (series: unknown) => [ok([]), ok(series)];
const answers = (over: Record<string, Answer | Answer[]> = {}) => ({
  events: events(SERIES),
  event_answer_choices: ok(null),
  notification_choices: ok({ push_answers: true, email_answers: false }),
  ...over,
});

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
});

describe("when a host is told about answers", () => {
  it("is Once a day when they never chose, read for the member inside the church", async () => {
    const { client, queries } = recordingClient(answers());
    expect(await createSupabaseAnswerNotices(client).answerNotices(viewer, "g1", "s1")).toEqual({
      choice: "daily",
      push: true,
      email: false,
      repeats: true,
    });
    expect(queries.events[0]).toEqual(expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "group_id", "g1"], ["eq", "id", "s1"]]));
    expect(queries.event_answer_choices[0]).toEqual(
      expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "event_id", "s1"], ["eq", "profile_id", "u1"]]),
    );
  });

  it("is their saved choice", async () => {
    const { client } = recordingClient(answers({ event_answer_choices: ok({ choice: "off" }) }));
    expect(await createSupabaseAnswerNotices(client).answerNotices(viewer, "g1", "s1")).toMatchObject({ choice: "off" });
  });

  it("is nothing for an event with no answers to come", async () => {
    const { client } = recordingClient(answers({ events: events({ ...SERIES, recurrence_frequency: null }) }));
    expect(await createSupabaseAnswerNotices(client).answerNotices(viewer, "g1", "s1")).toBeNull();
  });

  it.each(["events", "event_answer_choices", "notification_choices"])("throws when %s can't be read", async (table) => {
    const { client } = recordingClient(answers({ [table]: refused }));
    await expect(createSupabaseAnswerNotices(client).answerNotices(viewer, "g1", "s1")).rejects.toBeInstanceOf(ReadError);
  });

  it("saves through the database's own function, and says so when it can't", async () => {
    const saved = recordingClient({});
    expect(await createSupabaseAnswerNotices(saved.client).saveAnswerChoice(viewer, "s1", "each")).toEqual({ ok: true });
    expect(saved.rpcs).toEqual([["event_answer_choice_set", { _event_id: "s1", _choice: "each" }]]);
    const failed = recordingClient({}, { rpc: { event_answer_choice_set: refused } });
    expect(await createSupabaseAnswerNotices(failed.client).saveAnswerChoice(viewer, "s1", "each")).toEqual({
      ok: false,
      message: "Couldn't save your choice. Try again.",
    });
  });
});
