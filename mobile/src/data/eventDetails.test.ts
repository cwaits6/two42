import type { DetailsArgs } from "@/shared/answerDetails";

import { ReadError } from "./backend";
import { readAnswerDetails, readFormEventIds, saveAnswer } from "./eventDetails";
import { ok, recordingClient, refused, type Answer } from "./testing/recordingClient";
import type { Event, Viewer } from "./types";

jest.mock("@/log", () => ({ logError: jest.fn(() => "ref-1"), logWarn: jest.fn(() => "ref-2") }));

/** A client whose functions page like tables; what a test doesn't name answers with no rows. */
function recording(answers: Record<string, Answer | Answer[]>) {
  const { client, queries } = recordingClient(new Proxy(answers, { get: (held, name: string) => held[name] ?? ok([]) }));
  const rpcs: [name: string, args: unknown][] = [];
  const rpc = (name: string, args: unknown) => (rpcs.push([name, args]), client.from(name));
  return { client: { from: client.from, rpc } as unknown as typeof client, queries, rpcs };
}
/** One page of rows, then the empty page that ends the read. */
const page = (rows: unknown[]) => [ok(rows), ok([])];

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const event = {
  id: "e1",
  group_id: "g1",
  start_time: "2099-03-01T00:00:00Z",
  series_id: null,
  series_occurrence_date: null,
  ask_head_counts: true,
  allow_others: true,
  others_limit: 2,
  ask_childcare: false,
  ask_food_needs: true,
} as Event;
const key = { eventId: "e1", date: "2099-02-28", editedId: null };
const question = { id: "q1", kind: "choice", prompt: "Meal", is_required: true, position: 0, event_question_choices: [{ id: "c1", label: "Chicken", position: 0 }] };
const answers = {
  event_questions: ok([question]),
  event_answer_notes: page([{ profile_id: "u2", note: "Running late." }, { profile_id: "u1", note: "Bringing pie." }]),
  event_short_answers: page([
    { profile_id: "u2", question_id: "q2", answer: "Theirs" },
    { profile_id: "u1", question_id: "q2", answer: "Mine" },
  ]),
  event_choice_answers: page([
    { profile_id: "u2", question_id: "q1", choice_id: "c1" },
    { profile_id: "u1", question_id: "q1", choice_id: "c2" },
  ]),
  event_answer_food_needs: page([{ profile_id: "u2", food_needs: "No nuts" }]),
  event_others_choices: ok([{ choice_id: "c1", people: 2 }]),
};
const details: DetailsArgs = { _note: "", _short_answers: [], _people: [{ profile_id: "u1", food_needs: "", choices: [] }], _others_choices: [] };

describe("what was said with an event's answers", () => {
  it("fills a host's own form with their own rows only, and keeps everyone's for the host list", async () => {
    const { client } = recording({ ...answers, event_choice_totals: ok([{ choice_id: "c1", people: 3 }]) });
    const read = (await readAnswerDetails(client, viewer, event, key, { isHost: true, open: true }))!;
    expect(read.own).toEqual({ note: "Bringing pie.", shortAnswers: { q2: "Mine" }, foodNeeds: null, choices: { q1: "c2" }, others: { c1: 2 } });
    expect(read.host!.notes).toHaveLength(2);
    expect(read.host!.totals).toEqual([{ choice_id: "c1", people: 3 }]);
  });

  it("asks for no host list for a member, and scopes every read to the church, the event and the date", async () => {
    const { client, queries, rpcs } = recording(answers);
    const read = (await readAnswerDetails(client, viewer, event, key, { isHost: false, open: true }))!;
    expect(read.host).toBeNull();
    expect(rpcs.map(([name]) => name)).toEqual(["supper_my_party_ids"]);
    for (const table of ["event_answer_notes", "event_short_answers", "event_choice_answers", "event_answer_food_needs"]) {
      expect(queries[table][0]).toEqual(
        expect.arrayContaining([["eq", "org_id", "o1"], ["eq", "event_id", "e1"], ["eq", "occurrence_date", "2099-02-28"]]),
      );
    }
    expect(queries.event_others_choices[0]).toEqual(
      expect.arrayContaining([
        ["eq", "org_id", "o1"],
        ["eq", "event_answer_counts.event_id", "e1"],
        ["eq", "event_answer_counts.occurrence_date", "2099-02-28"],
      ]),
    );
  });

  it("reads nothing for a member once the date is over", async () => {
    const { client, queries } = recording(answers);
    expect(await readAnswerDetails(client, viewer, event, key, { isHost: false, open: false })).toBeNull();
    expect(queries).toEqual({});
  });

  it("fills food needs in from the member's own Supper club parties, never another's", async () => {
    const { client, queries } = recording({
      ...answers,
      supper_my_party_ids: ok(["p1"]),
      supper_party_notes: ok([{ food_notes: "No shellfish" }]),
    });
    const read = (await readAnswerDetails(client, viewer, event, key, { isHost: true, open: true }))!;
    expect(read.prefill).toBe("No shellfish");
    expect(queries.supper_party_notes[0]).toContainEqual(["in", "party_id", ["p1"]]);
    expect(queries.supper_party_notes[0]).toContainEqual(["order", "updated_at", { ascending: false }]);
  });

  it("doesn't read Supper club for someone with no party, or once food needs are saved, even empty", async () => {
    const alone = recording(answers);
    expect((await readAnswerDetails(alone.client, viewer, event, key, { isHost: false, open: true }))!.prefill).toBeNull();
    expect(alone.queries.supper_party_notes).toBeUndefined();

    const saved = recording({ ...answers, event_answer_food_needs: page([{ profile_id: "u1", food_needs: null }]) });
    const read = (await readAnswerDetails(saved.client, viewer, event, key, { isHost: false, open: true }))!;
    expect(read.own.foodNeeds).toBe("");
    expect(read.prefill).toBeNull();
    expect(saved.rpcs).toEqual([]);
  });

  // A form opened without what was saved would delete it on Save.
  it.each([
    "event_questions",
    "event_answer_notes",
    "event_short_answers",
    "event_choice_answers",
    "event_answer_food_needs",
    "event_others_choices",
  ])("fails the page's read when %s can't be read", async (table) => {
    const { client } = recording({ ...answers, [table]: refused });
    await expect(readAnswerDetails(client, viewer, event, key, { isHost: false, open: true })).rejects.toThrow(ReadError);
  });
});

describe("saving an answer with everything said with it", () => {
  const counts = { others_adults: 1, others_kids: 0, childcare_kids: 0 };

  it("sends the answer, the counts and the details in one call", async () => {
    const { client, rpcs } = recording({});
    expect(await saveAnswer(client, viewer, event, ["u1", "u2"], "yes", { counts, details })).toEqual({ ok: true });
    expect(rpcs).toEqual([
      [
        "rsvp_answer_set",
        expect.objectContaining({
          _event_id: "e1",
          _occurrence_date: "2099-02-28",
          _profile_ids: ["u1", "u2"],
          _status: "yes",
          _others_adults: 1,
          ...details,
        }),
      ],
    ]);
  });

  it("sends no counts with Maybe", async () => {
    const { client, rpcs } = recording({});
    await saveAnswer(client, viewer, event, ["u1"], "maybe", { counts, details });
    expect(rpcs[0][1]).not.toHaveProperty("_others_adults");
  });

  it.each([
    ["EA001", "Answer every required question."],
    ["EA002", "Choose for each of your others coming."],
    ["EA003", "Choose for no more people than are coming."],
    ["42501", "Couldn't save your reply. Try again."],
  ])("says what stopped the save for %s", async (code, message) => {
    const { client } = recording({ rsvp_answer_set: { data: null, error: { code } } });
    expect(await saveAnswer(client, viewer, event, ["u1"], "yes", { counts, details })).toEqual({ ok: false, message });
  });
});

describe("the events whose quick Going opens their form", () => {
  it("asks for the groups shown, and answers null when they can't be read", async () => {
    const { client, rpcs } = recording({ event_ids_opening_form: ok(["e1"]) });
    expect(await readFormEventIds(client, ["g1", "g2"])).toEqual(["e1"]);
    expect(rpcs).toEqual([["event_ids_opening_form", { _group_ids: ["g1", "g2"] }]]);
    expect(await readFormEventIds(recording({ event_ids_opening_form: refused }).client, ["g1"])).toBeNull();
  });
});
