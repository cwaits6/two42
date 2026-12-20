import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

const user = { value: { id: "viewer" } as { id: string } | null };
/** What each table or view returns to this viewer: a person a hide setting or RLS removes is absent. */
const tables: Record<string, Row[]> = {};
const failing = new Set<string>();
const photos: Record<string, Uint8Array> = {};
const memberships = { value: [] as { id: string; name: string }[], fails: false };
/** Runs after each read of a table, to change it between pages. */
const afterRead: Record<string, (() => void) | undefined> = {};

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  from(table: string) {
    const filters: ((row: Row) => boolean)[] = [];
    let window: [number, number] | null = null;
    let orderBy: string | null = null;
    let cap: number | null = null;
    const result = () => {
      if (failing.has(table)) return { data: null, error: { code: "500" } };
      let rows = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      if (orderBy) {
        const column = orderBy;
        rows = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column])));
      }
      if (window) rows = rows.slice(window[0], window[1] + 1);
      if (cap !== null) rows = rows.slice(0, cap);
      afterRead[table]?.();
      return { data: rows, error: null };
    };
    const query = {
      select: () => query,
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
      order(column: string) {
        orderBy = column;
        return query;
      },
      limit(count: number) {
        cap = count;
        return query;
      },
      range(from: number, to: number) {
        window = [from, to];
        return query;
      },
      then: (resolve: (value: unknown) => unknown) => resolve(result()),
      single: () => {
        const { data, error } = result();
        return Promise.resolve(data?.[0] ? { data: data[0], error } : { data: null, error: error ?? { code: "PGRST116" } });
      },
      maybeSingle: () => {
        const { data, error } = result();
        return Promise.resolve({ data: data?.[0] ?? null, error });
      },
    };
    return query;
  },
  storage: {
    from: () => ({
      download: (path: string) =>
        Promise.resolve(photos[path] ? { data: new Blob([photos[path] as BlobPart]), error: null } : { data: null, error: { message: "no" } }),
    }),
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: () => Promise.resolve(requestClient) }));
vi.mock("@/lib/supabase/current-user", () => ({ getOptionalUser: () => Promise.resolve(user.value) }));
vi.mock("@/lib/groups/server", () => ({
  getGroupMemberships: () =>
    memberships.fails ? Promise.reject(new Error("down")) : Promise.resolve(memberships.value),
}));
vi.mock("@/lib/branding", () => ({ getRequestBranding: () => Promise.resolve({ display_name: "Grace Fellowship" }) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: () => Promise.resolve("America/Chicago") }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn(), logError: vi.fn() }));
// Two rows a page, so the three-member roster takes several pages.
vi.mock("@/lib/supabase/fetchAll", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/fetchAll")>()),
  PAGE_SIZE: 2,
}));

const { GET } = await import("@/app/api/groups/[groupId]/contacts/route");
const single = await import("@/app/api/members/[id]/vcard/route");

const GROUP = "11111111-1111-4111-8111-111111111111";
const OTHER_GROUP = "22222222-2222-4222-8222-222222222222";
const ANDROID = "Mozilla/5.0 (Linux; Android 15)";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)";

const person = (id: string, first_name: string, last_name: string, extra: Row = {}): Row => ({
  id,
  first_name,
  last_name,
  preferred_name: null,
  suffix: null,
  avatar_url: null,
  relationship: null,
  family_id: null,
  email: null,
  phone_mobile: null,
  phone_home: null,
  phone_work: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  postal_code: null,
  birth_month: null,
  birth_day: null,
  birth_year: null,
  occupation: null,
  employer: null,
  gender: null,
  ...extra,
});

const householdMember = (id: string, first_name: string, relationship: string) => ({
  id,
  first_name,
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  relationship,
});

const get = (groupId = GROUP, userAgent = ANDROID) =>
  GET(new Request(`https://two42.example/api/groups/${groupId}/contacts`, { headers: { "user-agent": userAgent } }), {
    params: Promise.resolve({ groupId }),
  });

const cards = (body: string) => body.split(/(?<=END:VCARD\r\n)/).filter(Boolean);
const names = (body: string) => cards(body).map((card) => /\r\nFN:([^\r]*)/.exec(card)?.[1]);

beforeEach(() => {
  user.value = { id: "viewer" };
  memberships.value = [{ id: GROUP, name: "Young Couples" }];
  memberships.fails = false;
  failing.clear();
  for (const key of Object.keys(afterRead)) delete afterRead[key];
  for (const key of Object.keys(photos)) delete photos[key];
  tables.group_members = [
    { group_id: GROUP, profile_id: "p1" },
    { group_id: GROUP, profile_id: "p2" },
    { group_id: GROUP, profile_id: "hidden" },
    { group_id: OTHER_GROUP, profile_id: "p9" },
  ];
  tables.groups = [{ id: GROUP, name: "Young Couples" }];
  tables.profiles_directory = [
    person("p1", "Henry", "Mockingham", {
      family_id: "f1",
      relationship: "primary",
      gender: "male",
      phone_mobile: "+12175550142",
      avatar_url: "http://127.0.0.1:54321/storage/v1/object/public/avatars/org/avatars/p1/a.jpg",
      birth_month: 3,
      birth_day: 9,
    }),
    person("p2", "Ada", "Barnes", { email: "ada@example.com" }),
    // In the church, not in this group.
    person("p9", "Otto", "Elsewhere"),
    // Harriet is in Henry's household and is not in the group.
    person("p3", "Harriet", "Mockingham", { family_id: "f1", relationship: "spouse", gender: "female" }),
  ];
  tables.families_directory_full = [
    {
      id: "f1",
      family_name: "Mockingham",
      phone_home: null,
      phone_profile_id: null,
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      postal_code: null,
      anniversary_month: null,
      anniversary_day: null,
      anniversary_year: null,
      members: [householdMember("p1", "Henry", "primary"), householdMember("p3", "Harriet", "spouse")],
      family_members_list: [{ ...householdMember("fm1", "Jack", "child"), claimed_profile_id: null }],
    },
  ];
  photos["org/avatars/p1/a.jpg"] = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  vi.useFakeTimers({ now: new Date("2026-12-18T03:30:00Z"), toFake: ["Date"] });
});

describe("GET /api/groups/[groupId]/contacts", () => {
  it("refuses a signed-out request", async () => {
    user.value = null;
    expect((await get()).status).toBe(401);
  });

  it("answers not found for a malformed id or a group the viewer isn't in", async () => {
    expect((await get("not-a-group")).status).toBe(404);
    expect((await get(OTHER_GROUP)).status).toBe(404);
  });

  it("fails rather than send part of the group", async () => {
    failing.add("group_members");
    expect((await get()).status).toBe(500);
    failing.clear();
    failing.add("profiles_directory");
    expect((await get()).status).toBe(500);
    failing.clear();
    memberships.fails = true;
    expect((await get()).status).toBe(500);
  });

  it("holds exactly the people the viewer can see in the group, in name order", async () => {
    const body = await (await get()).text();
    expect(body.match(/BEGIN:VCARD/g)).toHaveLength(2);
    expect(names(body)).toEqual(["Ada Barnes", "Henry Mockingham"]);
  });

  it("keeps every remaining member when someone leaves the group between roster pages", async () => {
    tables.group_members.push({ group_id: GROUP, profile_id: "p0" });
    tables.profiles_directory.push(person("p0", "Zoe", "Abbott"));
    let reads = 0;
    afterRead.group_members = () => {
      reads += 1;
      if (reads === 1) tables.group_members = tables.group_members.filter((row) => row.profile_id !== "p0");
    };
    const body = await (await get()).text();
    expect(reads).toBeGreaterThan(2);
    expect(names(body)).toEqual(["Zoe Abbott", "Ada Barnes", "Henry Mockingham"]);
  });

  it("never holds a person the directory hides from the viewer", async () => {
    const body = await (await get()).text();
    expect(body).not.toContain("hidden");
    expect(body).not.toContain("Otto");
  });

  it("names household people without an account only as related names", async () => {
    const body = (await (await get(GROUP, IPHONE)).text()).replace(/\r\n /g, "");
    expect(names(body)).not.toContain("Jack Mockingham");
    expect(names(body)).not.toContain("Harriet Mockingham");
    expect(body).toContain("X-ABRELATEDNAMES:Jack Mockingham");
    expect(body).toContain("X-ABRELATEDNAMES:Harriet Mockingham");
    expect(body).toContain("X-ABLabel:_$!<Wife>!$_");
  });

  it("gives each person the same card a single save of them makes", async () => {
    for (const userAgent of [ANDROID, IPHONE]) {
      const group = cards(await (await get(GROUP, userAgent)).text());
      expect(group.join("")).toMatch(/PHOTO;ENCODING=b;TYPE=JPEG:[\s\S]*BDAY/);
      for (const id of ["p1", "p2"]) {
        const response = await single.GET(
          new Request(`https://two42.example/api/members/${id}/vcard?group=${GROUP}`, { headers: { "user-agent": userAgent } }),
          { params: Promise.resolve({ id }) },
        );
        const card = await response.text();
        expect(card).toContain("Young Couples at Grace Fellowship");
        expect(group).toContain(card);
      }
    }
  });

  it("sends one file named for the group", async () => {
    const response = await get();
    expect(response.headers.get("content-type")).toBe("text/vcard; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Young-Couples-contacts.vcf"');
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("reads through the request client only", () => {
    const source = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
    expect(source).not.toContain("createServiceClient");
  });
});
