import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hiddenById, NO_HIDDEN_PEOPLE, type HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

let hidden: HiddenPerson[] | null;
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "me" }) }));

const { loadAnnouncementResponses, readAnnouncementResponses } = await import("./announcementResponsesRead");

type Row = Record<string, unknown>;
let tables: Record<string, Row[]>;
let failing: string | null;
let reads: { table: string; filters: string[] }[];

// Honours the filters a chain carries, so a dropped org filter changes the answer.
function client() {
  const from = (table: string) => {
    const read = { table, filters: [] as string[] };
    reads.push(read);
    let rows = tables[table] ?? [];
    let window: [number, number] | null = null;
    const chain = {
      select: () => chain,
      eq: (column: string, value: unknown) => {
        read.filters.push(`${column}=${String(value)}`);
        rows = rows.filter((r) => r[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        read.filters.push(`${column} in`);
        rows = rows.filter((r) => values.includes(r[column]));
        return chain;
      },
      order: () => chain,
      range: (from: number, to: number) => {
        window = [from, to];
        return chain;
      },
      returns: () => chain,
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) =>
        resolve(
          failing === table
            ? { data: null, error: { code: "57014", message: "canceling statement" } }
            : { data: window ? rows.slice(window[0], window[1] + 1) : rows, error: null },
        ),
    };
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

beforeEach(() => {
  hidden = [];
  failing = null;
  reads = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
  tables = {
    announcement_reactions: [
      { org_id: "o", announcement_id: "a1", profile_id: "ann", emoji: "👍" },
      { org_id: "o", announcement_id: "a1", profile_id: "me", emoji: "👍" },
      { org_id: "o", announcement_id: "a1", profile_id: "hid", emoji: "🎉" },
      { org_id: "other", announcement_id: "a1", profile_id: "far", emoji: "😂" },
      { org_id: "o", announcement_id: "a9", profile_id: "ann", emoji: "🙏" },
    ],
    announcement_comments: [
      { org_id: "o", id: "c1", announcement_id: "a1", author_id: "ann", body: "See you there", created_at: "t1", edited_at: null },
      { org_id: "o", id: "c2", announcement_id: "a1", author_id: "me", body: "Me too", created_at: "t2", edited_at: "t3" },
      { org_id: "other", id: "c3", announcement_id: "a1", author_id: "far", body: "Far", created_at: "t2", edited_at: null },
    ],
    profiles: [
      { org_id: "o", id: "ann", first_name: "Ann", last_name: "Able", preferred_name: null, suffix: null },
      { org_id: "o", id: "me", first_name: "Mia", last_name: "Me", preferred_name: null, suffix: null },
      { org_id: "other", id: "far", first_name: "Far", last_name: "Away", preferred_name: null, suffix: null },
    ],
  };
});

describe("readAnnouncementResponses", () => {
  it("answers for each announcement asked about, with names, You for the viewer and A member for someone unreadable", async () => {
    expect(await readAnnouncementResponses(client(), "o", "me", ["a1", "a2"], NO_HIDDEN_PEOPLE)).toEqual({
      a1: {
        reactions: [
          { emoji: "👍", count: 2, mine: true, names: ["Ann Able", "You"] },
          { emoji: "🎉", count: 1, mine: false, names: ["A member"] },
        ],
        comments: [
          { id: "c1", writer: "Ann Able", body: "See you there", created_at: "t1", edited: false, mine: false },
          { id: "c2", writer: "Mia Me", body: "Me too", created_at: "t2", edited: true, mine: true },
        ],
      },
      a2: { reactions: [], comments: [] },
    });
  });

  it("filters every read on the org it was given", async () => {
    await readAnnouncementResponses(client(), "o", "me", ["a1"], NO_HIDDEN_PEOPLE);
    expect([...new Set(reads.map((r) => r.table))]).toEqual(["announcement_reactions", "announcement_comments", "profiles"]);
    expect(reads.every((r) => r.filters[0] === "org_id=o")).toBe(true);
  });

  it.each(["announcement_reactions", "announcement_comments", "profiles"])(
    "is null, never a partial answer, when %s can't be read",
    async (table) => {
      failing = table;
      expect(await readAnnouncementResponses(client(), "o", "me", ["a1"], NO_HIDDEN_PEOPLE)).toBeNull();
    },
  );

  it("names a hidden person's reaction", async () => {
    const read = await readAnnouncementResponses(client(), "o", "me", ["a1"], hiddenById([hiddenPerson("hid")]));
    expect(read?.a1.reactions[1].names).toEqual(["Hana Hidden"]);
  });
});

describe("loadAnnouncementResponses", () => {
  it("names a hidden person on their comment and their reaction", async () => {
    hidden = [hiddenPerson("hid")];
    tables.announcement_comments.push({
      org_id: "o", id: "c4", announcement_id: "a1", author_id: "hid", body: "Count me in", created_at: "t4", edited_at: null,
    });
    const loaded = await loadAnnouncementResponses(["a1"]);
    expect(loaded).toMatchObject({ viewerId: "me", viewerName: "Mia Me" });
    expect(loaded?.byAnnouncement.a1.reactions[1].names).toEqual(["Hana Hidden"]);
    expect(loaded?.byAnnouncement.a1.comments.at(-1)).toMatchObject({ body: "Count me in", writer: "Hana Hidden" });
  });

  it("is null when the hidden people can't be read", async () => {
    hidden = null;
    expect(await loadAnnouncementResponses(["a1"])).toBeNull();
  });
});
