import type { SupabaseClient } from "@supabase/supabase-js";

import { ReadError } from "./backend";
import { readRotationForm, readSupperRotation, readSupperTables } from "./supperLeaderReads";
import type { GroupMembership, Viewer } from "./types";

const viewer = { userId: "u1", orgId: "o1", timeZone: "America/Chicago" } as Viewer;
const group = { groupId: "g1", isLeader: true, permissions: [] } as unknown as GroupMembership;

const rotation = {
  id: "r1",
  title: "Spring",
  status: "published",
  format: "same_table_one_host",
  starts_on: "2027-03-01",
  ends_on: "2027-06-30",
  length_months: 4,
  repeat_kind: "weeks",
  repeat_weeks: 4,
  repeat_week_of_month: null,
  weekday: 6,
  default_start_time: "18:00:00",
  table_size_min: 6,
  table_size_max: 8,
  signup_closes_on: "2027-02-20",
  allow_back_to_back_hosting: false,
  bring_list_enabled: true,
  previous_rotation_id: null,
};

type Read = { table: string; columns: string; filters: [string, string, unknown][] };

/** A read-only client answering each table from `tables`, recording what was asked. */
function fake(tables: Record<string, unknown[] | Error>) {
  const reads: Read[] = [];
  const client = {
    from(table: string) {
      const read: Read = { table, columns: "", filters: [] };
      reads.push(read);
      const builder: Record<string, unknown> = {};
      builder.select = (columns: string) => {
        read.columns = columns;
        return builder;
      };
      for (const filter of ["eq", "in", "neq"]) {
        builder[filter] = (column: string, value: unknown) => {
          read.filters.push([filter, column, value]);
          return builder;
        };
      }
      for (const passthrough of ["order", "range", "limit"]) builder[passthrough] = () => builder;
      builder.then = (resolve: (answer: unknown) => unknown) => {
        const answer = tables[table] ?? [];
        return resolve(answer instanceof Error ? { data: null, error: answer } : { data: answer, error: null });
      };
      return builder;
    },
  };
  return { client: client as unknown as SupabaseClient, reads };
}

describe("the leader's rotation reads", () => {
  it("reads the rotation, its tables and the group's members who can sign in, in the member's church", async () => {
    const { client, reads } = fake({
      supper_rotations: [rotation],
      supper_tables: [{ id: "t1", rotation_date_id: null, position: 0 }],
      group_members: [{ profile_id: "a" }, { profile_id: "b" }],
      supper_party_members: [
        { party_id: "p1", profile_id: "a" },
        { party_id: "p1", profile_id: "b" },
      ],
      profiles: [
        { id: "a", first_name: "Ava", last_name: "Sampleton", preferred_name: null, suffix: null, family_id: null, role: "member", has_login: true },
        { id: "b", first_name: "Ben", last_name: "Field", preferred_name: null, suffix: null, family_id: null, role: "member", has_login: false },
      ],
    });
    const read = await readSupperRotation(client, viewer, group, "r1");
    expect(read.rotation?.title).toBe("Spring");
    expect(read.data?.tables).toEqual([{ id: "t1", rotation_date_id: null, position: 0 }]);
    expect(read.groupPeople.map((p) => p.name)).toEqual(["Ava Sampleton"]);
    expect(read.partyPeople.map((p) => p.name)).toEqual(["Ava Sampleton", "Ben Field"]);
    expect(reads.filter((x) => x.table === "profiles").map((x) => x.filters.find((f) => f[0] === "in")?.[2])).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);
    for (const r of reads) expect(r.filters).toContainEqual(["eq", "org_id", "o1"]);
    for (const r of reads.filter((x) => x.table === "profiles")) {
      expect(r.columns).not.toMatch(/email|\*/);
    }
  });

  it("answers a rotation the group has no longer with nothing, and a failed read with a ReadError", async () => {
    await expect(readSupperRotation(fake({ supper_rotations: [] }).client, viewer, group, "r1")).resolves.toMatchObject({
      rotation: null,
    });
    await expect(
      readSupperRotation(fake({ supper_rotations: [rotation], supper_seats: new Error("down") }).client, viewer, group, "r1"),
    ).rejects.toBeInstanceOf(ReadError);
  });

  it("reads the saved draft and the tables of the rotations before", async () => {
    const { client } = fake({
      supper_rotations: [{ ...rotation, previous_rotation_id: "r0" }],
      supper_drafts: [{ body: { version: 1, seed: 2, tables: [] } }],
      supper_seats: [
        { table_id: "old", party_id: "q1", left_at: null },
        { table_id: "old", party_id: "q2", left_at: null },
      ],
      supper_party_members: [
        { party_id: "q1", profile_id: "a" },
        { party_id: "q2", profile_id: "b" },
      ],
    });
    const read = await readSupperTables(client, viewer, group, "r1");
    expect(read.draft).toEqual({ version: 1, seed: 2, tables: [] });
    expect(read.pastTables).toEqual([[["a"], ["b"]]]);
  });

  it("opens the form with no taken titles when they couldn't be read", async () => {
    const { client, reads } = fake({ supper_rotations: new Error("down") });
    await expect(readRotationForm(client, viewer, group, {})).resolves.toEqual({ rotation: null, takenTitles: [] });
    expect(reads).toHaveLength(1);
  });
});
