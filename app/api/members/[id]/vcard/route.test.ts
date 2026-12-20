import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> | null;

const user = { value: { id: "viewer" } as { id: string } | null };
const rows: Record<string, Row> = {};
/** What a list read of each table returns. */
const lists: Record<string, Record<string, unknown>[]> = {};
const reads: { table: string; columns: string }[] = [];
const photo = { bytes: null as Uint8Array | null };

const requestClient = {
  auth: { getUser: () => Promise.resolve({ data: { user: user.value } }) },
  from(table: string) {
    const query = {
      select(columns: string) {
        reads.push({ table, columns });
        return query;
      },
      eq: () => query,
      in: () => query,
      then: (resolve: (value: unknown) => unknown) => resolve({ data: lists[table] ?? [], error: null }),
      single: () => Promise.resolve(rows[table] ? { data: rows[table], error: null } : { data: null, error: { code: "PGRST116" } }),
      maybeSingle: () => Promise.resolve({ data: rows[table] ?? null, error: null }),
    };
    return query;
  },
  storage: {
    from: () => ({
      download: () =>
        Promise.resolve(photo.bytes ? { data: new Blob([photo.bytes as BlobPart]), error: null } : { data: null, error: { message: "no" } }),
    }),
  },
};
vi.mock("@/lib/supabase/server", () => ({ createClient: () => Promise.resolve(requestClient) }));
vi.mock("@/lib/branding", () => ({ getRequestBranding: () => Promise.resolve({ display_name: "Grace Fellowship" }) }));
vi.mock("@/lib/time/orgZone", () => ({ getOrgTimeZone: () => Promise.resolve("America/Chicago") }));
vi.mock("@/lib/log", () => ({ logWarn: vi.fn() }));

const { GET } = await import("@/app/api/members/[id]/vcard/route");

const GROUP = "11111111-1111-4111-8111-111111111111";
const OTHER_GROUP = "22222222-2222-4222-8222-222222222222";

const person = {
  id: "p1",
  first_name: "Henry",
  last_name: "Mockingham",
  preferred_name: null,
  suffix: null,
  avatar_url: "http://127.0.0.1:54321/storage/v1/object/public/avatars/org/avatars/p1/a.jpg",
  relationship: "primary",
  family_id: "f1",
  // The view returns a hidden detail as null.
  email: null,
  phone_mobile: "+12175550142",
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
};

const get = (query = "", userAgent = "Mozilla/5.0 (Linux; Android 15)") =>
  GET(new Request(`https://two42.example/api/members/p1/vcard${query}`, { headers: { "user-agent": userAgent } }), {
    params: Promise.resolve({ id: "p1" }),
  });

const text = async (response: Response) => (await response.text()).replace(/\r\n /g, "");

beforeEach(() => {
  user.value = { id: "viewer" };
  reads.length = 0;
  rows.profiles_directory = person;
  rows.families_directory_full = null;
  rows.groups = { name: "Young Couples" };
  rows.group_members = { profile_id: "p1" };
  lists.profiles_directory = [];
  photo.bytes = null;
  vi.useFakeTimers({ now: new Date("2026-12-18T03:30:00Z"), toFake: ["Date"] });
});

describe("GET /api/members/[id]/vcard", () => {
  it("refuses a signed-out request", async () => {
    user.value = null;
    expect((await get()).status).toBe(401);
  });

  it("answers not found for a person the viewer can't see", async () => {
    rows.profiles_directory = null;
    expect((await get()).status).toBe(404);
  });

  it("reads the person through the directory views only, never profiles", async () => {
    rows.families_directory_full = null;
    await get();
    expect(reads.map((r) => r.table)).toEqual(["profiles_directory", "families_directory_full"]);
    expect(reads[0].columns).not.toContain("*");
  });

  it("leaves out what the view hides, and dates the notes on the church's calendar", async () => {
    const body = await text(await get(`?group=${GROUP}`));
    expect(body).not.toContain("EMAIL");
    expect(body).toContain("TEL;TYPE=CELL:+12175550142");
    expect(body).toContain("NOTE:Added from two42 on Dec 17\\, 2026\\nYoung Couples at Grace Fellowship");
  });

  it("names the group only when the person is in it", async () => {
    rows.group_members = null;
    const body = await text(await get(`?group=${OTHER_GROUP}`));
    expect(body).toContain("NOTE:Added from two42 on Dec 17\\, 2026\\nGrace Fellowship");
    expect(body).not.toContain(OTHER_GROUP);
  });

  it("ignores a group value that isn't an id", async () => {
    const body = await text(await get("?group=not-a-group"));
    expect(body).toContain("NOTE:Added from two42 on Dec 17\\, 2026\\nGrace Fellowship");
    expect(reads.map((r) => r.table)).not.toContain("groups");
  });

  it("names the household the viewer can see, labelled by each person's gender", async () => {
    const member = (id: string, first_name: string, relationship: string) => ({
      id,
      first_name,
      last_name: "Mockingham",
      preferred_name: null,
      suffix: null,
      relationship,
    });
    rows.families_directory_full = {
      id: "f1",
      members: [member("p1", "Henry", "primary"), member("p2", "Harriet", "spouse")],
      family_members_list: [
        { ...member("f1", "Jack", "child"), claimed_profile_id: null },
        { ...member("f2", "Lodger", "other"), claimed_profile_id: null },
      ],
    };
    lists.profiles_directory = [{ id: "p2", gender: "female" }];
    const body = await text(await get("", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"));
    const lines = body.split("\r\n");
    expect(lines).toEqual(
      expect.arrayContaining([
        "item1.X-ABRELATEDNAMES:Harriet Mockingham",
        "item1.X-ABLabel:_$!<Wife>!$_",
        "item2.X-ABRELATEDNAMES:Jack Mockingham",
        "item2.X-ABLabel:_$!<Child>!$_",
      ]),
    );
    expect(lines.filter((l) => l.includes("X-ABRELATEDNAMES"))).toHaveLength(2);
    expect(body).not.toContain("Lodger");
    expect(reads.filter((r) => r.table === "profiles_directory").map((r) => r.columns)).toContain("id, gender");
  });

  it("embeds a JPEG photo and drops anything else", async () => {
    photo.bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    expect(await text(await get())).toContain("PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AEC");
    photo.bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(await text(await get())).not.toContain("PHOTO");
 
  });

  it("keeps a photo as large as a church-records copy, and drops a larger one", async () => {
    const jpeg = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set([0xff, 0xd8, 0xff, 0xe0]);
      return bytes;
    };
    photo.bytes = jpeg(512 * 1024);
    expect(await text(await get())).toContain("PHOTO;ENCODING=b;TYPE=JPEG:");
    photo.bytes = jpeg(512 * 1024 + 1);
    expect(await text(await get())).not.toContain("PHOTO");
  });

  it("writes a birthday without a year for the device that asked", async () => {
    rows.profiles_directory = { ...person, birth_month: 3, birth_day: 9 };
    expect(await text(await get())).toContain("BDAY:--03-09");
    const iphone = await text(await get("", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"));
    expect(iphone).toContain("BDAY;X-APPLE-OMIT-YEAR=1604:1604-03-09");
  });

  it("sends the card as a download", async () => {
    const response = await get();
    expect(response.headers.get("content-type")).toBe("text/vcard; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="Henry-Mockingham.vcf"');
  });
});
