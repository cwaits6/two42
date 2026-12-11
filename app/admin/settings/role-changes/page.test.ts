import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  changes: [] as Record<string, unknown>[],
  failing: null as string | null,
  reads: [] as { after: string | null; limit: number }[],
  selects: {} as Record<string, string>,
  ids: {} as Record<string, string[]>,
  idBatches: {} as Record<string, number[]>,
}));

const PROFILES = [
  { id: "sam", first_name: "Sam", last_name: "Ortiz", preferred_name: null, suffix: null },
  { id: "dana", first_name: "Dana", last_name: "Lee", preferred_name: null, suffix: null },
];

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      let rows: Record<string, unknown>[] =
        table === "role_changes" ? db.changes : table === "profiles" ? PROFILES : [{ id: "g1", name: "Young Families" }];
      let after: string | null = null;
      const chain = {
        select: (columns: string) => {
          db.selects[table] = columns;
          return chain;
        },
        order: () => chain,
        or: (filter: string) => {
          after = filter;
          const lastId = filter.slice(filter.lastIndexOf("id.lt.") + 6, -1);
          rows = rows.slice(rows.findIndex((row) => row.id === lastId) + 1);
          return chain;
        },
        limit: (count: number) => {
          db.reads.push({ after, limit: count });
          rows = rows.slice(0, count);
          return chain;
        },
        in: (_column: string, ids: string[]) => {
          db.ids[table] = ids;
          (db.idBatches[table] ??= []).push(ids.length);
          rows = rows.filter((row) => ids.includes(row.id as string));
          return chain;
        },
        then: (resolve: (value: unknown) => void) =>
          resolve(table === db.failing ? { data: null, error: { code: "XX000" } } : { data: rows, error: null }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/Chicago" }));

const { RoleChangesList, shownCount } = await import("./RoleChangesList");

const change = (n: number, over: Record<string, unknown> = {}) => ({
  id: `c${n}`,
  change: "leader_added",
  permission: null,
  profile_id: "sam",
  actor_id: "dana",
  group_id: "g1",
  created_at: "2026-12-10T21:04:00Z",
  ...over,
});

function walk(node: ReactNode, out: { texts: string[]; hrefs: string[]; things: string[]; messages: string[] }) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, out));
  if (typeof node === "string") return void out.texts.push(node);
  if (!node || typeof node !== "object" || !("props" in node)) return;
  const { props } = node as ReactElement<Record<string, unknown>>;
  if (typeof props.href === "string") out.hrefs.push(props.href);
  if (typeof props.thing === "string") out.things.push(props.thing);
  if (typeof props.message === "string") out.messages.push(props.message);
  walk(props.render as ReactNode, out);
  walk(props.children as ReactNode, out);
}

async function render(shown = 50) {
  const out = { texts: [] as string[], hrefs: [] as string[], things: [] as string[], messages: [] as string[] };
  walk(await RoleChangesList({ shown }), out);
  return out;
}

beforeEach(() => {
  db.changes = [];
  db.failing = null;
  db.reads = [];
  db.selects = {};
  db.ids = {};
  db.idBatches = {};
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("RoleChangesList", () => {
  it("lists each change with who did it and when", async () => {
    db.changes = [change(1), change(2, { change: "permission_added", permission: "members", actor_id: null })];

    const { texts, hrefs } = await render();

    expect(texts).toEqual([
      "Sam Ortiz became a leader of Young Families.",
      "By Dana Lee on Dec 10, 2026, 3:04 PM",
      "Sam Ortiz was given Manage members in Young Families.",
      "Not recorded who did this · Dec 10, 2026, 3:04 PM",
    ]);
    expect(hrefs).toEqual([]);
  });

  it("reads names without the address or every column of a profile", async () => {
    db.changes = [change(1)];

    await render();

    expect(db.selects.profiles).toBe("id, first_name, last_name, preferred_name, suffix");
    expect(db.ids.profiles.sort()).toEqual(["dana", "sam"]);
  });

  it("reads one row past what it shows and offers the next page only when that row exists", async () => {
    db.changes = Array.from({ length: 51 }, (_, n) => change(n));

    const more = await render();

    expect(db.reads).toEqual([{ after: null, limit: 51 }]);
    expect(more.texts.filter((text) => text.startsWith("Sam Ortiz"))).toHaveLength(50);
    expect(more.hrefs).toEqual(["/admin/settings/role-changes?shown=100"]);
    expect(more.texts).toContain("Show more");

    db.changes = db.changes.slice(0, 50);
    expect((await render()).hrefs).toEqual([]);
  });

  it("reads a list longer than one read in windows and still offers the next page", async () => {
    db.changes = Array.from({ length: 1051 }, (_, n) => change(n));

    const { texts, hrefs } = await render(1050);

    // The second read starts after the last row of the first, so a change
    // recorded between the two shifts nothing.
    expect(db.reads).toEqual([
      { after: null, limit: 1000 },
      { after: 'created_at.lt."2026-12-10T21:04:00Z",and(created_at.eq."2026-12-10T21:04:00Z",id.lt.c999)', limit: 51 },
    ]);
    expect(texts.filter((text) => text.startsWith("Sam Ortiz"))).toHaveLength(1050);
    expect(hrefs).toEqual(["/admin/settings/role-changes?shown=1100"]);
  });

  it("reads names a batch of ids at a time", async () => {
    db.changes = Array.from({ length: 250 }, (_, n) => change(n, { profile_id: `p${n}` }));

    await render(250);

    expect(db.idBatches.profiles).toEqual([200, 51]);
    expect(db.idBatches.groups).toEqual([1]);
  });

  it("says there are none yet when the church has no role changes", async () => {
    const { messages, things } = await render();

    expect(messages).toEqual(["No role changes yet."]);
    expect(things).toEqual([]);
  });

  it.each(["role_changes", "profiles", "groups"])("shows an error, not an empty list, when the %s read fails", async (table) => {
    db.changes = [change(1)];
    db.failing = table;

    const { things, messages, texts } = await render();

    expect(things).toEqual(["the role changes"]);
    expect(messages).toEqual([]);
    expect(texts).toEqual([]);
  });
});

describe("shownCount", () => {
  it.each([
    [undefined, 50],
    ["", 50],
    ["abc", 50],
    ["-100", 50],
    ["10", 50],
    ["100", 100],
    ["120", 150],
    [["100", "200"], 50],
    ["999999", 1000000],
  ])("reads %s as %i", (raw, shown) => {
    expect(shownCount(raw)).toBe(shown);
  });
});
