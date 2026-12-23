import { beforeEach, describe, expect, it, vi } from "vitest";
import { authorHash, encryptBody, type PrayerKeys } from "@/lib/prayer/crypto";
import { newKey, testKeys } from "@/lib/prayer/testKeys";
import type { HiddenPerson } from "@/lib/people/hiddenPeople";
import { hiddenPerson } from "@/lib/people/testPeople";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const GROUP = "11111111-1111-4111-8111-111111111111";
const OTHER_GROUP = "11111111-1111-4111-8111-222222222222";
const ADA = "44444444-4444-4444-8444-444444444444";
const BEN = "55555555-5555-4555-8555-555555555555";
const ZED = "66666666-6666-4666-8666-666666666666";
const R_NAMED = "77777777-7777-4777-8777-000000000001";
const R_ANON = "77777777-7777-4777-8777-000000000002";
const R_ELSEWHERE = "77777777-7777-4777-8777-000000000003";
const C_GROUP = "88888888-8888-4888-8888-000000000001";
const C_PRIVATE = "88888888-8888-4888-8888-000000000002";

type Row = Record<string, unknown>;
const people: Record<string, { org_id: string; first_name: string; last_name: string; groups: string[] }> = {
  [ADA]: { org_id: ORG, first_name: "Ada", last_name: "Author", groups: [GROUP] },
  [BEN]: { org_id: ORG, first_name: "Ben", last_name: "Writer", groups: [GROUP] },
  [ZED]: { org_id: OTHER_ORG, first_name: "Zed", last_name: "Away", groups: [OTHER_GROUP] },
};

let viewer: string | null;
let env: Record<string, string>;
let keys: PrayerKeys;
let wall: Row[];
let comments: Row[];

/** A query over `rows` that applies the filters the code under test sends. */
function query(rows: () => Row[], single?: (rows: Row[]) => unknown) {
  const predicates: ((row: Row) => boolean)[] = [];
  let window: [number, number?] = [0];
  const chain: Record<string, unknown> = {
    eq: (column: string, value: unknown) => {
      predicates.push((row) => row[column] === value);
      return chain;
    },
    in: (column: string, values: unknown[]) => {
      predicates.push((row) => values.includes(row[column]));
      return chain;
    },
    is: (column: string, value: unknown) => {
      predicates.push((row) => row[column] === value);
      return chain;
    },
    or: (filter: string) => {
      const anonymous = /request_id\.in\.\(([^)]*)\)/.exec(filter)?.[1].split(",") ?? [];
      predicates.push((row) => row.writer_id === null || anonymous.includes(row.request_id as string));
      return chain;
    },
    maybeSingle: async () => ({ data: single?.(rows().filter((r) => predicates.every((p) => p(r)))) ?? null, error: null }),
    then: (resolve: (r: unknown) => unknown) =>
      Promise.resolve(
        resolve({ data: rows().filter((r) => predicates.every((p) => p(r))).slice(...window), error: null }),
      ),
    range: (from: number, to: number) => {
      window = [from, to + 1];
      return chain;
    },
  };
  for (const noop of ["select", "order", "returns"]) chain[noop] = () => chain;
  return chain;
}

const viewerOrg = () => (viewer ? people[viewer].org_id : null);
const requestOf = (id: unknown) => wall.find((r) => r.id === id);

/** The request client: the database's read rules for the signed-in viewer. */
function fakeRequestClient() {
  return {
    from(table: string) {
      if (table === "profiles") {
        const rows = () =>
          Object.entries(people)
            .filter(([id, p]) => p.org_id === viewerOrg() && !hidden?.some((h) => h.id === id))
            .map(([id, p]) => ({ id, ...p, preferred_name: null, suffix: null }));
        return query(rows, (found) => found[0]);
      }
      if (table === "prayer_wall") {
        const rows = () =>
          wall
            .filter((r) => r.org_id === viewerOrg() && people[viewer!].groups.includes(r.group_id as string))
            .map((r) => {
              const author = people[r.author_id as string];
              const unlisted = !!hidden?.some((h) => h.id === r.author_id);
              const shown = !unlisted && (r.author_id === viewer || !r.is_anonymous);
              return {
                ...r,
                mine: r.author_id === viewer,
                hidden_author_id: unlisted && !r.is_anonymous ? r.author_id : null,
                first_name: shown ? author.first_name : null,
                last_name: shown ? author.last_name : null,
                avatar_url: shown ? `https://x.supabase.co/storage/v1/object/public/avatars/${r.author_id}.jpg` : null,
                praying_count: 1,
                i_am_praying: false,
                can_moderate: false,
              };
            });
        return query(rows);
      }
      if (table === "blocked_people") return query(() => []);
      expect(table).toBe("prayer_comments");
      const rows = () =>
        comments
          .filter((c) => !c.only_asker && requestOf(c.request_id)?.org_id === viewerOrg())
          .map((c) => ({ ...c, "prayer_requests.group_id": requestOf(c.request_id)?.group_id }));
      return query(rows);
    },
  };
}

function fakeService() {
  return {
    from(table: string) {
      expect(table).toBe("prayer_comments");
      return query(() => comments);
    },
  };
}

let hidden: HiddenPerson[] | null = [];
vi.mock("@/lib/people/readHiddenPeople", () => ({ readHiddenPeople: async () => hidden }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => fakeRequestClient(),
  createServiceClient: async () => fakeService(),
}));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: async () => (viewer ? { id: viewer } : null) }));
vi.mock("@/lib/groups/server", () => ({
  getGroupMemberships: async () =>
    (viewer ? people[viewer].groups : []).map((id) => ({ id, name: "Grace", color: null, role: "member", permissions: [] })),
}));
vi.mock("@/lib/storage/read", () => ({
  mintSignedUrls: async (urls: (string | null)[]) => urls.map((u) => (u ? `${u}?token=signed` : null)),
}));
vi.mock("@/lib/prayer/keys", async () => {
  const { parsePrayerKeys } = await import("@/lib/prayer/crypto");
  return { loadPrayerKeys: () => parsePrayerKeys(env) };
});
vi.spyOn(console, "log").mockImplementation(() => {});

const { GET } = await import("./route");

const read = (groupId = GROUP) => GET(new Request("http://test"), { params: Promise.resolve({ groupId }) });

beforeEach(() => {
  viewer = BEN;
  env = { PRAYER_BODY_KEY: newKey(), PRAYER_AUTHOR_KEY: newKey() };
  keys = testKeys(env);
  const sealed = (org: string, id: string, text: string) => encryptBody(keys, org, id, text);
  wall = [
    {
      id: R_NAMED,
      org_id: ORG,
      group_id: GROUP,
      author_id: ADA,
      author_hash: null,
      is_anonymous: false,
      is_answered: false,
      audience: "group",
      created_at: "2026-11-30T12:00:00Z",
      body: null,
      body_ciphertext: sealed(ORG, R_NAMED, "Pray for my sister."),
    },
    {
      id: R_ANON,
      org_id: ORG,
      group_id: GROUP,
      author_id: ADA,
      author_hash: authorHash(keys, ORG, R_ANON, ADA),
      is_anonymous: true,
      is_answered: false,
      audience: "group",
      created_at: "2026-11-30T11:00:00Z",
      body: null,
      body_ciphertext: sealed(ORG, R_ANON, "A hard week at work."),
    },
    {
      id: R_ELSEWHERE,
      org_id: OTHER_ORG,
      group_id: OTHER_GROUP,
      author_id: ZED,
      author_hash: null,
      is_anonymous: false,
      is_answered: false,
      audience: "group",
      created_at: "2026-11-30T10:00:00Z",
      body: null,
      body_ciphertext: sealed(OTHER_ORG, R_ELSEWHERE, "Another church's request."),
    },
  ];
  comments = [
    {
      id: C_GROUP,
      request_id: R_NAMED,
      org_id: ORG,
      body_ciphertext: sealed(ORG, C_GROUP, "Praying with you."),
      only_asker: false,
      hide_name: false,
      writer_id: BEN,
      writer_hash: null,
      created_at: "2026-11-30T13:00:00Z",
    },
    {
      id: C_PRIVATE,
      request_id: R_ANON,
      org_id: ORG,
      body_ciphertext: sealed(ORG, C_PRIVATE, "Only for the asker."),
      only_asker: true,
      hide_name: false,
      writer_id: BEN,
      writer_hash: null,
      created_at: "2026-11-30T13:30:00Z",
    },
  ];
});

describe("GET the prayer wall", () => {
  it("gives a member the group's requests and comments with their text opened", async () => {
    const res = await read();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.requests.map((r: Row) => r.body)).toEqual(["Pray for my sister.", "A hard week at work."]);
    expect(body.requests[0]).toMatchObject({ first_name: "Ada", last_name: "Author", mine: false });
    expect(body.comments[R_NAMED]).toEqual([
      expect.objectContaining({ id: C_GROUP, body: "Praying with you.", first_name: "Ben", mine: true, can_delete: true }),
    ]);
    expect(body.comments[R_ANON]).toEqual([expect.objectContaining({ body: "Only for the asker.", only_asker: true })]);
  });

  it("shows a private comment on an anonymous request to its asker, found by the author hash", async () => {
    viewer = ADA;
    const body = await (await read()).json();
    expect(body.requests.find((r: Row) => r.id === R_ANON).mine).toBe(true);
    expect(body.comments[R_ANON]).toEqual([expect.objectContaining({ body: "Only for the asker." })]);
  });

  it("never names an anonymous request's author, to others or to the author", async () => {
    for (const who of [BEN, ADA]) {
      viewer = who;
      const text = await (await read()).text();
      const anonymous = JSON.parse(text).requests.find((r: Row) => r.id === R_ANON);
      expect(anonymous).toMatchObject({
        is_anonymous: true,
        first_name: null,
        last_name: null,
        preferred_name: null,
        avatar_url: null,
      });
      if (who === BEN) expect(text.match(/Ada/g)).toHaveLength(1);
    }
  });

  it("sends no ciphertext, author hash or key", async () => {
    const text = await (await read()).text();
    for (const row of [...wall, ...comments]) expect(text).not.toContain(row.body_ciphertext as string);
    expect(text).not.toContain(wall[1].author_hash as string);
    expect(text).not.toContain("author_hash");
    expect(text).not.toContain(env.PRAYER_BODY_KEY);
    expect(text).not.toContain(env.PRAYER_AUTHOR_KEY);
  });

  it("gives someone outside the group nothing", async () => {
    people[BEN].groups = [];
    try {
      const res = await read();
      expect(res.status).toBe(404);
      expect(await res.text()).not.toMatch(/Pray for|hard week|Praying with/);
    } finally {
      people[BEN].groups = [GROUP];
    }
  });

  it("gives a member of another church nothing from this group, and only their own church's wall from theirs", async () => {
    viewer = ZED;
    const res = await read(GROUP);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toMatch(/Pray for|hard week|Praying with/);

    const own = await (await read(OTHER_GROUP)).json();
    expect(own.requests.map((r: Row) => r.body)).toEqual(["Another church's request."]);
    expect(own.comments).toEqual({});
  });

  it("refuses a request with no signed-in member", async () => {
    viewer = null;
    expect((await read()).status).toBe(401);
  });

  it("fails rather than sending ciphertext when the text won't open", async () => {
    env = { PRAYER_BODY_KEY: newKey(), PRAYER_AUTHOR_KEY: newKey() };
    const res = await read();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("v1.");
  });

  it("sends a hidden person's name beside the empty name fields, and only on what they posted by name", async () => {
    viewer = BEN;
    hidden = [hiddenPerson(ADA, { avatar_url: "https://x.supabase.co/storage/v1/object/public/avatars/ada.jpg" })];
    try {
      const body = await (await read()).json();
      const named = body.requests.find((r: Row) => r.id === R_NAMED);
      expect(named).toMatchObject({ first_name: null, last_name: null, avatar_url: null });
      expect(named.hidden_author).toEqual({
        first_name: "Hana",
        last_name: "Hidden",
        preferred_name: null,
        suffix: null,
        avatar_url: "https://x.supabase.co/storage/v1/object/public/avatars/ada.jpg?token=signed",
      });
      expect(body.requests.find((r: Row) => r.id === R_ANON)).not.toHaveProperty("hidden_author");
      expect(JSON.stringify(body)).not.toContain("hidden_author_id");
    } finally {
      hidden = [];
    }
  });

  it("sends a hidden comment writer's name beside the empty name fields", async () => {
    viewer = ADA;
    hidden = [hiddenPerson(BEN)];
    try {
      const body = await (await read()).json();
      expect(body.comments[R_NAMED]).toEqual([
        expect.objectContaining({
          first_name: null,
          hidden_writer: { first_name: "Hana", last_name: "Hidden", preferred_name: null, suffix: null },
        }),
      ]);
    } finally {
      hidden = [];
    }
  });
});
