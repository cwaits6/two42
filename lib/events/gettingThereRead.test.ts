import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

type Answer = { data: unknown; error: { code: string } | null };
let rpc: Record<string, Answer>;
let row: Answer;
let asked: [string, unknown][];
let filters: [string, string][];
let columns: string[];
let tables: string[];

let hidden: HiddenPerson[] | null = [];
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const chain = {
      select: (asked: string) => {
        columns.push(asked);
        return chain;
      },
      eq: (column: string, value: string) => {
        filters.push([column, value]);
        return chain;
      },
      maybeSingle: async () => row,
    };
    return {
      from: (table: string) => {
        tables.push(table);
        return chain;
      },
      rpc: async (name: string, args: unknown) => {
        asked.push([name, args]);
        return rpc[name];
      },
    };
  },
}));

const { getContactChoices, getGettingThere, getGettingThereValues } = await import("./gettingThereRead");

const failed: Answer = { data: null, error: { code: "57014" } };
const ruth = { id: "u2", first_name: "Ruth", last_name: "Bell", preferred_name: null, suffix: null };
const KEY = { eventId: "series", date: "2027-01-10" };
const values = { parking: "Lot B", entrance: null, accessibility: null, contact_profile_id: "u2" };

beforeEach(() => {
  hidden = [];
  asked = [];
  filters = [];
  columns = [];
  tables = [];
  row = { data: { ...values, contact: ruth }, error: null };
  rpc = { event_contact_phone: { data: "+15550100123", error: null }, event_host_choices: { data: [ruth], error: null } };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getGettingThere", () => {
  it("reads the whole event's row for one of its dates, and the number for the date shown", async () => {
    expect(await getGettingThere({ id: "g1" }, { id: "date", series_id: "series" }, KEY)).toEqual({
      parking: "Lot B",
      entrance: null,
      accessibility: null,
      contact: ruth,
      phone: "+15550100123",
    });
    expect(filters).toEqual([["id", "series"], ["group_id", "g1"]]);
    expect(asked).toEqual([["event_contact_phone", { _event_id: "series", _occurrence_date: "2027-01-10" }]]);
  });

  it("never reads a phone number itself", async () => {
    await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY);
    expect(tables).toEqual(["events"]);
    expect(columns.join(" ")).not.toMatch(/phone/);
  });

  it("names the contact with no number when the database gives none", async () => {
    rpc.event_contact_phone = { data: null, error: null };
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toMatchObject({ contact: ruth, phone: null });
  });

  it("still shows the rest when the number can't be read", async () => {
    rpc.event_contact_phone = failed;
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toMatchObject({ parking: "Lot B", contact: ruth, phone: null });
  });

  it("names a contact hidden from the directory", async () => {
    row = { data: { ...values, contact: null }, error: null };
    rpc.event_contact_phone = { data: null, error: null };
    hidden = [hiddenPerson("u2")];
    const there = await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY);
    expect(there?.contact).toMatchObject({ id: "u2", first_name: "Hana", last_name: "Hidden" });
    expect(there?.phone).toBeNull();
  });

  it("has no contact, and no number, when the event names none or the reader can't be shown who", async () => {
    row = { data: { ...values, contact_profile_id: null, contact: null }, error: null };
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toMatchObject({ contact: null, phone: null });
    row = { data: { ...values, contact: null }, error: null };
    hidden = null;
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toMatchObject({ contact: null, phone: null });
  });

  it("is null when the event's row can't be read", async () => {
    row = failed;
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toBeNull();
    row = { data: null, error: null };
    expect(await getGettingThere({ id: "g1" }, { id: "e1", series_id: null }, KEY)).toBeNull();
  });
});

describe("getGettingThereValues", () => {
  it("reads the series' four values for a date saved on its own", async () => {
    row = { data: values, error: null };
    expect(await getGettingThereValues({ id: "g1" }, { id: "date", series_id: "series" })).toEqual(values);
    expect(filters).toEqual([["id", "series"], ["group_id", "g1"]]);
  });

  it("is null when they can't be read", async () => {
    row = failed;
    expect(await getGettingThereValues({ id: "g1" }, { id: "date", series_id: "series" })).toBeNull();
  });
});

describe("getContactChoices", () => {
  it("asks for an event's hosts, or with no event the group's", async () => {
    expect(await getContactChoices("g1", "e1")).toEqual([ruth]);
    expect(await getContactChoices("g1", null)).toEqual([ruth]);
    expect(asked).toEqual([
      ["event_host_choices", { _group_id: "g1", _event_id: "e1" }],
      ["event_host_choices", { _group_id: "g1" }],
    ]);
  });

  it("is null when they can't be read", async () => {
    rpc.event_host_choices = failed;
    expect(await getContactChoices("g1", "e1")).toBeNull();
  });
});
