import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { orderOf, pagedTestClient, rowsOf } from "@/lib/supabase/pagedTestClient";
import { loadGroupPeople, loadPastTables, loadPeople, loadRotationData, loadRotationTitles, type RotationRow } from "./load";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

let hidden: HiddenPerson[] | null = [];
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("@/lib/log", () => ({ logError: vi.fn(), stepOf: (what: string) => what }));

type Row = Record<string, string | null>;
const failed = { data: null, error: { message: "down" } };

/** Rotations by id with their previous rotation; seats and members tagged with their rotation. */
function fakeClient(
  rotations: Record<string, string | null>,
  seats: (Row & { rotation_id: string })[],
  members: (Row & { rotation_id: string })[],
  failing?: "supper_rotations" | "supper_seats"
) {
  const read: string[] = [];
  const from = (table: string) => {
    let id: string | null = null;
    let rotationIds: string[] = [];
    const answer = () => {
      if (table === failing) return failed;
      if (table === "supper_rotations") {
        read.push(id!);
        return { data: id! in rotations ? [{ previous_rotation_id: rotations[id!] }] : [], error: null };
      }
      const rows = table === "supper_seats" ? seats : members;
      return { data: rows.filter((r) => rotationIds.includes(r.rotation_id)), error: null };
    };
    const chain = {
      select: () => chain,
      eq: (_column: string, value: string) => {
        id = value;
        return chain;
      },
      in: (_column: string, values: string[]) => {
        rotationIds = values;
        return chain;
      },
      order: () => chain,
      limit: async () => answer(),
      range: async (start: number, end: number) => {
        const { data, error } = answer();
        return { data: data && data.slice(start, end + 1), error };
      },
    };
    return chain;
  };
  return { client: { from } as unknown as SupabaseClient<Database>, read };
}

const rotation = (previous: string | null) => ({ id: "S3", previous_rotation_id: previous }) as RotationRow;

const seats = [
  { rotation_id: "S2", table_id: "t2", party_id: "p2a" },
  { rotation_id: "S2", table_id: "t2", party_id: "p2b" },
  { rotation_id: "S1", table_id: "t1", party_id: "p1a" },
  { rotation_id: "S1", table_id: "t1", party_id: "p1b" },
  { rotation_id: "S0", table_id: "t0", party_id: "p0a" },
  { rotation_id: "S0", table_id: "t0", party_id: "p0b" },
];
const members = [
  { rotation_id: "S2", party_id: "p2a", profile_id: "ann" },
  { rotation_id: "S2", party_id: "p2a", profile_id: "al" },
  { rotation_id: "S2", party_id: "p2b", profile_id: "bea" },
  { rotation_id: "S1", party_id: "p1a", profile_id: "ann" },
  { rotation_id: "S1", party_id: "p1b", profile_id: "cy" },
  { rotation_id: "S0", party_id: "p0a", profile_id: "ann" },
  { rotation_id: "S0", party_id: "p0b", profile_id: "dee" },
];

describe("loadPastTables", () => {
  it("returns the two rotations before this one, each table as its parties' people, and nothing older", async () => {
    const { client } = fakeClient({ S2: "S1", S1: "S0", S0: null }, seats, members);
    expect(await loadPastTables(client, rotation("S2"))).toEqual([
      [["ann", "al"], ["bea"]],
      [["ann"], ["cy"]],
    ]);
  });

  it("stops at a rotation that is gone", async () => {
    const { client } = fakeClient({ S1: "S0", S0: null }, seats, members);
    expect(await loadPastTables(client, rotation("S2"))).toEqual([[["ann", "al"], ["bea"]]]);
  });

  it("reads nothing for a first rotation", async () => {
    const { client, read } = fakeClient({}, seats, members);
    expect(await loadPastTables(client, rotation(null))).toEqual([]);
    expect(read).toEqual([]);
  });

  it("returns null when a rotation or seat read fails", async () => {
    const chain = { S2: "S1", S1: "S0", S0: null };
    expect(await loadPastTables(fakeClient(chain, seats, members, "supper_rotations").client, rotation("S2"))).toBeNull();
    expect(await loadPastTables(fakeClient(chain, seats, members, "supper_seats").client, rotation("S2"))).toBeNull();
  });
});

describe("loadRotationTitles", () => {
  const rows = [
    { id: "R1", group_id: "G", title: "Fall 2026" },
    { id: "R2", group_id: "G", title: "Spring 2027" },
    { id: "R3", group_id: "other", title: "Winter 2026" },
  ];
  function titlesClient(failing = false) {
    const from = () => {
      const filters: ((r: (typeof rows)[number]) => boolean)[] = [];
      const chain = {
        select: () => chain,
        eq: (column: "group_id", value: string) => (filters.push((r) => r[column] === value), chain),
        neq: (column: "id", value: string) => (filters.push((r) => r[column] !== value), chain),
        then: (resolve: (v: unknown) => unknown) =>
          resolve(
            failing
              ? failed
              : { data: rows.filter((r) => filters.every((f) => f(r))).map(({ title }) => ({ title })), error: null }
          ),
      };
      return chain;
    };
    return { from } as unknown as SupabaseClient<Database>;
  }

  it("returns every title in the group", async () => {
    expect(await loadRotationTitles(titlesClient(), "G")).toEqual(["Fall 2026", "Spring 2027"]);
  });

  it("leaves out the rotation being edited", async () => {
    expect(await loadRotationTitles(titlesClient(), "G", "R1")).toEqual(["Spring 2027"]);
  });

  it("returns null when the read fails", async () => {
    expect(await loadRotationTitles(titlesClient(true), "G")).toBeNull();
  });
});

describe("long lists", () => {
  const asClient = (client: unknown) => client as SupabaseClient<Database>;
  const idsIn = (calls: [string, ...unknown[]][]) => calls.find(([method]) => method === "in")![2] as string[];
  const profile = (id: string) => ({
    id,
    first_name: "Sam",
    last_name: id,
    preferred_name: null,
    suffix: null,
    family_id: null,
    role: "member",
    has_login: true,
  });

  it("reads every party member of a rotation past one page, in a unique order", async () => {
    const { client, readsOf } = pagedTestClient({
      tables: { supper_party_members: rowsOf(1001, (i) => ({ party_id: `party-${i}`, profile_id: `p${i}` })) },
    });

    const data = await loadRotationData(asClient(client), "rotation");

    expect(data?.members).toHaveLength(1001);
    expect(data?.members.at(-1)).toEqual({ party_id: "party-1000", profile_id: "p1000" });
    expect(orderOf(readsOf("supper_party_members")[0])).toEqual(["created_at", "party_id", "profile_id"]);
  });

  it("offers every member of the group as a partner past one page", async () => {
    const { client, readsOf } = pagedTestClient({
      tables: {
        group_members: rowsOf(1001, (i) => ({ profile_id: `p${i}` })),
        profiles: (calls) => idsIn(calls).map(profile),
      },
    });

    const people = await loadGroupPeople(asClient(client), "group");

    expect(people).toHaveLength(1001);
    expect(people?.map((p) => p.id)).toContain("p1000");
    expect(orderOf(readsOf("group_members")[0])).toEqual(["profile_id"]);
  });

  it("names a long list of people a part at a time, each id asked for once", async () => {
    const { client, readsOf } = pagedTestClient({ tables: { profiles: (calls) => idsIn(calls).map(profile) } });
    const ids = rowsOf(250, (i) => `p${i}`);

    const people = await loadPeople(asClient(client), [...ids, "p0"]);

    expect(people).toHaveLength(250);
    expect(readsOf("profiles").map((read) => idsIn(read.calls).length)).toEqual([100, 100, 50]);
  });

  it("returns null when one part of the names fails", async () => {
    const { client } = pagedTestClient({
      tables: {
        profiles: (calls) =>
          idsIn(calls).includes("p150") ? { error: { code: "57014", message: "timeout" } } : idsIn(calls).map(profile),
      },
    });

    expect(await loadPeople(asClient(client), rowsOf(250, (i) => `p${i}`))).toBeNull();
  });

  it("names a hidden person, and returns null when hidden people couldn't be read", async () => {
    const { client } = pagedTestClient({
      tables: { profiles: (calls) => idsIn(calls).filter((id) => id !== "h1").map(profile) },
    });
    hidden = [hiddenPerson("h1"), hiddenPerson("not-asked-for")];
    try {
      const people = await loadPeople(asClient(client), ["p1", "h1"]);
      expect(people?.map((p) => [p.id, p.firstName, p.familyId])).toEqual([["h1", "Hana", null], ["p1", "Sam", null]]);
      hidden = null;
      expect(await loadPeople(asClient(client), ["p1"])).toBeNull();
    } finally {
      hidden = [];
    }
  });
});
