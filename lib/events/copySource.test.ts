import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveGroup } from "@/lib/groups/active";
import type { EventHosts } from "./coHosts";
import type { EventItemList } from "./items";

type Answer = { data: unknown; error: { code: string } | null };
const FAILED = { data: null, error: { code: "57014" } };
const ID = "11111111-1111-4111-8111-111111111111";
const OWN = "22222222-2222-4222-8222-222222222222";

let rows: Record<string, object>;
let dates: Answer;
let questions: Answer;
let messages: Answer;
let rowFails: string | null;
let hosts: EventHosts | null;
let choices: unknown;
let list: EventItemList | null | "failed";
let settingsFail: boolean;
let link: string | null;
const itemsAsked = vi.fn();
let tables: string[];

function from(table: string) {
  tables.push(table);
  const filters: Record<string, string> = {};
  const chain = {
    select: () => chain,
    order: () => chain,
    eq: (column: string, value: string) => {
      filters[column] = value;
      return chain;
    },
    range: async (start: number) => (start > 0 && !dates.error ? { data: [], error: null } : dates),
    maybeSingle: async () => {
      if (table === "organizations") return messages;
      if (rowFails === filters.id) return FAILED;
      return { data: filters.group_id === "g1" ? (rows[filters.id] ?? null) : null, error: null };
    },
    then: (resolve: (answer: Answer) => unknown) => resolve(questions),
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from }) }));
vi.mock("@/lib/storage/read", () => ({ mintSignedUrl: async () => link }));
vi.mock("@/lib/groups/settings", () => ({
  getGroupSettings: async () => {
    if (settingsFail) throw new Error("no settings");
    return { reminders_enabled: true };
  },
}));
vi.mock("./hosts", () => ({ getEventHosts: async () => hosts }));
vi.mock("./gettingThereRead", () => ({ getContactChoices: async () => choices }));
vi.mock("./itemsRead", () => ({
  getEventItems: async (...asked: unknown[]) => {
    itemsAsked(...asked);
    return list;
  },
}));
vi.spyOn(console, "error").mockImplementation(() => {});

const { getEventCopy } = await import("./copySource");

const EVENT = {
  id: ID,
  org_id: "o1",
  group_id: "g1",
  title: "Supper",
  description: "Bring a chair",
  location: "Hall",
  start_time: "2026-06-05T23:00:00.000Z",
  end_time: "2026-06-06T01:00:00.000Z",
  is_rsvp_enabled: true,
  created_by: "maker",
  show_maker_as_host: false,
  members_add_items: true,
  chat_enabled: true,
  is_cancelled: false,
  date_cancelled_at: null,
  event_cancelled_at: null,
  cancel_placeholder: false,
  recurrence_frequency: null,
  recurrence_interval: 1,
  recurrence_end_mode: null,
  recurrence_count: null,
  recurrence_until: null,
  series_id: null,
  series_occurrence_date: null,
  series_home_date: null,
  cover_photo_url: "o1/events/x/a.jpg",
  cover_photo_shape: "card",
  cover_photo_description: "A table",
};
const SECOND = "2026-06-12T23:00:00.000Z";
/** The second Friday, saved on its own at another time. */
const MOVED = {
  ...EVENT,
  id: OWN,
  series_id: ID,
  series_occurrence_date: SECOND,
  title: "Picnic",
  description: null,
  location: "Park",
  start_time: "2026-06-13T16:00:00.000Z",
  end_time: null,
  is_rsvp_enabled: false,
  members_add_items: false,
  show_maker_as_host: true,
  cover_photo_url: null,
};
const host = (id: string) => ({
  id,
  person: { id, first_name: id, last_name: null, preferred_name: null, suffix: null, avatar_url: null },
});
const read = (viewer = "me", eventId = ID, occurrence?: string) =>
  getEventCopy({ id: "g1" } as ActiveGroup, {
    eventId,
    occurrence,
    viewer: { id: viewer, orgId: "o1" },
    timeZone: "America/New_York",
  });
async function opened(...args: Parameters<typeof read>) {
  const copy = await read(...args);
  if (typeof copy === "string") throw new Error(copy);
  return copy;
}
const weekly = () => {
  rows[ID] = { ...EVENT, recurrence_frequency: "weekly", recurrence_end_mode: "never" };
};

beforeEach(() => {
  rows = { [ID]: EVENT, [OWN]: MOVED };
  dates = { data: [], error: null };
  questions = {
    data: [
      {
        id: "q1",
        kind: "choice",
        prompt: "Meal",
        is_required: true,
        position: 0,
        event_question_choices: [
          { id: "c1", label: "Fish", position: 0 },
          { id: "c2", label: "Soup", position: 1 },
        ],
      },
    ],
    error: null,
  };
  messages = { data: { messages_enabled: true }, error: null };
  rowFails = null;
  hosts = { maker: host("maker"), makerShown: false, coHosts: [host("a"), host("me")] };
  choices = [{ id: "leader" }];
  list = {
    items: [
      { id: "i1", name: "Chips", needed: 2, taken: 1, is_every_date: true },
      { id: "i2", name: "Cake", needed: 1, taken: 1, is_every_date: false, is_member_added: true },
    ],
  } as unknown as EventItemList;
  settingsFail = false;
  link = "https://signed/a.jpg";
  itemsAsked.mockReset();
  tables = [];
});

describe("getEventCopy", () => {
  it("hands over the event with its co-hosts, items, photo and settings", async () => {
    const copy = await opened();
    expect(copy.event).toMatchObject({ title: "Supper", location: "Hall", start_time: EVENT.start_time, end_time: EVENT.end_time });
    expect(copy.coHosts.map((h) => h.id)).toEqual(["a"]);
    expect(copy.items).toEqual([
      { id: "i1", name: "Chips", needed: 2, everyDate: true },
      { id: "i2", name: "Cake", needed: 1, everyDate: false },
    ]);
    expect(copy).toMatchObject({
      viewerId: "me",
      membersAddItems: true,
      messagesOn: true,
      cover: { src: "https://signed/a.jpg", shape: "card", description: "A table" },
    });
    expect(itemsAsked).toHaveBeenCalledWith(ID, "2026-06-05");
  });

  it("gives the questions and their choices new ids and keeps the rest", async () => {
    const [question] = (await opened()).questions;
    expect(question).toMatchObject({ kind: "choice", prompt: "Meal" });
    expect(question.choices.map((c) => c.label)).toEqual(["Fish", "Soup"]);
    const ids = [question.id, ...question.choices.map((c) => c.id)];
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("reads no answer, sign-up or message", async () => {
    await opened();
    expect([...new Set(tables)].sort()).toEqual(["event_questions", "events", "organizations"]);
  });

  it("keeps Show me as a host for whoever made the event, and starts it on for anyone else", async () => {
    expect((await opened("maker")).showAsHost).toBe(false);
    expect((await opened("me")).showAsHost).toBe(true);
  });

  it("says when the church has Messages off", async () => {
    messages = { data: { messages_enabled: false }, error: null };
    expect((await opened()).messagesOn).toBe(false);
  });

  it("copies an event whose maker's account is gone", async () => {
    rows[ID] = { ...EVENT, created_by: null };
    hosts = { maker: null, makerShown: false, coHosts: [host("a")] };
    expect((await opened()).showAsHost).toBe(true);
  });

  it("copies a cancelled event", async () => {
    rows[ID] = { ...EVENT, event_cancelled_at: "2026-06-01T00:00:00.000Z" };
    expect((await opened()).event.title).toBe("Supper");
  });

  it("takes a date saved on its own from its row, and every other setting from the event", async () => {
    weekly();
    const copy = await opened("me", OWN);
    expect(copy.event).toMatchObject({
      id: ID,
      title: "Picnic",
      description: null,
      location: "Park",
      start_time: MOVED.start_time,
      end_time: null,
      is_rsvp_enabled: false,
      recurrence_frequency: "weekly",
      cover_photo_url: EVENT.cover_photo_url,
    });
    expect(copy.membersAddItems).toBe(true);
    // Its list stays under the day it stood on.
    expect(itemsAsked).toHaveBeenCalledWith(ID, "2026-06-12");
  });

  it("finds that date from the event's own link to it", async () => {
    weekly();
    dates = { data: [MOVED], error: null };
    expect((await opened("me", ID, SECOND)).event.title).toBe("Picnic");
  });

  it("finds that date by the day it was first on, once the event no longer falls on it", async () => {
    // The event moved from Fridays to Saturdays.
    rows[ID] = { ...EVENT, start_time: "2026-06-06T23:00:00.000Z", end_time: null, recurrence_frequency: "weekly", recurrence_end_mode: "never" };
    dates = { data: [{ ...MOVED, series_occurrence_date: "2026-06-13T23:00:00.000Z", series_home_date: "2026-06-12" }], error: null };
    expect((await opened("me", ID, SECOND)).event.title).toBe("Picnic");
  });

  it("takes the times of the date shown, and the event's details for one that was only cancelled", async () => {
    weekly();
    expect((await opened("me", ID, SECOND)).event).toMatchObject({ title: "Supper", start_time: SECOND, end_time: "2026-06-13T01:00:00.000Z" });
    const cancelled = { ...MOVED, start_time: SECOND, cancel_placeholder: true, is_cancelled: true, date_cancelled_at: "2026-06-01T00:00:00.000Z" };
    dates = { data: [cancelled], error: null };
    expect((await opened("me", ID, SECOND)).event).toMatchObject({ title: "Supper", is_rsvp_enabled: true, start_time: SECOND });
  });

  it("finds nothing for another group's event, a deleted date, or a day the event isn't on", async () => {
    expect(await read("me", "not-an-id")).toBe("gone");
    expect(await read("me", "33333333-3333-4333-8333-333333333333")).toBe("gone");
    weekly();
    expect(await read("me", ID, "2026-06-10T23:00:00.000Z")).toBe("gone");
    const deleted = { ...MOVED, is_cancelled: true };
    rows[OWN] = deleted;
    dates = { data: [deleted], error: null };
    expect(await read("me", OWN)).toBe("gone");
    expect(await read("me", ID, SECOND)).toBe("gone");
  });

  it.each<[string, () => void]>([
    ["the event", () => void (rowFails = ID)],
    ["the questions", () => void (questions = FAILED)],
    ["the co-hosts", () => void (hosts = null)],
    ["the items", () => void (list = "failed")],
    ["who can be the contact", () => void (choices = null)],
    ["whether Messages is on", () => void (messages = FAILED)],
    ["the group's settings", () => void (settingsFail = true)],
    ["the photo", () => void (link = null)],
  ])("opens with nothing missing when %s couldn't be read", async (_part, fail) => {
    fail();
    expect(await read()).toBe("failed");
  });

  it("fails when a repeating event's dates or a date's event couldn't be read", async () => {
    weekly();
    dates = FAILED;
    expect(await read("me", ID, SECOND)).toBe("failed");
    rowFails = ID;
    expect(await read("me", OWN)).toBe("failed");
  });
});
