import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveCopiedParts, type CopiedParts } from "./copySave";

vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

type Client = Parameters<typeof saveCopiedParts>[0];
type Failure = { code: string } | null;
const LOST = { code: "" };
const REFUSED = { code: "42501" };

let calls: [string, unknown][];
let contactRows: object[];
/** What the contact's write was filtered on. */
let filters: [string, unknown][];
/** What each named part answers; a part left out is stored. */
let failures: Record<string, Failure>;
/** The new event's list, and the items stored although their answer was lost. */
let list: string[];
let landed: string[];
let listFails: boolean;
/** Where the items go once their date is refused; by default it hasn't ended. */
let later: CopiedParts["itemsLater"];

const supabase = {
  from: (table: string) => ({
    insert: async (row: { profile_id: string }) => {
      calls.push([table, row]);
      return { error: failures[row.profile_id] ?? null };
    },
    update: (change: unknown) => {
      calls.push([table, change]);
      const chain = {
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return chain;
        },
        select: async () => ({ data: contactRows, error: null }),
      };
      return chain;
    },
  }),
  rpc: async (fn: string, args: { _name: string }) => {
    if (fn === "event_items_list") return listFails ? { data: null, error: LOST } : { data: { items: list.map((name) => ({ name, needed: 2, is_member_added: false })) }, error: null };
    calls.push([fn, args]);
    const error = failures[fn === "event_item_add" ? args._name : fn] ?? null;
    if (fn === "event_item_add" && (!error || landed.includes(args._name))) list.push(args._name);
    return { error };
  },
} as unknown as Client;

const item = (name: string, everyDate = false) => ({ name, needed: 2, everyDate });
const PARTS: CopiedParts = {
  coHostIds: ["a", "b"],
  contactId: "a",
  membersAddItems: true,
  items: { date: "2027-01-08", items: [item("Chips", true), item("Cake"), item("Cups")] },
  itemsLater: (rest) => later(rest),
};
const save = (over: Partial<CopiedParts> = {}) => saveCopiedParts(supabase, { id: "new", groupId: "g1" }, { ...PARTS, ...over });
const added = () => calls.filter(([fn]) => fn === "event_item_add").map(([, args]) => (args as { _name: string })._name);

beforeEach(() => {
  calls = [];
  filters = [];
  contactRows = [{ id: "new" }];
  failures = {};
  list = [];
  landed = [];
  listFails = false;
  later = (rest) => ({ date: "2027-01-08", items: rest });
});

describe("saveCopiedParts", () => {
  it("stores the co-hosts, then the contact, the setting and the items in their order", async () => {
    expect(await save()).toBe(true);
    expect(calls).toEqual([
      ["event_hosts", { event_id: "new", group_id: "g1", profile_id: "a" }],
      ["event_hosts", { event_id: "new", group_id: "g1", profile_id: "b" }],
      ["events", { contact_profile_id: "a" }],
      ["event_members_add_items_set", { _event_id: "new", _on: true }],
      ["event_item_add", { _event_id: "new", _date: "2027-01-08", _name: "Chips", _needed: 2, _every_date: true }],
      ["event_item_add", { _event_id: "new", _date: "2027-01-08", _name: "Cake", _needed: 2, _every_date: false }],
      ["event_item_add", { _event_id: "new", _date: "2027-01-08", _name: "Cups", _needed: 2, _every_date: false }],
    ]);
  });

  it("changes the contact of the new event and no other", async () => {
    await save();
    expect(filters.sort()).toEqual([["group_id", "g1"], ["id", "new"]]);
  });

  it("writes nothing for a copy with none of them", async () => {
    expect(await save({ coHostIds: [], contactId: null, membersAddItems: false, items: null })).toBe(true);
    expect(calls).toEqual([]);
  });

  it("counts a co-host who is there already as added", async () => {
    failures = { a: { code: "23505" } };
    expect(await save()).toBe(true);
  });

  it.each(["a", "event_members_add_items_set", "Chips"])("says so when %s is refused, and stores the rest", async (part) => {
    failures = { [part]: REFUSED };
    expect(await save()).toBe(false);
    expect(calls).toHaveLength(7);
  });

  it("says so when the contact's write matches no event", async () => {
    contactRows = [];
    expect(await save()).toBe(false);
  });

  it("never sends an item again when only its answer was lost", async () => {
    failures = { Cake: LOST };
    landed = ["Cake"];
    expect(await save()).toBe(true);
    expect(added()).toEqual(["Chips", "Cake", "Cups"]);
    expect(list).toEqual(["Chips", "Cake", "Cups"]);
  });

  it("says so when an item was lost on the way, or it can't be checked", async () => {
    failures = { Cake: LOST };
    expect(await save()).toBe(false);
    listFails = true;
    landed = ["Cake"];
    list = [];
    expect(await save()).toBe(false);
  });

  it("doesn't take someone else's item for one that was lost", async () => {
    failures = { Cake: LOST };
    list = ["Napkins"];
    expect(await save()).toBe(false);
  });

  it("takes a date that ended while saving as the rule and not a failure", async () => {
    failures = { Cake: { code: "IT003" } };
    later = () => null;
    expect(await save()).toBe(true);
    expect(added()).toEqual(["Chips", "Cake"]);
  });

  it("moves the items left to the next date when theirs ended", async () => {
    failures = { Chips: { code: "IT003" } };
    later = () => ({ date: "2027-01-15", items: [item("Cups", true)] });
    expect(await save()).toBe(true);
    expect(calls.filter(([fn]) => fn === "event_item_add").map(([, args]) => (args as { _date: string })._date)).toEqual(["2027-01-08", "2027-01-15"]);
  });

  it("says so when a date that hasn't ended is refused", async () => {
    failures = { Cake: { code: "IT003" } };
    expect(await save()).toBe(false);
    expect(added()).toEqual(["Chips", "Cake"]);
  });
});
