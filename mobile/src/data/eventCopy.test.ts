import type { CoHost } from "@/shared/coHosts";
import { NO_HEAD_COUNT_SETTINGS } from "@/shared/headCounts";

import { ReadError, type Backend, type EventDetail } from "./backend";
import { NOT_CANCELLED } from "./cancelledEvents";
import type { EditableEvent } from "./eventColumns";
import { readEventCopy, saveCopiedParts, type CopiedParts } from "./eventCopy";
import type { Viewer } from "./types";

jest.mock("@/log", () => ({ logError: () => "ref-1" }));

const viewer = { userId: "me", orgId: "o1", timeZone: "America/New_York" } as Viewer;
const host = (id: string): CoHost => ({
  id,
  person: { id, first_name: id, last_name: null, preferred_name: null, suffix: null, avatar_url: null },
});
const EVENT = {
  id: "e1",
  group_id: "g1",
  title: "Supper",
  description: null,
  location: "Hall",
  start_time: "2026-06-05T23:00:00.000Z",
  end_time: null,
  is_rsvp_enabled: true,
  recurrence_frequency: "weekly",
  recurrence_interval: 1,
  series_id: null,
  series_occurrence_date: null,
  series_home_date: null,
  ...NOT_CANCELLED,
  ...NO_HEAD_COUNT_SETTINGS,
  created_by: "maker",
  show_maker_as_host: false,
  cover_photo_url: "https://x/a.jpg",
  cover_photo_shape: "card",
  cover_photo_description: null,
} as unknown as EditableEvent;
const jpeg = new ArrayBuffer(3);

type Reads = Parameters<typeof readEventCopy>[0];
function reads(over: Partial<Record<keyof Reads, unknown>> = {}, detail: Partial<EventDetail> = {}) {
  const answer = (value: unknown) => jest.fn(async () => value);
  return {
    event: answer({ event: EVENT, hosts: { maker: host("maker"), makerShown: false, coHosts: [host("a"), host("me")] }, ...detail }),
    eventForEdit: answer(EVENT),
    eventQuestions: answer({ asked: [{ id: "q1", kind: "choice", prompt: "Meal", is_required: true, choices: [{ id: "c1", label: "Fish" }] }], answeredIds: ["q1"] }),
    eventGettingThere: answer({ parking: "Street", entrance: null, accessibility: null, contact: null, contactId: "maker", phone: "555" }),
    eventItems: answer({ members_add_items: true, items: [{ id: "i1", name: "Chips", needed: 2, taken: 1, is_every_date: true }], signups: [{}] }),
    eventContactChoices: answer([{ id: "leader" }]),
    messagesEnabled: answer(true),
    eventFormSettings: answer({ sharing: { joinDetails: true, notes: true, location: true }, reminders: { enabled: true, defaultDays: 1 } }),
    coverFile: answer({ uri: "file:///a.jpg", jpeg }),
    ...over,
  } as unknown as Reads & Record<string, jest.Mock>;
}
let ids = 0;
const read = (backend: Reads, who = viewer, occurrence: string | null = null) =>
  readEventCopy(backend, who, "g1", { eventId: "e1", occurrence }, () => `new-${++ids}`);

describe("readEventCopy", () => {
  beforeEach(() => (ids = 0));

  it("hands over the event's settings, co-hosts, items and photo, and nothing anyone answered", async () => {
    const backend = reads();
    const copy = await read(backend);
    expect(copy).toEqual({
      event: EVENT,
      showAsHost: true,
      membersAddItems: true,
      there: { parking: "Street", entrance: null, accessibility: null, contact_profile_id: "maker" },
      coHosts: [host("a")],
      questions: [{ id: "new-1", kind: "choice", prompt: "Meal", is_required: true, choices: [{ id: "new-2", label: "Fish" }] }],
      items: [{ id: "i1", name: "Chips", needed: 2, everyDate: true }],
      cover: { photo: { uri: "file:///a.jpg", jpeg }, shape: "card", description: "" },
      contactChoices: [{ id: "leader" }],
      messagesOn: true,
      settings: expect.anything(),
    });
    expect(backend.eventItems).toHaveBeenCalledWith("e1", "2026-06-05");
  });

  it("keeps Show me as a host for whoever made the event", async () => {
    expect((await read(reads(), { ...viewer, userId: "maker" }))?.showAsHost).toBe(false);
  });

  it("takes a date saved on its own from its row, and every other setting from the event", async () => {
    const own = { ...EVENT, id: "x1", series_id: "e1", series_occurrence_date: "2026-06-12T23:00:00.000Z", title: "Picnic", location: null, start_time: "2026-06-13T16:00:00.000Z", is_rsvp_enabled: false, recurrence_frequency: null };
    const backend = reads({}, { event: own });
    const copy = await read(backend, viewer, own.series_occurrence_date);
    expect(copy?.event).toMatchObject({ id: "e1", title: "Picnic", location: null, start_time: own.start_time, is_rsvp_enabled: false, recurrence_frequency: "weekly" });
    expect(backend.eventForEdit).toHaveBeenCalledWith(viewer, "g1", "e1");
    expect(backend.eventItems).toHaveBeenCalledWith("e1", "2026-06-12");
  });

  it("is null for an event that isn't there or a deleted date", async () => {
    expect(await read(reads({ event: jest.fn(async () => null) }))).toBeNull();
    expect(await read(reads({}, { isDateGone: true }))).toBeNull();
  });

  it.each(["event", "eventForEdit", "eventQuestions", "eventGettingThere", "eventItems", "eventContactChoices", "messagesEnabled", "eventFormSettings", "coverFile"])(
    "throws when %s couldn't be read",
    async (name) => {
      const failed = jest.fn(async () => {
        throw new ReadError("ref-9");
      });
      await expect(read(reads({ [name]: failed }))).rejects.toThrow(ReadError);
    },
  );

  it("throws when the hosts, the list or the group's settings came back unread", async () => {
    await expect(read(reads({}, { hosts: "unavailable" }))).rejects.toThrow(ReadError);
    await expect(read(reads({ eventItems: jest.fn(async () => null) }))).rejects.toThrow(ReadError);
    await expect(read(reads({ eventFormSettings: jest.fn(async () => ({ sharing: null, reminders: {} })) }))).rejects.toThrow(ReadError);
  });
});

describe("saveCopiedParts", () => {
  const LOST = { ok: false, message: "Couldn't save. Try again." };
  const REFUSED = { ...LOST, code: "42501" };
  const PARTS: CopiedParts = {
    coHostIds: ["a", "b"],
    contactId: "a",
    membersAddItems: true,
    items: { date: "2027-01-08", items: ["Chips", "Cake", "Cups"].map((name) => ({ name, needed: 2, everyDate: name === "Chips" })) },
    itemsLater: (rest) => later(rest),
  };
  /** By default the refused date hasn't ended. */
  let later: CopiedParts["itemsLater"];
  let calls: string[];
  let list: string[];
  let answers: Record<string, object>;
  let landed: string[];

  const backend = {
    addCoHost: async (_v: unknown, _g: string, eventId: string, id: string) => (calls.push(`co-host ${eventId} ${id}`), answers[id] ?? { ok: true }),
    saveGettingThere: async (_v: unknown, _g: string, _e: string, change: object) => (calls.push(`contact ${JSON.stringify(change)}`), answers.contact ?? { ok: true }),
    setMembersAddItems: async (_e: string, on: boolean) => (calls.push(`members ${on}`), answers.members ?? { ok: true }),
    addEventItem: async (_e: string, date: string, item: { name: string; needed: number; everyDate: boolean }) => {
      calls.push(`item ${date} ${item.name} ${item.needed} ${item.everyDate}`);
      if (!answers[item.name] || landed.includes(item.name)) list.push(item.name);
      return answers[item.name] ?? { ok: true };
    },
    eventItems: async () => ({ items: list.map((name) => ({ name, needed: 2, is_member_added: false })) }),
  } as unknown as Backend;
  const save = (over: Partial<CopiedParts> = {}) => saveCopiedParts(backend, viewer, "g1", "new", { ...PARTS, ...over });

  beforeEach(() => {
    later = (rest) => ({ date: "2027-01-08", items: rest });
    calls = [];
    list = [];
    answers = {};
    landed = [];
  });

  it("stores the co-hosts, then the contact, the setting and the items in their order", async () => {
    expect(await save()).toBe(true);
    expect(calls).toEqual([
      "co-host new a",
      "co-host new b",
      'contact {"contact_profile_id":"a"}',
      "members true",
      "item 2027-01-08 Chips 2 true",
      "item 2027-01-08 Cake 2 false",
      "item 2027-01-08 Cups 2 false",
    ]);
  });

  it.each(["a", "contact", "members", "Chips"])("says so when %s isn't stored, and stores the rest", async (part) => {
    answers = { [part]: REFUSED };
    expect(await save()).toBe(false);
    expect(calls).toHaveLength(7);
  });

  it("never sends an item again when only its answer was lost", async () => {
    answers = { Cake: LOST };
    landed = ["Cake"];
    expect(await save()).toBe(true);
    expect(list).toEqual(["Chips", "Cake", "Cups"]);
    expect(calls.filter((call) => call.includes("Cake"))).toHaveLength(1);
  });

  it("says so when the item itself was lost", async () => {
    answers = { Cake: LOST };
    expect(await save()).toBe(false);
  });

  it("doesn't take someone else's item for one that was lost", async () => {
    answers = { Cake: LOST };
    list = ["Napkins"];
    expect(await save()).toBe(false);
  });

  it("takes a date that ended while saving as the rule and not a failure", async () => {
    answers = { Cake: { ...LOST, code: "IT003" } };
    later = () => null;
    expect(await save()).toBe(true);
    expect(calls.at(-1)).toContain("Cake");
  });

  it("moves the items left to the next date when theirs ended", async () => {
    answers = { Chips: { ...LOST, code: "IT003" } };
    later = () => ({ date: "2027-01-15", items: [{ name: "Cups", needed: 2, everyDate: true }] });
    expect(await save()).toBe(true);
    expect(calls.at(-1)).toBe("item 2027-01-15 Cups 2 true");
  });

  it("says so when a date that hasn't ended is refused", async () => {
    answers = { Cake: { ...LOST, code: "IT003" } };
    expect(await save()).toBe(false);
  });
});
