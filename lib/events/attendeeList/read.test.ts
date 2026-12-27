import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Event } from "@/lib/types";
import { itemList, item, householdSignUp, ownSignUp, person } from "./fixtures";

type Row = Record<string, unknown>;

let tables: Record<string, Row[]>;
let functions: Record<string, unknown>;
/** The table or function whose read fails, and after how many of its pages. */
let fails: { step: string; columns?: string } | null;
let reads: { table: string; columns: string; filters: Record<string, unknown>; in: number }[];
/** What each function was asked, by its name. */
let asked: Record<string, unknown>;
let everyDate: unknown;
let everyDateAsked: number;

/** The page from row `from`. Rows the order leaves tied come the other way round on every second page, as the database may give them. */
function inOrder(rows: Row[], columns: string[], from: number): Row[] {
  const tied = Math.floor(from / 1000) % 2 ? [...rows].reverse() : [...rows];
  const compare = (a: unknown, b: unknown) => (a === b ? 0 : String(a ?? "") < String(b ?? "") ? -1 : 1);
  return tied.sort((a, b) => columns.reduce((so, column) => so || compare(a[column], b[column]), 0));
}

/** One answer in pages of a thousand, as the API gives it. */
function query(step: string, rows: Row[], read?: (typeof reads)[number]) {
  let found = rows;
  let window: [number, number] = [0, 999];
  const columns: string[] = [];
  const answer = () =>
    fails?.step === step && (!fails.columns || fails.columns === read?.columns)
      ? { data: null, error: { code: "57014" } }
      : { data: inOrder(found, columns, window[0]).slice(window[0], Math.min(window[1] + 1, window[0] + 1000)), error: null };
  const chain = {
    eq: (column: string, value: unknown) => {
      if (read) read.filters[column] = value;
      found = found.filter((row) => !(column in row) || row[column] === value);
      return chain;
    },
    in: (column: string, values: unknown[]) => {
      if (read) read.in = values.length;
      found = found.filter((row) => values.includes(row[column]));
      return chain;
    },
    or: () => chain,
    order: (column: string) => {
      columns.push(column);
      return chain;
    },
    range: (from: number, to: number) => {
      window = [from, to];
      return chain;
    },
    maybeSingle: () => {
      const { data, error } = answer();
      return Promise.resolve({ data: data?.[0] ?? null, error });
    },
    then: (resolve: (value: ReturnType<typeof answer>) => unknown) => Promise.resolve(answer()).then(resolve),
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => {
        const read = { table, columns, filters: {}, in: 0 };
        reads.push(read);
        return query(table, tables[table] ?? [], read);
      },
    }),
    rpc: (name: string, args: unknown) => {
      asked[name] = args;
      if (name !== "event_items_list") return query(name, (functions[name] as Row[]) ?? []);
      return Promise.resolve(fails?.step === name ? { data: null, error: { code: "1" } } : { data: functions[name], error: null });
    },
  }),
}));
vi.mock("@/lib/events/everyDateReads", () => ({
  getEveryDateSaved: async () => {
    everyDateAsked += 1;
    return everyDate;
  },
}));
vi.mock("@/lib/log", () => ({ logError: vi.fn(), logWarn: vi.fn() }));

const { logError } = await import("@/lib/log");
const { readAttendeeList } = await import("./read");

const DAY = "2026-10-04";
const NOW = new Date("2026-09-30T12:00:00Z");
const MARKS = { is_cancelled: false, date_cancelled_at: null, event_cancelled_at: null, cancel_placeholder: false };
const EVENT = {
  id: "e1", org_id: "o1", group_id: "g1", title: "Picnic", start_time: "2026-10-04T16:00:00Z", end_time: null, series_id: null, series_occurrence_date: null,
  recurrence_frequency: null, recurrence_interval: 1, recurrence_end_mode: "never", is_rsvp_enabled: true, spot_limit: null,
  ask_head_counts: true, allow_others: true, others_limit: 3, ask_childcare: false, ask_food_needs: true, ...MARKS,
} as unknown as Event;
const SERIES = { ...EVENT, recurrence_frequency: "weekly" } as Event;
const said = (user_id: string, date = DAY, status = "yes") => ({ id: `${user_id} ${date}`, event_id: "e1", user_id, status, occurrence_date: date, waiting_order: null, from_series: false });

const make = (event = EVENT, date = DAY, now = NOW) => readAttendeeList({ orgId: "o1", event, date, viewerId: "ann", now });
async function made(...args: Parameters<typeof make>) {
  const answer = await make(...args);
  if (answer === "gone" || answer === "failed") throw new Error(answer);
  return answer;
}
const namesOf = ({ listing }: Awaited<ReturnType<typeof made>>, list: string | null) =>
  listing.entries.filter((e) => e.list === list).flatMap((e) => e.people.map((p) => p.first_name));

beforeEach(() => {
  fails = null;
  reads = [];
  asked = {};
  everyDateAsked = 0;
  everyDate = { answers: [], counts: [], details: {} };
  tables = {
    organizations: [{ id: "o1", timezone: "America/New_York" }],
    groups: [{ id: "g1", org_id: "o1", name: "Young Couples" }],
    events: [],
    rsvps: [said("ann"), said("left")],
    profiles: [
      { ...person("left", "Left", "Smith", "f2"), is_unlisted: true, relationship: "primary" },
      { ...person("ann", "Ann", "Smith", "f1"), is_unlisted: false, relationship: "primary" },
    ],
    families_directory_full: [{ id: "f1", family_name: "Smith Family" }],
  };
  functions = {
    event_group_people: [person("ann", "Ann", "Smith", "f1"), person("bob", "Bob", "Jones")],
    event_items_list: itemList(),
  };
  vi.mocked(logError).mockClear();
});

describe("readAttendeeList", () => {
  it("names the group and whoever else can be read, someone hidden with no household", async () => {
    const answer = await made();
    expect(namesOf(answer, "going")).toEqual(["Ann", "Left"]);
    expect(namesOf(answer, "noReply")).toEqual(["Bob"]);
    expect(answer.listing.entries.find((e) => e.people[0].id === "left")?.familyId).toBeNull();
    expect(answer.read).toMatchObject({ title: "Picnic", groupName: "Young Couples", timeZone: "America/New_York" });
  });

  it.each([
    ["note to the hosts", "event_answer_notes", { note: "Can't make it" }],
    ["short answer", "event_short_answers", { question_id: "q1", answer: "By car" }],
  ])("names someone outside the group who gave only a %s", async (_what, table, given) => {
    tables.rsvps = [said("ann")];
    tables.event_questions = [
      { id: "q1", org_id: "o1", event_id: "e1", prompt: "How will you come?", kind: "short_answer", is_required: false, position: 0, event_question_choices: [] },
    ];
    tables[table] = [{ id: "a1", org_id: "o1", event_id: "e1", occurrence_date: DAY, profile_id: "left", ...given }];
    const answer = await made();
    expect(namesOf(answer, "going")).toEqual(["Ann"]);
    expect(namesOf(answer, null)).toEqual(["Left"]);
  });

  it("limits every table to the person's own church, and reads no address, phone or birthday", async () => {
    tables.events = [{ ...EVENT, id: "x1", series_id: "e1", series_occurrence_date: "2026-10-11T16:00:00Z" }];
    await made(SERIES);
    for (const { table, columns, filters } of reads) {
      expect([table, table === "organizations" ? filters.id : filters.org_id]).toEqual([table, "o1"]);
      if (table !== "events") expect(columns).not.toMatch(/\*|email|phone|birth|address/);
    }
    expect(reads.find((r) => r.table === "families_directory_full")?.columns).toBe("id, family_name");
  });

  it("asks for relationships only where a household's name is shared on the list", async () => {
    await made();
    expect(reads.filter((r) => r.columns === "id, relationship")).toHaveLength(0);
    functions.event_items_list = itemList([item("i1", "Dish")], [householdSignUp("i1", { id: "f9", name: "smith family", signer: "Sue" })]);
    const { labels } = await made();
    expect(Object.fromEntries(labels)).toEqual({ f1: "Smith Family (Ann)", f9: "smith family (Sue)" });
  });

  it("never adds a readable adult of the household who is outside the group to its shared name", async () => {
    tables.profiles = [
      { ...person("lee", "Lee", "Smith", "f1"), is_unlisted: false, relationship: "spouse" },
      { ...person("ann", "Ann", "Smith", "f1"), is_unlisted: false, relationship: "primary" },
    ];
    tables.rsvps = [said("ann"), said("lee")];
    functions.event_items_list = itemList([item("i1", "Dish")], [householdSignUp("i1", { id: "f9", name: "Smith Family", signer: "Sue" })]);
    const answer = await made();
    expect(answer.listing.entries.find((e) => e.familyId === "f1")?.people.map((p) => p.id)).toEqual(["ann", "lee"]);
    expect(answer.labels.get("f1")).toBe("Smith Family (Ann)");
  });

  it("reads every one of 2,500 people, and names outside the group a hundred at a time", async () => {
    const many = Array.from({ length: 2500 }, (_, i) => person(`p${i}`, `P${i}`, "Many"));
    const outside = Array.from({ length: 1200 }, (_, i) => ({ ...person(`x${i}`, `X${i}`, "Out"), is_unlisted: false }));
    functions.event_group_people = many;
    tables.profiles = outside;
    tables.rsvps = [...many.slice(0, 1500), ...outside].map((p) => said(p.id));
    const answer = await made();
    const named = answer.listing.entries.flatMap((e) => e.people.map((p) => p.id));
    expect(named).toHaveLength(3700);
    expect(new Set(named).size).toBe(3700);
    expect(answer.read.lists.going.count).toBe(2700);
    expect(Math.max(...reads.map((r) => r.in))).toBe(100);
  });

  it("reads every answer once when there are more than a page of each", async () => {
    const ids = Array.from({ length: 1500 }, (_, i) => `p${i}`);
    const answer = (id: string) => ({ id: `a-${id}`, org_id: "o1", event_id: "e1", occurrence_date: DAY, profile_id: id, question_id: "q1" });
    // Half under a household and half under one person, as the counts come.
    const holders = ids.map((id, i) => (i % 2 ? { family_id: `f-${id}`, profile_id: null } : { family_id: null, profile_id: id }));
    tables.event_answer_notes = ids.map((id) => ({ ...answer(id), note: `note ${id}` }));
    tables.event_short_answers = ids.map((id) => ({ ...answer(id), answer: `answer ${id}` }));
    tables.event_choice_answers = ids.map((id) => ({ ...answer(id), choice_id: "c1" }));
    functions.event_group_people = ids.map((id) => person(id, id, "Many"));
    functions.event_food_needs = ids.map((id) => ({ profile_id: id, food_needs: "Nuts" }));
    // Over a page on each side, so either id alone leaves a page of ties.
    const sets = [...holders, ...holders.map((h) => ({ family_id: h.family_id && `${h.family_id}b`, profile_id: h.profile_id && `${h.profile_id}b` }))];
    functions.event_attendee_counts = sets.map((h) => ({ ...h, others_adults: 1, others_kids: 0, childcare_kids: 0, waiting_order: null }));
    functions.event_attendee_choices = holders.flatMap((h) => ["c1", "c2", "c3"].map((choice_id) => ({ ...h, choice_id, people: 1 })));

    const { read } = await made();
    const { notes, shortAnswers, choices, foodNeeds, others } = read.details;
    for (const [what, rows, given] of [
      ["notes", notes, tables.event_answer_notes],
      ["short answers", shortAnswers, tables.event_short_answers],
      ["choices", choices, tables.event_choice_answers],
      ["food needs", foodNeeds, functions.event_food_needs],
      ["counts", read.counts, functions.event_attendee_counts],
      ["others' choices", others, functions.event_attendee_choices],
    ] as [string, readonly unknown[], Row[]][]) {
      expect(rows.length, what).toBe(given.length);
      expect(new Set(rows).size, what).toBe(given.length);
    }
  });

  it("finds a date edited on its own past the first page of them", async () => {
    const edited = (i: number, date: string) => ({ ...EVENT, id: `x${1000 + i}`, title: `Edited ${i}`, series_id: "e1", series_occurrence_date: date, start_time: date });
    tables.events = Array.from({ length: 1500 }, (_, i) => edited(i, new Date(Date.UTC(2027, 0, 1 + i, 17)).toISOString()));
    tables.events[1499] = edited(1499, "2026-10-11T16:00:00Z");
    expect((await made(SERIES, "2026-10-11")).read.title).toBe("Edited 1499");
  });

  it("gives two dates of a repeating event two lists", async () => {
    tables.rsvps = [said("ann"), said("bob", "2026-10-11")];
    expect(namesOf(await made(SERIES), "going")).toEqual(["Ann"]);
    const second = await made(SERIES, "2026-10-11");
    expect(namesOf(second, "going")).toEqual(["Bob"]);
    expect(second.read.start).toBe("2026-10-11T16:00:00.000Z");
  });

  it("gives each date only the notes and answers written for it", async () => {
    const days = [DAY, "2026-10-11"];
    const rows = (rest: (day: string) => Row) =>
      days.map((day) => ({ event_id: "e1", org_id: "o1", occurrence_date: day, profile_id: "ann", question_id: "q1", ...rest(day) }));
    tables.event_answer_notes = rows((day) => ({ note: `note ${day}` }));
    tables.event_short_answers = rows((day) => ({ answer: `answer ${day}` }));
    tables.event_choice_answers = rows((day) => ({ choice_id: `choice ${day}` }));
    for (const day of days) {
      const { details } = (await made(SERIES, day)).read;
      expect(details.notes).toEqual([expect.objectContaining({ note: `note ${day}` })]);
      expect(details.shortAnswers).toEqual([expect.objectContaining({ answer: `answer ${day}` })]);
      expect(details.choices).toEqual([expect.objectContaining({ choice_id: `choice ${day}` })]);
    }
  });

  it("takes nothing from another event on the same day", async () => {
    const rows = (rest: (event: string) => Row) =>
      ["e2", "e1"].map((event) => ({ event_id: event, org_id: "o1", occurrence_date: DAY, profile_id: "ann", question_id: `q-${event}`, ...rest(event) }));
    tables.event_questions = rows((event) => ({ id: `q-${event}`, prompt: `Question ${event}`, kind: "short_answer", is_required: false, position: 0, event_question_choices: [] }));
    tables.event_answer_notes = rows((event) => ({ note: `note ${event}` }));
    tables.event_short_answers = rows((event) => ({ answer: `answer ${event}` }));
    tables.event_choice_answers = rows((event) => ({ choice_id: `choice ${event}` }));
    tables.events = [
      { ...EVENT, id: "x2", title: "Book club", series_id: "e2", series_occurrence_date: EVENT.start_time, start_time: "2026-10-04T20:00:00Z" },
    ];
    const { read } = await made(SERIES);
    expect(read.title).toBe("Picnic");
    expect(new Date(read.start).toISOString()).toBe("2026-10-04T16:00:00.000Z");
    expect(read.asks.questions.map((q) => q.id)).toEqual(["q-e1"]);
    expect(read.details.notes.map((n) => n.note)).toEqual(["note e1"]);
    expect(read.details.shortAnswers.map((a) => a.answer)).toEqual(["answer e1"]);
    expect(read.details.choices.map((c) => c.choice_id)).toEqual(["choice e1"]);
  });

  it("takes a date edited on its own from its own row, its answers and what it asks from the series", async () => {
    const row = { ...EVENT, id: "x1", title: "Picnic indoors", series_id: "e1", series_occurrence_date: "2026-10-11T16:00:00Z", start_time: "2026-10-12T20:00:00Z", ask_food_needs: false } as Event;
    tables.events = [SERIES as unknown as Row];
    tables.rsvps = [said("bob", "2026-10-11")];
    const answer = await made(row, "2026-10-11");
    expect(answer.read).toMatchObject({ title: "Picnic indoors", start: "2026-10-12T20:00:00Z", asks: { foodNeeds: true } });
    expect(namesOf(answer, "going")).toEqual(["Bob"]);
    // Asked with the edited row's own id, these answer with nothing and no error.
    const series = { _event_id: "e1", _occurrence_date: "2026-10-11" };
    expect(asked).toMatchObject({
      event_attendee_counts: series,
      event_food_needs: series,
      event_attendee_choices: series,
      event_items_list: { _event_id: "e1", _date: "2026-10-11" },
    });
  });

  it("counts the viewer's household by its answer for every date, only while the page does", async () => {
    tables.rsvps = [];
    functions.my_household_profile_ids = ["bob"];
    everyDate = { answers: [{ event_id: "e1", profile_id: "bob", first_name: "Bob", status: "yes" }], counts: [], details: {} };
    // An answer of bare ids, which the pages above can't filter.
    expect(namesOf(await made(SERIES), "going")).toEqual(["Bob"]);
    for (const [event, now] of [
      [EVENT, NOW],
      [{ ...SERIES, spot_limit: 5 }, NOW],
      [SERIES, new Date("2026-10-06T00:00:00Z")],
      [{ ...SERIES, event_cancelled_at: "2026-09-01T00:00:00Z" }, NOW],
    ] as [Event, Date][]) {
      everyDateAsked = 0;
      expect(namesOf(await made(event, DAY, now), "going")).toEqual([]);
      expect(everyDateAsked).toBe(0);
    }
  });

  it("keeps a cancelled date, and says so", async () => {
    expect((await made({ ...EVENT, is_cancelled: true, date_cancelled_at: "2026-09-01T00:00:00Z" })).read.isCancelled).toBe(true);
    expect((await made()).read.isCancelled).toBe(false);
  });

  it("is gone once the date is deleted or takes no RSVPs", async () => {
    expect(await make({ ...EVENT, is_cancelled: true })).toBe("gone");
    expect(await make({ ...EVENT, is_rsvp_enabled: false })).toBe("gone");
    expect(await make(SERIES, "2026-10-05")).toBe("gone");
  });

  it("names someone who only signed up from their profile when it can be read, else from the sign-up", async () => {
    const stranger = person("str", "Stranger", "Danger");
    functions.event_items_list = itemList([item("i1", "Dish")], [ownSignUp("i1", stranger)]);
    expect(namesOf(await made(), null)).toEqual(["Stranger"]);
  });

  it.each([
    ["organizations"], ["groups"], ["events"], ["rsvps"], ["event_group_people"], ["event_attendee_counts"], ["event_questions"], ["event_answer_notes"],
    ["event_short_answers"], ["event_choice_answers"], ["event_food_needs"], ["event_attendee_choices"], ["my_household_profile_ids"],
    ["event_items_list"], ["families_directory_full"], ["profiles"], ["profiles", "id, relationship"],
  ])("fails whole, logging no name, when %s can't be read %s", async (step, columns?: string) => {
    functions.event_items_list = itemList([item("i1", "Dish")], [householdSignUp("i1", { id: "f9", name: "smith family" })]);
    fails = { step, columns };
    expect(await make(SERIES)).toBe("failed");
    expect(logError).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logError).mock.calls)).not.toMatch(/Picnic|Ann|Smith/i);
  });

  it("fails when the household's answers for every date, the item list or the church can't be had", async () => {
    everyDate = null;
    expect(await make(SERIES)).toBe("failed");
    functions.event_items_list = null;
    expect(await make()).toBe("failed");
    functions.event_items_list = itemList();
    tables.organizations = [];
    expect(await make()).toBe("failed");
  });
});
