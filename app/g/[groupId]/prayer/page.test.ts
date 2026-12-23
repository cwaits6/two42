import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";
import { authorHash, encryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import { testKeys } from "@/lib/prayer/testKeys";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

type Read = { data: unknown[] | null; error: { code: string; message: string } | null };
let reads: Record<string, Read>;
let calls: { table: string; method: string; args: unknown[] }[];
let role: "leader" | "member";
let keys: PrayerKeys | null;
let prayerTeam: { id: string; name: string } | null | "fails";

function query(table: string) {
  const record = (method: string, args: unknown[] = []) => calls.push({ table, method, args });
  let window: [number, number] | null = null;
  const page = (read: Read): Read =>
    window && read.data ? { ...read, data: read.data.slice(window[0], window[1] + 1) } : read;
  const chain: Record<string, unknown> = {
    then: (resolve: (r: Read) => unknown) => Promise.resolve(resolve(page(reads[table]))),
    single: () => {
      record("single");
      return Promise.resolve({ data: { org_id: ORG, role: "member", first_name: "Ada" }, error: null });
    },
  };
  for (const method of ["select", "eq", "in", "or", "is", "order", "range", "returns", "insert", "update", "upsert", "delete"]) {
    chain[method] = (...args: unknown[]) => {
      record(method, args);
      if (method === "range") window = [args[0] as number, args[1] as number];
      return chain;
    };
  }
  return chain;
}

let hiddenPeople: HiddenPerson[];
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hiddenPeople }));
vi.mock("next/navigation", () => ({
  redirect: () => {
    throw new Error("redirected");
  },
  useRouter: () => ({ refresh: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createServiceClient: async () => ({ from: (table: string) => query(`service:${table}`) }),
  createClient: async () => ({
    from: (table: string) => query(table),
    rpc: (fn: string) => {
      calls.push({ table: fn, method: "rpc", args: [] });
      return Promise.resolve({ data: null, error: null });
    },
  }),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/groups/server", () => ({
  requireActiveGroup: async (id: string) => ({ id, name: "Grace", role }),
}));
vi.mock("@/lib/groups/prayerTeam", () => ({
  getPrayerTeam: async () => {
    if (prayerTeam === "fails") throw new Error("read failed");
    return prayerTeam;
  },
}));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrl: async () => null,
  mintSignedUrls: async (urls: unknown[]) => urls.map(() => null),
}));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: async () => "America/New_York" }));
vi.mock("@/lib/pageTitle", () => ({ groupPageTitle: () => async () => ({}) }));
vi.mock("@/lib/prayer/keys", () => ({ loadPrayerKeys: () => keys }));

const { default: PrayerPage } = await import("./page");

async function render() {
  const element = (await PrayerPage({ params: Promise.resolve({ groupId: "g1" }) })) as ReactElement;
  return renderToStaticMarkup(element);
}

const ORG = "11111111-1111-4111-8111-111111111111";
const serverKeys = testKeys();
const sealedRow = {
  id: "r3",
  org_id: ORG,
  group_id: "g1",
  body: null,
  body_ciphertext: encryptBody(serverKeys, ORG, "r3", "Pray for my mother's surgery."),
  is_anonymous: true,
  author_hash: authorHash(serverKeys, ORG, "r3", "u1"),
  is_answered: false,
  created_at: new Date().toISOString(),
  mine: false,
  praying_count: 0,
  i_am_praying: false,
};

const goodRow = {
  id: "r1",
  group_id: "g1",
  body: "Pray for a steady week.",
  is_anonymous: false,
  is_answered: false,
  created_at: new Date().toISOString(),
  mine: false,
  first_name: "Ada",
  last_name: "Author",
  preferred_name: null,
  avatar_url: null,
  praying_count: 2,
  i_am_praying: false,
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  calls = [];
  hiddenPeople = [];
  role = "member";
  keys = serverKeys;
  prayerTeam = null;
  reads = {
    prayer_wall: { data: [goodRow], error: null },
    prayer_comments: { data: [], error: null },
    "service:prayer_comments": { data: [], error: null },
    profiles: { data: [], error: null },
    blocked_people: { data: [], error: null },
  };
});

describe("PrayerPage", () => {
  it.each(["member", "leader"] as const)("renders the wall with no prayer call card, for a %s", async (who) => {
    role = who;
    const html = await render();
    expect(html).toContain("Pray for a steady week.");
    expect(html).not.toMatch(/prayer call/i);
  });

  it("reads only the wall, its comments, the viewer's profile and blocks, and writes nothing, so no event is deleted", async () => {
    role = "leader";
    await render();
    expect(new Set(calls.map((c) => c.table))).toEqual(
      new Set(["profiles", "prayer_wall", "prayer_comments", "service:prayer_comments", "blocked_people"]),
    );
    const writes = calls.filter((c) => ["insert", "update", "upsert", "delete", "rpc"].includes(c.method));
    expect(writes).toEqual([]);
  });

  it("renders a row with unexpected values next to a good one", async () => {
    reads.prayer_wall.data = [
      goodRow,
      {
        id: "r2",
        body: null,
        is_anonymous: "maybe",
        created_at: "yesterday-ish",
        mine: null,
        praying_count: "lots",
        i_am_praying: null,
        category: "Health",
      },
    ];
    const html = await render();
    expect(html).toContain("Pray for a steady week.");
    expect(html).toContain("2 shown");
  });

  it("shows the error state, not a crash, when the requests can't be read", async () => {
    reads.prayer_wall = { data: null, error: { code: "57014", message: "canceling statement" } };
    const html = await render();
    expect(html).toContain("Couldn&#x27;t load prayer requests.");
    expect(html).not.toContain("Share a request");
  });

  it("opens sealed text, and shows the viewer their own anonymous request as theirs", async () => {
    reads.prayer_wall.data = [goodRow, sealedRow];
    const html = await render();
    expect(html).toContain("Pray for my mother&#x27;s surgery.");
    expect(html).toContain("2 shown");
    expect(html.match(/>You</g)).toHaveLength(1);
    expect(html).not.toContain(sealedRow.body_ciphertext);
    expect(html).not.toContain(sealedRow.author_hash);
  });

  it.each([
    ["missing", () => null],
    ["wrong", () => testKeys()],
  ])("shows the error state, never ciphertext or an empty wall, when the key is %s", async (_, key) => {
    keys = key();
    reads.prayer_wall.data = [goodRow, sealedRow];
    const html = await render();
    expect(html).toContain("Couldn&#x27;t load prayer requests.");
    expect(html).not.toContain("Pray for a steady week.");
    expect(html).not.toContain("v1.");
    expect(html).not.toContain("No prayer requests yet.");
  });

  describe("comments", () => {
    const comment = (id: string, request: string, opts: { privately?: boolean; hidden?: boolean; writer?: string } = {}) => ({
      id,
      request_id: request,
      body_ciphertext: encryptBody(serverKeys, ORG, id, `Comment ${id}`),
      only_asker: opts.privately ?? false,
      hide_name: opts.hidden ?? false,
      writer_id: opts.hidden ? null : (opts.writer ?? "u2"),
      writer_hash: opts.hidden ? authorHash(serverKeys, ORG, id, opts.writer ?? "u2") : null,
      created_at: new Date().toISOString(),
    });

    it("shows group comments with their writer, and someone else's private comment to no one else", async () => {
      reads.prayer_comments.data = [comment("c1", "r1"), comment("c3", "r1", { hidden: true })];
      reads["service:prayer_comments"].data = [comment("c2", "r1", { privately: true, hidden: true })];
      reads.profiles.data = [{ id: "u2", first_name: "Ben", last_name: "Writer", preferred_name: null }];
      const html = await render();
      expect(html).toContain("Comment c1");
      expect(html).toContain("Ben Writer");
      expect(html).toContain("Comment c3");
      expect(html).not.toContain("Comment c2");
      expect(html).not.toContain("u2");
    });

    it("names a hidden person on the request and the comment they posted by name, and nowhere else", async () => {
      hiddenPeople = [hiddenPerson("h1"), hiddenPerson("h2", { first_name: "Hugo" })];
      const nameless = { first_name: null, last_name: null };
      reads.prayer_wall.data = [
        { ...goodRow, ...nameless, id: "r4", hidden_author_id: "h1" },
        { ...sealedRow, ...nameless, author_hash: authorHash(serverKeys, ORG, "r3", "h2"), hidden_author_id: null },
      ];
      const html = await render();
      expect(html.match(/Hana Hidden/g)).toHaveLength(1);
      expect(html).not.toContain("Hugo");

      reads.prayer_wall.data = [goodRow];
      reads.prayer_comments.data = [comment("c1", "r1", { writer: "h1" }), comment("c2", "r1", { writer: "h2", hidden: true })];
      const withComments = await render();
      expect(withComments).toContain("Comment c2");
      expect(withComments.match(/Hana Hidden/g)).toHaveLength(1);
      expect(withComments).not.toContain("Hugo");
    });

    it("reads private comments on the service key only on the requests the wall returned, in the viewer's church", async () => {
      reads.prayer_wall.data = [goodRow, sealedRow];
      await render();
      const service = calls.filter((c) => c.table === "service:prayer_comments");
      expect(service).toContainEqual(expect.objectContaining({ method: "eq", args: ["org_id", ORG] }));
      expect(service).toContainEqual(expect.objectContaining({ method: "eq", args: ["only_asker", true] }));
      expect(service).toContainEqual(expect.objectContaining({ method: "in", args: ["request_id", ["r1", "r3"]] }));
      expect(service).toContainEqual(
        expect.objectContaining({ method: "or", args: ["writer_id.is.null,request_id.in.(r3)"] }),
      );
    });

    it("never shows a comment on a request the wall didn't return", async () => {
      reads["service:prayer_comments"].data = [comment("c6", "r-hidden", { privately: true, hidden: true, writer: "u1" })];
      expect(await render()).not.toContain("Comment c6");
    });

    it("shows a comment both reads return once", async () => {
      const mine = comment("c7", "r1", { privately: true, writer: "u1" });
      reads.prayer_comments.data = [mine];
      reads["service:prayer_comments"].data = [mine];
      expect((await render()).match(/Comment c7/g)).toHaveLength(1);
    });

    it("offers the prayer team when posting only while the group has one", async () => {
      expect(await render()).not.toContain("Share with");
      prayerTeam = { id: "t1", name: "Care team" };
      const html = await render();
      expect(html).toContain("Share with");
      expect(html).toContain("Care team");
    });

    it("holds back posting, rather than offering only the whole group, when the prayer team can't be read", async () => {
      prayerTeam = "fails";
      const html = await render();
      expect(html).toContain("Couldn&#x27;t load who you can share with.");
      expect(html).not.toContain("Share with</span>");
      expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Post request<\/button>/);
    });

    it("shows a private comment on the viewer's own anonymous request", async () => {
      reads.prayer_wall.data = [sealedRow];
      reads["service:prayer_comments"].data = [comment("c4", "r3", { privately: true })];
      expect(await render()).toContain("Comment c4");
    });

    it("still shows the wall, without comments, when they can't be read", async () => {
      reads["service:prayer_comments"] = { data: null, error: { code: "42P01", message: "missing" } };
      const html = await render();
      expect(html).toContain("Pray for a steady week.");
      expect(html).toContain("Comments couldn&#x27;t load.");
    });

    it("shows the error state when a comment's text fails to open", async () => {
      reads["service:prayer_comments"].data = [{ ...comment("c5", "r1"), body_ciphertext: "v1.bad.bad.bad" }];
      const html = await render();
      expect(html).toContain("Couldn&#x27;t load prayer requests.");
      expect(html).not.toContain("Pray for a steady week.");
    });
  });
});
