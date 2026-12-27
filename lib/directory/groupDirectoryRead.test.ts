import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
/** Fails the nth read of a table (1 is the first). */
const failOn: Record<string, number | undefined> = {};
const reads: Record<string, number> = {};
const logged: unknown[][] = [];

const selected: Record<string, string> = {};

const requestClient = {
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let cap: number | null = null;
    const query = {
      select(columns: string) {
        selected[table] = columns;
        return query;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return query;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return query;
      },
      gt(column: string, value: string) {
        filters.push((row) => String(row[column]) > value);
        return query;
      },
      order: () => query,
      limit(count: number) {
        cap = count;
        return query;
      },
      then(resolve: (value: unknown) => unknown) {
        reads[table] = (reads[table] ?? 0) + 1;
        if (failOn[table] === reads[table]) return resolve({ data: null, error: { code: "500" } });
        const rows = (tables[table] ?? [])
          .filter((row) => filters.every((f) => f(row)))
          .sort((a, b) => String(a.profile_id ?? a.id).localeCompare(String(b.profile_id ?? b.id)));
        return resolve({ data: cap === null ? rows : rows.slice(0, cap), error: null });
      },
    };
    return query;
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: () => Promise.resolve(requestClient) }));
vi.mock("@/lib/log", () => ({ logError: (...args: unknown[]) => logged.push(args) }));
vi.mock("@/lib/supabase/fetchAll", () => ({ PAGE_SIZE: 2 }));

const { idChunks, readGroupDirectory, readGroupPeople, readListedPeople } = await import("./groupDirectoryRead");

const read = (groupIds: string[]) => readGroupDirectory({ groupIds, caller: "contact-list" });

beforeEach(() => {
  for (const key of Object.keys(failOn)) delete failOn[key];
  for (const key of Object.keys(reads)) delete reads[key];
  logged.length = 0;
  tables.group_members = [
    { group_id: "g1", profile_id: "p1" },
    { group_id: "g1", profile_id: "p2" },
    { group_id: "g1", profile_id: "hidden" },
    { group_id: "g2", profile_id: "p2" },
    { group_id: "g2", profile_id: "p3" },
    { group_id: "g3", profile_id: "p9" },
  ];
  tables.profiles_directory = [
    { id: "p1", family_id: "f1" },
    { id: "p2", family_id: "f1" },
    { id: "p3", family_id: null },
    { id: "p9", family_id: "f9" },
  ];
  tables.families_directory_full = [{ id: "f1" }, { id: "f9" }];
});

describe("readGroupDirectory", () => {
  it("reads each chosen group's roster, and each person and household once", async () => {
    const directory = await read(["g1", "g2", "g1"]);
    expect(directory?.rosters).toEqual(
      new Map([
        ["g1", ["hidden", "p1", "p2"]],
        ["g2", ["p2", "p3"]],
      ]),
    );
    // The person the directory hides is on the roster and in no entry.
    expect(directory?.people.map((p) => p.id).sort()).toEqual(["p1", "p2", "p3"]);
    expect(directory?.households.map((h) => h.id)).toEqual(["f1"]);
  });

  it.each(["group_members", "profiles_directory", "families_directory_full"])("gives no list when a %s read fails", async (table) => {
    failOn[table] = 1;
    expect(await read(["g1", "g2"])).toBeNull();
    expect(logged).toEqual([[expect.any(String), { code: "500" }, { route: "/api/groups/[groupId]/contact-list", step: table }]]);
  });

  it("gives no list when a later page or part fails, never the people read so far", async () => {
    failOn.group_members = 2;
    expect(await read(["g1"])).toBeNull();

    delete failOn.group_members;
    tables.group_members = Array.from({ length: 150 }, (_, i) => ({ group_id: "g1", profile_id: `m${String(i).padStart(3, "0")}` }));
    tables.profiles_directory = tables.group_members.map((row) => ({ id: row.profile_id, family_id: null }));
    for (const key of Object.keys(reads)) delete reads[key];
    failOn.profiles_directory = 2;
    expect(await read(["g1"])).toBeNull();
    expect(reads.profiles_directory).toBe(2);
  });

  it("reads the contact card's columns, with the gender and the household photo", async () => {
    await read(["g1"]);
    expect(selected.profiles_directory).toMatch(/^id, first_name,.*, gender$/);
    expect(selected.families_directory_full).toMatch(/^id, family_name,.*, photo_url$/);
  });

  it("reads ids in parts of one hundred", () => {
    expect(idChunks(Array.from({ length: 250 }, (_, i) => i)).map((part) => part.length)).toEqual([100, 100, 50]);
  });
});

describe("readGroupPeople", () => {
  const people = () => readGroupPeople({ groupIds: ["g1"], caller: "name-cards", columns: "name-and-photo" });

  it("reads the rosters and the name and photo alone, and no household", async () => {
    const read = await people();
    expect(read?.rosters.get("g1")).toEqual(["hidden", "p1", "p2"]);
    expect(read?.people.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(selected.profiles_directory).toBe("id, first_name, last_name, preferred_name, suffix, avatar_url");
    expect(reads.families_directory_full).toBeUndefined();
  });

  it.each(["group_members", "profiles_directory"])("gives no one when a %s read fails", async (table) => {
    failOn[table] = 1;
    expect(await people()).toBeNull();
    expect(logged).toEqual([[expect.any(String), { code: "500" }, { route: "/api/groups/[groupId]/name-cards", step: table }]]);
  });

  it("asks for nothing when there is no one to read", async () => {
    expect(await readListedPeople({ ids: [], caller: "name-cards", columns: "name-and-photo" })).toEqual([]);
    expect(reads.profiles_directory).toBeUndefined();
  });
});
